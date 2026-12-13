// Countries-per-dollar leaderboard: score, the real-fares-only and complete-DC-trip rules, and a run on the
// real snapshot (public/api) through the same reader and ranking code the app uses.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Combo, CombosResponse, CountryResponse, Fare, GlobeResponse, Option } from "../types";
import { collectSnapshot, pool, snapshotReaders } from "./load";
import { comboEntries, destinationCountries, isCompleteDcTrip, isRealOption, rankTrips, singleEntries, type PlaceLookup } from "./rank";
import { fuzzyScore } from "./score";
import { boardHtml, emptyBoard } from "./view";

const fare = (o: Partial<Fare> = {}): Fare => ({
  price: 500,
  depart: "2027-03-01",
  return: "2027-03-10",
  oneWay: false,
  originAirport: "IAD",
  destAirport: "LIS",
  destCity: "LIS",
  destCityName: "Lisbon",
  countryCode: "PT",
  airline: "TP",
  stops: 0,
  market: "us",
  seenDaysAgo: 2,
  stale: false,
  estimate: false,
  ...o,
});
const opt = (o: Partial<Option> & { legs: Fare[] }): Option => ({
  structure: "round-trip",
  label: "round trip",
  total: o.legs.reduce((s, l) => s + l.price, 0),
  estimate: false,
  missingLeg: false,
  googleFlightsUrl: "",
  ...o,
});
const PLACES: Record<string, [number, number]> = { LIS: [38.77, -9.13], MAD: [40.47, -3.56], PAR: [49.0, 2.55], CDG: [49.0, 2.55], BRU: [50.9, 4.48], SYD: [-33.95, 151.18] };
const place: PlaceLookup = (c) => PLACES[c] ?? null;
const countryFile = (fares: Fare[]): CountryResponse => ({ asOf: "", country: { cc: "PT", name: "Portugal" }, fares, facts: null });

describe("fuzzyScore", () => {
  it("is 100/price for one country at 5,000 km", () => {
    expect(fuzzyScore({ price: 400, countries: 1, km: 5000 })).toBeCloseTo(0.25);
  });
  it("adds 15% per extra country and bends with distance", () => {
    expect(fuzzyScore({ price: 400, countries: 3, km: 5000 })).toBeCloseTo(0.25 * 1.3);
    expect(fuzzyScore({ price: 400, countries: 1, km: 20000 })).toBeCloseTo(0.25 * Math.SQRT2);
  });
  it("lets money dominate: half the price beats two extra countries", () => {
    expect(fuzzyScore({ price: 300, countries: 1, km: 6000 })!).toBeGreaterThan(fuzzyScore({ price: 600, countries: 3, km: 6000 })!);
  });
  it("rejects nonsense", () => {
    expect(fuzzyScore({ price: 0, countries: 1, km: 5000 })).toBeNull();
    expect(fuzzyScore({ price: 100, countries: 0, km: 5000 })).toBeNull();
    expect(fuzzyScore({ price: 100, countries: 1, km: 0 })).toBeNull();
  });
});

describe("complete DC trips", () => {
  it("accepts a DC round trip from any DC airport", () => {
    for (const a of ["DCA", "IAD", "BWI", "WAS"]) expect(isCompleteDcTrip([fare({ originAirport: a })])).toBe(true);
  });
  it("rejects one-ways and trips that don't start in DC", () => {
    expect(isCompleteDcTrip([fare({ oneWay: true, return: null })])).toBe(false);
    expect(isCompleteDcTrip([fare({ originAirport: "JFK" })])).toBe(false);
  });
  it("accepts out on one ticket, home on a one-way into DC", () => {
    const out = fare({ oneWay: true, return: null });
    const home = fare({ oneWay: true, return: null, originAirport: "MAD", destAirport: "WAS", destCity: "WAS", countryCode: "US" });
    expect(isCompleteDcTrip([out, home])).toBe(true);
  });
  it("counts destination countries once each and never the US", () => {
    expect(destinationCountries(["PT", "ES", "PT", "US"])).toEqual(["PT", "ES"]);
  });
});

