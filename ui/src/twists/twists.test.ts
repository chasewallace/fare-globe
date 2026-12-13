// Backlog twists (FLAGS.twists): complete-trip rule, been-there config, surprise me, weekend escapes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLAGS } from "../views";
import type { DateRow, DatesFile } from "../dates";
import type { Fare, GlobeResponse } from "../types";
import { shownMap } from "../triptype";
import { beenThereCount, parseBeenThere, withBeenThere } from "./been-there";
import { DC_AIRPORTS, isCompleteRoundTrip } from "./complete";
import { fareIsComplete, pickSurprise, surprisePool, SURPRISE, type Candidate } from "./surprise";
import { nextMonths, weekendsHtml } from "./ui";
import { weekendEscapes, weekendKind } from "./weekends";

const API = join(import.meta.dirname, "..", "..", "..", "public", "api");
const read = <T>(rel: string): T | null => (existsSync(join(API, rel)) ? (JSON.parse(readFileSync(join(API, rel), "utf8")) as T) : null);

function fare(cc: string, price: number, over: Partial<Fare> = {}): Fare {
  return {
    price,
    depart: "2027-03-05",
    return: "2027-03-12",
    oneWay: false,
    originAirport: "IAD",
    destAirport: "XXX",
    destCity: "XXX",
    destCityName: `City ${cc}`,
    countryCode: cc,
    airline: "XX",
    stops: 1,
    market: "us",
    seenDaysAgo: 1,
    stale: false,
    estimate: false,
    ...over,
  };
}
const cand = (cc: string, price: number, over: Partial<Fare> = {}): Candidate => ({ cc, fare: fare(cc, price, over) });

describe("flag", () => {
  it("is off by default", () => {
    expect(FLAGS.twists).toBe(false);
  });
});

describe("complete round trips", () => {
  it("needs both dates, DC out and DC back", () => {
    const ok = { origin: "IAD", depart: "2027-03-05", return: "2027-03-07", oneWay: false, price: 400 };
    expect(isCompleteRoundTrip(ok)).toBe(true);
    for (const a of ["DCA", "BWI", "WAS"]) expect(isCompleteRoundTrip({ ...ok, origin: a })).toBe(true);
    expect(isCompleteRoundTrip({ ...ok, oneWay: true })).toBe(false);
    expect(isCompleteRoundTrip({ ...ok, return: null })).toBe(false);
    expect(isCompleteRoundTrip({ ...ok, depart: undefined })).toBe(false);
    expect(isCompleteRoundTrip({ ...ok, return: "2027-03-05" })).toBe(false);
    expect(isCompleteRoundTrip({ ...ok, origin: "PHL" })).toBe(false);
    expect(isCompleteRoundTrip({ ...ok, returnTo: "JFK" })).toBe(false);
    expect(isCompleteRoundTrip({ ...ok, returnTo: "BWI" })).toBe(true);
    expect([...DC_AIRPORTS].sort()).toEqual(["BWI", "DCA", "IAD", "WAS"]);
  });
  it("never takes an estimate or an unpriced trip", () => {
    const ok = { origin: "IAD", depart: "2027-03-05", return: "2027-03-07", oneWay: false, price: 400 };
    expect(isCompleteRoundTrip({ ...ok, estimate: true })).toBe(false);
    for (const price of [null, undefined, 0, -5, NaN, Infinity]) expect(isCompleteRoundTrip({ ...ok, price })).toBe(false);
  });
});

describe("been-there config", () => {
  it("ships empty", () => {
    const cfg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "data", "been-there.json"), "utf8"));
    expect(cfg.visited).toEqual([]);
    expect(beenThereCount()).toBe(0);
  });
  it("reads alpha-2 and alpha-3 codes and skips junk", () => {
    expect([...parseBeenThere(["pt", "JPN", "ZZ", 4, null])].sort()).toEqual(["JP", "PT"]);
    expect(parseBeenThere("PT").size).toBe(0);
  });
  it("joins the visited hatch only when the flag is on", () => {
    const device = new Set(["FR"]);
    const cfg = new Set(["PT"]);
    expect(withBeenThere(device, false, cfg)).toBe(device);
    expect([...withBeenThere(device, true, cfg)].sort()).toEqual(["FR", "PT"]);
    expect(withBeenThere(device, true, new Set())).toBe(device);
  });
});

