// Landfall: the daily puzzle, scoring, the antipode round, saved progress and the sheet HTML.
import { describe, expect, it } from "vitest";
import { FLAGS } from "../../../src/flags";
import type { Fare } from "../types";
import { antipodeOf, CITIES, kmBetween, LAUNCH_DAY, pointsFor, puzzleFor, puzzleNumber, scoreGuess, shareText, tileFor, todayInDC, addDays, answerOf, nearestCity, type Guess } from "./game";
import { createLandfall, msToNextDay } from "./index";
import { loadSaved, saveGuesses, statsOf, STORE_KEY } from "./store";
import { flyHtml, landfallChipText, landfallHtml, type LandfallModel } from "./view";

class Mem {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

const g = (km: number): Guess => ({ lat: 0, lng: 0, km, points: pointsFor(km) });
const days = (n: number, from = LAUNCH_DAY) => Array.from({ length: n }, (_, i) => addDays(from, i));
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

const fare = (over: Partial<Fare> = {}): Fare => ({
  price: 1214,
  depart: "2027-03-03",
  return: "2027-03-17",
  oneWay: false,
  originAirport: "IAD",
  destAirport: "WDH",
  destCity: "WDH",
  destCityName: "Windhoek",
  countryCode: "NA",
  airline: "ET",
  stops: 1,
  market: "us",
  seenDaysAgo: 2,
  stale: false,
  trip: { kind: "round-trip", pieces: [], googleFlightsUrl: "https://www.google.com/travel/flights" },
  ...over,
});

describe("Landfall atlas", () => {
  it("has 190 cities with real coordinates, unique codes and all three tiers", () => {
    expect(CITIES.length).toBe(190);
    expect(new Set(CITIES.map((c) => c.code)).size).toBe(CITIES.length);
    for (const c of CITIES) {
      expect(c.name.length).toBeGreaterThan(1);
      expect(Math.abs(c.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(c.lng)).toBeLessThanOrEqual(180);
      expect([1, 2, 3]).toContain(c.tier);
    }
    for (const t of [1, 2, 3]) expect(CITIES.filter((c) => c.tier === t && c.cc !== "US").length).toBeGreaterThan(30);
    // spot checks against well-known positions
    const by = (code: string) => CITIES.find((c) => c.code === code)!;
    expect(kmBetween(by("PAR"), { lat: 48.857, lng: 2.352 })).toBeLessThan(5);
    expect(kmBetween(by("WDH"), { lat: -22.56, lng: 17.08 })).toBeLessThan(5);
    expect(by("ULN").name).toBe("Ulaanbaatar");
  });

  it("is on by default", () => {
    expect(FLAGS.landfall).toBe(true);
  });
});

describe("daily puzzle", () => {
  it("is the same all day on every device and changes day to day", () => {
    expect(puzzleFor("2026-12-14")).toEqual(puzzleFor("2026-12-14"));
    expect(puzzleFor("2026-12-14").rounds.map((r) => r.city.code)).not.toEqual(puzzleFor("2026-12-15").rounds.map((r) => r.city.code));
    expect(puzzleNumber(LAUNCH_DAY)).toBe(1);
    expect(puzzleNumber("2027-01-01")).toBe(19);
  });

  it("has four cities (easy, medium, medium, hard) then an antipode round, for a whole year", () => {
    for (const d of days(366)) {
      const p = puzzleFor(d);
      expect(p.rounds.map((r) => r.kind)).toEqual(["city", "city", "city", "city", "antipode"]);
      expect(p.rounds.slice(0, 4).map((r) => r.city.tier)).toEqual([1, 2, 2, 3]);
      const locate = p.rounds.slice(0, 4).map((r) => r.city);
      expect(locate.some((c) => c.cc === "US")).toBe(false);
      expect(new Set(p.rounds.map((r) => r.city.cc)).size).toBe(5);
      for (let i = 0; i < locate.length; i++) for (let j = i + 1; j < locate.length; j++) expect(kmBetween(locate[i], locate[j])).toBeGreaterThanOrEqual(1500);
      const a = p.rounds[4];
      expect(a.kind === "antipode" && a.city.tier).toBeLessThanOrEqual(2);
    }
  });

  it("uses most of the atlas over a year", () => {
    const used = new Set(days(365).flatMap((d) => puzzleFor(d).rounds.map((r) => r.city.code)));
    expect(used.size).toBeGreaterThan(150);
  });

  it("puts the antipode round's answer on the opposite side of the Earth", () => {
    const a = antipodeOf(38.9072, -77.0369); // Washington
    expect(a.lat).toBeCloseTo(-38.9072, 4);
    expect(a.lng).toBeCloseTo(102.9631, 4);
    expect(Math.abs(antipodeOf(0, 0).lng)).toBe(180);
    expect(antipodeOf(10, 180).lng).toBe(0);
    for (const d of days(30)) {
      const r = puzzleFor(d).rounds[4];
      expect(kmBetween(r.city, answerOf(r))).toBeGreaterThan(20000);
    }
  });

  it("days roll over at midnight in Washington", () => {
    expect(todayInDC(new Date("2026-12-15T04:59:00Z"))).toBe("2026-12-14");
    expect(todayInDC(new Date("2026-12-15T05:00:00Z"))).toBe("2026-12-15");
    const ms = msToNextDay(new Date("2026-12-15T04:59:00Z"));
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(90_000);
    // across the March DST change the day is 23 hours long
    const spring = msToNextDay(new Date("2027-03-14T05:00:00Z"));
    expect(Math.round(spring / 3_600_000)).toBe(23);
  });
});

describe("scoring", () => {
  it("gives 1000 on the spot and falls off with distance", () => {
    expect(pointsFor(0)).toBe(1000);
    expect(pointsFor(500)).toBeGreaterThan(700);
    expect(pointsFor(1500)).toBe(368);
    expect(pointsFor(5000)).toBeLessThan(50);
    expect(pointsFor(20000)).toBe(0);
    expect(pointsFor(Number.NaN)).toBe(0);
    let prev = 1001;
    for (let km = 0; km < 20000; km += 250) {
      expect(pointsFor(km)).toBeLessThanOrEqual(prev);
      prev = pointsFor(km);
    }
  });

  it("scores a guess against the city or against the antipode", () => {
    const p = puzzleFor("2026-12-14");
    const r0 = p.rounds[0];
    expect(scoreGuess(r0, r0.city).points).toBe(1000);
    const r4 = p.rounds[4];
    expect(scoreGuess(r4, answerOf(r4)).points).toBe(1000);
    expect(scoreGuess(r4, r4.city).points).toBe(0); // tapping the city itself is as wrong as it gets
  });

  it("squares and share text", () => {
    expect([100, 600, 2000, 9000].map(tileFor).join("")).toBe("🟩🟨🟧🟥");
    const p = puzzleFor("2026-12-16");
    const t = shareText(p, [g(100), g(600), g(2000), g(9000), g(700)]);
    expect(t.split("\n")[0]).toBe(`Landfall #3 · Dec 16 · ${(1000 * 0 + [100, 600, 2000, 9000, 700].map(pointsFor).reduce((a, b) => a + b)).toLocaleString("en-US")}/5,000`);
    expect(t.split("\n")[1]).toBe("🟩🟨🟧🟥 🌏🟨");
  });

  it("finds the nearest atlas city", () => {
    const n = nearestCity({ lat: -36.9, lng: 174.8 });
    expect(n.city.code).toBe("AKL");
    expect(n.km).toBeLessThan(10);
  });
});

describe("saved progress", () => {
  it("survives junk, keeps each day, and counts a streak", () => {
    const s = new Mem();
    s.setItem(STORE_KEY, "{not json");
    expect(loadSaved(s).days).toEqual({});
    s.setItem(STORE_KEY, JSON.stringify({ v: 1, days: { "2026-12-14": [g(10), { lat: "x" }], bad: [g(1)] } }));
    expect(loadSaved(s).days).toEqual({ "2026-12-14": [g(10)] });

    let saved = loadSaved(null);
    const five = [g(10), g(10), g(10), g(10), g(10)];
    saved = saveGuesses(s, saved, "2026-12-14", five);
    saved = saveGuesses(s, saved, "2026-12-15", five);
    saved = saveGuesses(s, saved, "2026-12-16", five.slice(0, 2)); // today, unfinished
    expect(loadSaved(s)).toEqual(saved);
    expect(statsOf(saved, "2026-12-16")).toMatchObject({ played: 2, streak: 2, best: 5 * pointsFor(10) });
    expect(statsOf(saved, "2026-12-18").streak).toBe(0); // missed the 17th
    saved = saveGuesses(s, saved, "2026-12-16", five);
    expect(statsOf(saved, "2026-12-16").streak).toBe(3);
  });

  it("works with no storage at all", () => {
    expect(saveGuesses(null, loadSaved(null), "2026-12-14", [g(1)]).days["2026-12-14"].length).toBe(1);
  });
});

describe("sheet", () => {
  const base = (over: Partial<LandfallModel> = {}): LandfallModel => ({
    puzzle: puzzleFor("2026-12-14"),
    guesses: [],
    pick: null,
    revealed: false,
    stats: { played: 0, streak: 0, best: 0, average: 0 },
    fareFor: (cc) => (cc === "NA" ? fare() : null),
    antipodeLand: null,
    antipodeNear: { city: CITIES.find((c) => c.code === "AKL")!, km: 812 },
    msToNext: 3 * 3_600_000 + 5 * 60_000,
    ...over,
  });

  it("asks where the city is and keeps Lock it in off until a tap", () => {
    const m = base();
    const html = landfallHtml(m);
    expect(text(html)).toContain(`Where is ${m.puzzle.rounds[0].city.name}?`);
    expect(html).toMatch(/data-action="lf-lock" disabled/);
    expect(landfallHtml(base({ pick: { lat: 1, lng: 2 } }))).not.toMatch(/data-action="lf-lock" disabled/);
  });

  it("reveals the distance, the points and the country's real trip", () => {
    const p = puzzleFor("2026-12-14");
    const m = base({ puzzle: p, guesses: [g(612)], revealed: true, fareFor: (cc) => (cc === p.rounds[0].city.cc ? fare({ countryCode: cc }) : null) });
    const t = text(landfallHtml(m));
    expect(t).toContain("612 km off");
    expect(t).toContain(`+${pointsFor(612)} points`);
    expect(t).toContain("Fly there: $1,214 whole trip from DC");
    expect(t).toContain("Next");
    const none = text(landfallHtml(base({ guesses: [g(612)], revealed: true, fareFor: () => null })));
    expect(none).toMatch(/No whole trip from DC to .+ seen yet\./);
  });

  it("the antipode round says what is opposite", () => {
    const four = [g(1), g(1), g(1), g(1)];
    const m = base({ guesses: [...four, g(4000)], revealed: true });
    const r = m.puzzle.rounds[4];
    expect(text(landfallHtml(base({ guesses: four })))).toContain(`Tap the spot exactly opposite ${r.city.name}`);
    expect(text(landfallHtml(m))).toContain(`Opposite ${r.city.name} is open ocean, 812 km from Auckland, New Zealand.`);
    expect(text(landfallHtml({ ...m, antipodeLand: "NZ" }))).toContain(`Opposite ${r.city.name} is New Zealand`);
    expect(text(landfallHtml(m))).toContain("See your score");
  });

  it("the summary has the total, every round, the streak, sharing and real trips only", () => {
    const five = [g(100), g(600), g(2000), g(9000), g(700)];
    const p = puzzleFor("2026-12-14");
    const html = landfallHtml(base({ guesses: five, stats: { played: 4, streak: 3, best: 4100, average: 3000 }, fareFor: (cc) => (cc === p.rounds[1].city.cc ? fare({ countryCode: cc }) : null) }));
    const t = text(html);
    expect(t).toContain("/5,000");
    expect(t).toMatch(/3\s*day streak/);
    expect(t).toContain("Next Landfall in 3 h 5 min");
    expect(html).toContain('data-action="lf-share"');
    expect((html.match(/<li>/g) ?? []).length).toBe(5);
    expect((html.match(/class="lf-fly"/g) ?? []).length).toBe(1); // only the country with a real trip
    expect(t).not.toMatch(/estimate|approx|about \$/i);
  });

  it("labels a 2 tickets trip and escapes names", () => {
    expect(text(flyHtml("NA", fare({ trip: { kind: "two-one-ways", pieces: [], googleFlightsUrl: "" } })))).toContain("2 tickets");
    expect(flyHtml("NA", fare({ destCityName: "<b>x</b>" }))).not.toContain("<b>x</b>");
  });

  it("home chip shows today's score once played", () => {
    expect(landfallChipText(undefined)).toBe("Landfall · daily game");
    expect(landfallChipText([g(0), g(0), g(0), g(0), g(0)])).toBe("Landfall ✓ 5,000");
  });
});

describe("home explore row", () => {
  it("shows Landfall and the leaderboard as chips", async () => {
    const { exploreHtml } = await import("../explore");
    const html = exploreHtml({ landfall: "Landfall · daily game", leaderboard: true });
    expect(html).toContain('data-action="landfall"');
    expect(html).toContain('data-action="leaderboard"');
    expect(exploreHtml({ landfall: null, leaderboard: false })).toBe("");
  });
});

describe("day rollover in Washington", () => {
  it("today is the New York calendar day, always as YYYY-MM-DD", () => {
    expect(todayInDC(new Date("2026-12-15T04:59:00Z"))).toBe("2026-12-14");
    expect(todayInDC(new Date("2026-12-15T05:00:00Z"))).toBe("2026-12-15");
    expect(todayInDC(new Date("2027-07-04T03:59:00Z"))).toBe("2027-07-03"); // EDT, UTC-4
    expect(todayInDC(new Date("2027-07-04T04:00:00Z"))).toBe("2027-07-04");
  });

  it("a game left open past midnight offers today's puzzle instead of a countdown", () => {
    let now = new Date("2026-12-15T04:30:00Z"); // 11:30 PM Dec 14 in DC
    const store = new Mem();
    const lf = createLandfall({
      storage: () => store,
      render: () => {},
      toast: () => {},
      draw: () => {},
      fit: () => {},
      flyTo: () => {},
      fareFor: () => null,
      countryAt: () => null,
      share: async () => "copied",
      now: () => now,
    });
    lf.show();
    for (let i = 0; i < 5; i++) {
      lf.tap(10, 10);
      lf.onAction("lf-lock");
      lf.onAction("lf-next");
    }
    expect(text(lf.html())).toContain("Next Landfall in");
    now = new Date("2026-12-15T05:10:00Z"); // 12:10 AM Dec 15
    expect(lf.html()).toContain('data-action="lf-today"');
    expect(text(lf.html())).not.toContain("Next Landfall in");
    expect(lf.onAction("lf-today")).toBe(true);
    expect(text(lf.html())).toContain(`#${puzzleNumber("2026-12-15")}`);
    expect(lf.html()).toContain('data-action="lf-lock"');
    // yesterday's finished game still counts
    expect(loadSaved(store).days["2026-12-14"]).toHaveLength(5);
  });
});