describe("real fares only", () => {
  it("keeps a real round trip", () => {
    expect(isRealOption(opt({ legs: [fare()] }))).toBe(true);
  });
  it("drops estimates, guessed structures, missing legs and totals that aren't the sum of the legs", () => {
    expect(isRealOption(opt({ legs: [fare()], estimate: true }))).toBe(false);
    expect(isRealOption(opt({ legs: [fare({ estimate: true })] }))).toBe(false);
    expect(isRealOption(opt({ legs: [fare()], total: 520 }))).toBe(false); // e.g. a guessed ground cost added
    expect(isRealOption(opt({ legs: [], total: null, missingLeg: true }))).toBe(false);
    for (const s of ["open-jaw-estimate", "rt-a-ground-back", "rt-b-ground-start"] as const)
      expect(isRealOption(opt({ structure: s, legs: [fare()] }))).toBe(false);
  });
  const owOut = (o: Partial<Fare> = {}) => fare({ oneWay: true, return: null, price: 150, depart: "2027-03-01", estimate: true, ...o });
  const owHome = (o: Partial<Fare> = {}) =>
    fare({ oneWay: true, return: null, price: 150, depart: "2027-03-09", originAirport: "LIS", destAirport: "WAS", destCity: "WAS", countryCode: "US", estimate: true, ...o });
  const pair = (out: Fare, home: Fare) => opt({ structure: "two-one-ways", label: "est., two one-ways", estimate: true, legs: [out, home] });

  it("ranks two real one-ways paired into one DC trip as 2 tickets", () => {
    const row = fare({ options: [opt({ legs: [fare()] }), pair(owOut(), owHome())] });
    const out = singleEntries(countryFile([row]), place);
    expect(out).toHaveLength(2);
    const two = out.find((e) => e.legs.length === 2)!;
    expect(two).toMatchObject({ price: 300, countries: ["PT"], label: "2 tickets", depart: "2027-03-01", return: "2027-03-09" });
    expect(rankTrips({ countries: [countryFile([row])], combos: [] }, place)[0].label).toBe("2 tickets"); // cheaper wins
  });
  it("rejects one-way pairs that don't make a complete DC trip", () => {
    expect(isRealOption(pair(owOut(), owHome({ destAirport: "JFK", destCity: "NYC" })))).toBe(false); // not home to DC
    expect(isRealOption(pair(owOut({ originAirport: "PHL" }), owHome()))).toBe(false); // not from DC
    expect(isRealOption(pair(owOut(), owHome({ depart: "2027-02-27" })))).toBe(false); // home before out
    expect(isRealOption(pair(owOut(), owHome({ oneWay: false, return: "2027-03-20" })))).toBe(false);
    expect(isRealOption({ ...pair(owOut(), owHome()), total: 320 })).toBe(false);
    expect(isRealOption({ ...pair(owOut(), owHome()), missingLeg: true })).toBe(false);
  });
  it("ranks no combo built on a ground leg or half round trips", () => {
    const rtMad = fare({ destAirport: "MAD", destCity: "MAD", destCityName: "Madrid", countryCode: "ES", estimate: true });
    const c: Combo = {
      cityA: "LIS", cityAName: "Lisbon", countryA: "PT", cityB: "MAD", cityBName: "Madrid", countryB: "ES", groundKm: 600, groundHint: "by ground ~10 h",
      options: [
        opt({ structure: "rt-b-ground-start", label: "round trip to MAD + bus out (~$42 est.)", estimate: true, legs: [rtMad], total: 542, savings: 600 }),
        opt({ structure: "open-jaw-estimate", estimate: true, legs: [fare({ estimate: true }), rtMad] }),
      ],
      headline: null,
    };
    expect(comboEntries({ asOf: "", allFlight: null, combos: [c] } as CombosResponse, place)).toEqual([]);
  });
  it("would rank a multi-country trip once every leg is a real fare", () => {
    const out = fare({ oneWay: true, return: null, price: 300 });
    const home = fare({ oneWay: true, return: null, price: 250, originAirport: "MAD", destAirport: "IAD", destCity: "WAS", countryCode: "US" });
    const c: Combo = {
      cityA: "LIS", cityAName: "Lisbon", countryA: "PT", cityB: "MAD", cityBName: "Madrid", countryB: "ES", groundKm: 600, groundHint: "",
      options: [opt({ structure: "three-city-chain", label: "open jaw", legs: [out, home] })],
      headline: null,
    };
    const got = comboEntries({ asOf: "", allFlight: null, combos: [c] } as CombosResponse, place);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ countries: ["PT", "ES"], price: 550, kind: "multi" });
  });
});