describe("surprise me", () => {
  const list = Array.from({ length: 30 }, (_, i) => cand(`C${i}`, 300 + i * 50));
  it("keeps the cheapest third, never fewer than 5", () => {
    expect(surprisePool(list).map((c) => c.cc)).toEqual(list.slice(0, 10).map((c) => c.cc));
    expect(surprisePool(list.slice(0, 6))).toHaveLength(5);
    expect(surprisePool(list.slice(0, 3))).toHaveLength(3);
  });
  it("ignores one-ways and incomplete trips", () => {
    const pool = surprisePool([cand("OW", 100, { oneWay: true, return: null }), cand("NR", 110, { return: null }), cand("PH", 120, { originAirport: "PHL" }), cand("OK", 900)]);
    expect(pool.map((c) => c.cc)).toEqual(["OK"]);
  });
  it("never picks an estimate, even the cheapest", () => {
    const pool = surprisePool([cand("ES", 50, { estimate: true }), cand("NP", 60, { price: Number.NaN }), cand("OK", 900)]);
    expect(pool.map((c) => c.cc)).toEqual(["OK"]);
  });
  it("leaves visited countries out unless nothing else is left", () => {
    expect(surprisePool(list, new Set(["C0", "C1"]))[0].cc).toBe("C2");
    expect(surprisePool(list.slice(0, 2), new Set(["C0", "C1"])).map((c) => c.cc)).toEqual(["C0", "C1"]);
  });
  it("is not the cheapest every time, and not the same country twice in a row", () => {
    const picks = new Set<string>();
    let last: string | null = null;
    for (let i = 0; i < 50; i++) {
      const p: Candidate = pickSurprise(list, { last, random: () => (i * 0.37) % 1 })!;
      expect(p.cc).not.toBe(last);
      picks.add(p.cc);
      last = p.cc;
    }
    expect(picks.size).toBeGreaterThan(3);
    expect([...picks].every((cc) => +cc.slice(1) < 10)).toBe(true);
  });
  it("returns null with nothing to pick", () => {
    expect(pickSurprise([cand("OW", 100, { oneWay: true, return: null })])).toBeNull();
  });
});

describe("weekend escapes", () => {
  const row = (depart: string, ret: string | null, over: Partial<DateRow> = {}): DateRow => ({
    origin: "IAD",
    dest: "LIS",
    depart,
    return: ret,
    type: ret ? "rt" : "ow",
    price: 500,
    seenAt: "2026-12-10T00:00:00Z",
    deepLink: "https://example.com/x",
    ...over,
  });
  it("knows Fri-Sun and Thu-Mon", () => {
    expect(weekendKind("2027-03-05", "2027-03-07")).toBe("fri-sun"); // Fri -> Sun
    expect(weekendKind("2027-03-04", "2027-03-08")).toBe("thu-mon"); // Thu -> Mon
    expect(weekendKind("2027-03-05", "2027-03-08")).toBeNull(); // Fri -> Mon
    expect(weekendKind("2027-03-06", "2027-03-08")).toBeNull(); // Sat -> Mon
    expect(weekendKind("2027-03-04", "2027-03-07")).toBeNull(); // Thu -> Sun
  });
  it("keeps complete DC round trips only, from today on, cheapest first, once each", () => {
    const file: DatesFile = {
      generatedAt: "x",
      month: "2027-03",
      names: { LIS: "Lisbon" },
      countries: {
        PT: [
          row("2027-03-05", "2027-03-07", { price: 640 }),
          row("2027-03-04", "2027-03-08", { price: 520 }),
          row("2027-03-05", null),
          row("2027-03-12", "2027-03-14", { origin: "PHL" }),
          row("2027-02-26", "2027-02-28"),
          row("2027-03-05", "2027-03-07", { type: "ow" }),
          row("2027-03-11", "2027-03-15", { price: 0 }),
          { ...row("2027-03-18", "2027-03-22", { price: 100 }), estimate: true } as DateRow,
        ],
      },
    };
    const out = weekendEscapes([file, file, null], "2027-03-01");
    expect(out.map((e) => [e.kind, e.price])).toEqual([
      ["thu-mon", 520],
      ["fri-sun", 640],
    ]);
    expect(out[0].destName).toBe("Lisbon");
  });
  it("lists the rows as HTML, escaped", () => {
    const [e] = weekendEscapes([{ generatedAt: "x", month: "2027-03", names: { LIS: "<b>" }, countries: { PT: [row("2027-03-05", "2027-03-07")] } }], "2027-03-01");
    const html = weekendsHtml([e]);
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("Fri–Sun Mar 5–7");
    expect(weekendsHtml([])).toContain("No weekend round trips");
  });
  it("asks for the next 12 months", () => {
    expect(nextMonths("2026-12-13")).toEqual([
      "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05",
      "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11",
    ]);
  });
});

const datesDir = join(API, "dates");
describe.skipIf(!read("globe.json") || !existsSync(datesDir))("twists on the real snapshot", () => {
  const globe = read<GlobeResponse>("globe.json")!;
  const files = readdirSync(datesDir).sort().map((f) => read<DatesFile>(`dates/${f}`));

  it("weekend escapes are all Fri-Sun or Thu-Mon round trips from DC", () => {
    const out = weekendEscapes(files, "2000-01-01");
    expect(out.length).toBeGreaterThan(0);
    for (const e of out) {
      expect(DC_AIRPORTS.has(e.origin)).toBe(true);
      expect(weekendKind(e.depart, e.return)).toBe(e.kind);
      expect(e.price).toBeGreaterThan(0);
    }
  });

  it("surprise picks only complete round trips from the cheap end", () => {
    const cands = [...shownMap(globe, "rt")].flatMap(([cc, s]) => (s.fare ? [{ cc, fare: s.fare }] : []));
    const pool = surprisePool(cands);
    const complete = cands.filter((c) => fareIsComplete(c.fare));
    expect(pool.length).toBe(Math.max(SURPRISE.poolMin, Math.ceil(complete.length * SURPRISE.poolShare)));
    const max = pool[pool.length - 1].fare.price;
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const p = pickSurprise(cands, { random: () => i / 40 })!;
      expect(fareIsComplete(p.fare)).toBe(true);
      expect(p.fare.estimate).toBe(false);
      expect(p.fare.price).toBeLessThanOrEqual(max);
      seen.add(p.cc);
    }
    expect(seen.size).toBeGreaterThan(5);
  });
});
