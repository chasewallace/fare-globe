// Acceptance tests for complete-trip pricing (Chase, Dec 13) on the real snapshot in public/api, regenerated
// offline from data/antipode.sqlite (npm run export -- --max-calls 0):
//   (a) every price on the globe and in the list comes from a trip that starts and ends in DC;
//   (b) no country's price comes from a lone one-way;
//   (c) Sint Maarten (SX) shows a full complete-trip total, never the $127 (or $107) one-way;
//   and no estimate of any kind is left (Chase, 9:53 AM: real observed fares only).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STAY_DAYS } from "../src/config";
import { homeList } from "../ui/src/selection";
import { shownMap } from "../ui/src/shown";
import type { Fare, GlobeResponse } from "../ui/src/types";

const API = join(import.meta.dirname, "..", "public", "api");
const DC = new Set(["DCA", "IAD", "BWI", "WAS"]);
const read = (p: string) => JSON.parse(readFileSync(join(API, p), "utf8"));
const jsonFiles = (dir: string) => (existsSync(join(API, dir)) ? readdirSync(join(API, dir)).filter((f) => f.endsWith(".json")).map((f) => join(dir, f)) : []);
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** A price is a whole trip DC -> destination -> DC, made of real tickets whose prices add up to it. */
function expectCompleteTrip(f: Fare, where: string) {
  expect(f.oneWay, where).toBe(false);
  expect(f.return, where).toBeTruthy();
  const t = f.trip!;
  expect(t, where).toBeTruthy();
  expect(t.pieces.reduce((s, p) => s + p.price, 0), where).toBeCloseTo(f.price, -1); // rounding of each piece
  const first = t.pieces[0];
  const last = t.pieces[t.pieces.length - 1];
  expect(DC.has(first.originAirport), `${where} starts in DC`).toBe(true);
  if (t.kind === "round-trip") {
    expect(t.pieces, where).toHaveLength(1);
    expect(first.oneWay, where).toBe(false);
    expect(first.return, where).toBe(f.return);
  } else {
    expect(t.kind, where).toBe("two-one-ways");
    expect(t.pieces, where).toHaveLength(2);
    expect(t.pieces.every((p) => p.oneWay && p.return === null), where).toBe(true);
    expect(DC.has(last.destAirport) || DC.has(last.destCity), `${where} ends in DC`).toBe(true);
    const stay = days(first.depart, last.depart);
    expect(stay, `${where} stay`).toBeGreaterThanOrEqual(STAY_DAYS.min);
    expect(stay, `${where} stay`).toBeLessThanOrEqual(STAY_DAYS.max + 1); // arrival is the day after departure at most
  }
}

describe.skipIf(!existsSync(join(API, "globe.json")))("[snapshot] acceptance: complete trips on the real snapshot", () => {
  // Read only if present: describe bodies run at collection even when skipped or filtered out (test:unit).
  const globe = (existsSync(join(API, "globe.json")) ? read("globe.json") : { countries: {} }) as GlobeResponse;
  const entries = Object.entries(globe.countries);
  const shown = shownMap(globe);
  const list = homeList(shown);

  it("(a) every globe and list price is a whole trip from DC back to DC", () => {
    const priced = entries.filter(([, e]) => e.cheapestTrip);
    expect(priced.length).toBeGreaterThan(90);
    for (const [cc, e] of priced) expectCompleteTrip(e.cheapestTrip!, `globe ${cc}`);
    expect(list.length).toBe(priced.length);
    for (const f of list) expect(f).toEqual(globe.countries[f.countryCode].cheapestTrip);
    for (const f of read("cheapest.json").fares as Fare[]) expectCompleteTrip(f, `cheapest ${f.countryCode}`);
    for (const p of jsonFiles("globe")) {
      for (const [cc, e] of Object.entries(read(p).countries) as [string, { cheapestTrip: Fare | null }][]) if (e.cheapestTrip) expectCompleteTrip(e.cheapestTrip, `${p} ${cc}`);
    }
    for (const p of jsonFiles("country")) {
      const doc = read(p);
      if (doc.cheapestTrip) expectCompleteTrip(doc.cheapestTrip, `${p} cheapestTrip`);
      for (const f of doc.fares as Fare[]) expectCompleteTrip(f, `${p} ${f.destCity}`);
    }
  });

  it("(a) every date-file row is a whole trip with a return date, and its tickets add up", () => {
    for (const p of jsonFiles("dates")) {
      for (const [cc, rows] of Object.entries(read(p).countries) as [string, any[]][]) {
        for (const r of rows) {
          expect(r.type, `${p} ${cc}`).toBe("rt");
          expect(r.return, `${p} ${cc}`).toBeTruthy();
          expect(DC.has(r.origin), `${p} ${cc} origin ${r.origin}`).toBe(true);
          if (r.kind === "two-one-ways") {
            expect(r.pieces.reduce((s: number, x: any) => s + x.price, 0)).toBeCloseTo(r.price, -1);
            expect(DC.has(r.pieces[1].dest), `${p} ${cc} home ${r.pieces[1].dest}`).toBe(true);
          }
        }
      }
    }
  });

  it("(b) no country's price comes from a lone one-way; one-way-only countries are grey with no price", () => {
    for (const [cc, e] of entries) {
      expect(e.cheapestTrip?.oneWay ?? false, cc).toBe(false);
      if (e.noWayHome) {
        expect(e.cheapestTrip, cc).toBeNull();
        expect(shown.get(cc)!.fare, cc).toBeNull();
        expect(list.some((f) => f.countryCode === cc), cc).toBe(false);
      }
    }
    expect(entries.filter(([, e]) => e.noWayHome).length).toBeGreaterThan(0);
  });

  it("(c) Sint Maarten shows the whole trip, never a one-way price", () => {
    const sx = globe.countries.SX.cheapestTrip!;
    expectCompleteTrip(sx, "SX");
    expect(sx.price).toBeGreaterThan(300);
    expect([107, 127]).not.toContain(sx.price);
    expect(list.find((f) => f.countryCode === "SX")!.price).toBe(sx.price);
    expect(read("country/SX.json").cheapestTrip.price).toBe(sx.price);
  });

  it("no estimates, combos, ground legs, stitched trips or old one-way fields anywhere in the snapshot", () => {
    expect(existsSync(join(API, "combos"))).toBe(false);
    for (const p of ["globe.json", "cheapest.json", ...jsonFiles("globe"), ...jsonFiles("country"), ...jsonFiles("dates")]) {
      const text = readFileSync(join(API, p), "utf8");
      expect(text, p).not.toMatch(/"estimate"|stitched|"combos"|ground|positioning|missingLeg|cheapestRoundTrip|cheapestOneWay|"cheapest":|open-jaw/);
    }
  });
});