describe("rankTrips", () => {
  it("sorts by score, cheaper first on ties, one entry per city", () => {
    const a = fare({ price: 400 });
    const b = fare({ price: 450 }); // same city, worse
    const c = fare({ price: 900, destAirport: "SYD", destCity: "SYD", destCityName: "Sydney", countryCode: "AU" });
    const r = rankTrips({ countries: [countryFile([a, b, c])], combos: [] }, place);
    expect(r.map((e) => e.price)).toEqual([400, 900]);
    expect(r[0].score).toBeGreaterThan(r[1].score);
  });
});

describe("pool", () => {
  it("keeps input order", async () => {
    expect(await pool([3, 1, 2], 2, async (n) => n * 10)).toEqual([30, 10, 20]);
  });
});

// ---- the real snapshot ----------------------------------------------------------------------------
const ROOT = join(import.meta.dirname, "..", "..", "..");
const API = join(ROOT, "public", "api");
const GEO = join(ROOT, "data", "geo.json");
const readDoc = async <T,>(name: string): Promise<T | null> => {
  const m = name.match(/^(country|combos)-(.+)$/);
  const p = join(API, m ? `${m[1]}/${m[2]}.json` : `${name}.json`);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : null;
};

describe.skipIf(!existsSync(join(API, "globe.json")) || !existsSync(GEO))("leaderboard on the real snapshot", async () => {
  const globe = (await readDoc<GlobeResponse>("globe"))!;
  const geo = JSON.parse(readFileSync(GEO, "utf8")) as { places: Record<string, [string, string, number, number, string]> };
  const realPlace: PlaceLookup = (c) => (geo.places[c] ? [geo.places[c][2], geo.places[c][3]] : null);
  const snap = await collectSnapshot(globe, snapshotReaders(globe, readDoc));
  const board = rankTrips(snap, realPlace);

  it("ranks something, with every file read", () => {
    expect(snap.failed).toBe(0);
    expect(board.length).toBeGreaterThan(20);
  });
  it("ranks only complete DC trips priced entirely from real fares", () => {
    for (const e of board) {
      expect(isCompleteDcTrip(e.legs)).toBe(true);
      // two one-ways carry estimate flags that only mean "separate searches"
      if (e.label !== "2 tickets") expect(e.legs.every((l) => !l.estimate)).toBe(true);
      else expect(e.legs.every((l) => l.oneWay)).toBe(true);
      expect(Math.abs(e.legs.reduce((s, l) => s + l.price, 0) - e.price)).toBeLessThan(1);
      expect(e.countries).not.toContain("US");
    }
  });
  it("is sorted by score", () => {
    for (let i = 1; i < board.length; i++) expect(board[i - 1].score).toBeGreaterThanOrEqual(board[i].score);
  });
  it("renders without estimate wording", () => {
    const html = boardHtml({ ...emptyBoard(), open: true, status: "ready", entries: board });
    expect(html).not.toMatch(/estimate|separate tickets|~\$/i);
    console.info(
      `[leaderboard] ${board.length} trips ranked (${board.filter((e) => e.label === "2 tickets").length} as 2 tickets, ${board.filter((e) => e.countries.length > 1).length} multi-country); top 3:\n` +
        board
          .slice(0, 3)
          .map((e, i) => `${i + 1}. ${e.title} $${e.price} · ${e.label} · ${e.countries.length} country · ${Math.round(e.km)} km · score ${e.score.toFixed(3)} · ${e.legs[0].originAirport} ${e.depart}–${e.return}`)
          .join("\n"),
    );
  });
});
