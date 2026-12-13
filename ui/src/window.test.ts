// Acceptance: a Mar 20 - Apr 5, 2027 window on the real snapshot (public/api) shows only complete trips
// departing inside it and back by Apr 5, and their prices agree with the globe and country data.
// Same selection code as the app: datedShown (main.ts shown()) -> homeList (the Anywhere list).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { monthsFor, type DateFilter, type DatesFile } from "./dates";
import { datedShown, homeList } from "./selection";
import type { CountryResponse, Fare, GlobeResponse } from "./types";

const API = join(import.meta.dirname, "..", "..", "public", "api");
const read = <T>(rel: string): T | null => (existsSync(join(API, rel)) ? (JSON.parse(readFileSync(join(API, rel), "utf8")) as T) : null);

const WINDOW: DateFilter = { d: "2027-03-20", r: "2027-04-05", flex: "window" };
const FROM = WINDOW.d;
const TO = WINDOW.r!;
const inWindow = (f: Pick<Fare, "depart" | "return">) => f.depart >= FROM && f.depart <= TO && !!f.return && f.return <= TO;
const same = (a: Pick<Fare, "depart" | "return" | "destAirport">, b: Pick<Fare, "depart" | "return" | "destAirport">) =>
  a.depart === b.depart && (a.return ?? null) === (b.return ?? null) && a.destAirport === b.destAirport;

describe.skipIf(!read("globe.json") || !read("dates/2027-03.json"))("[snapshot] date window Mar 20 - Apr 5, 2027 on the real snapshot", () => {
  const globe = read<GlobeResponse>("globe.json")!;
  const months = monthsFor(WINDOW);
  const files = months.map((m) => read<DatesFile>(`dates/${m}.json`));
  const globeMonths = months.map((m) => read<GlobeResponse>(`globe/${m}.json`)!);

  it("loads the March and April files", () => {
    expect(months).toEqual(["2027-03", "2027-04"]);
    expect(files.every(Boolean)).toBe(true);
  });

  {
    {
      const shown = datedShown(globe, files, WINDOW);
      const matched = [...shown].filter(([, s]) => s.fare).map(([cc, s]) => [cc, s.fare!] as const);

      it("finds fares in the window", () => {
        expect(matched.length).toBeGreaterThan(10);
      });

      it("every fare shown departs inside the window (round trips are back by To)", () => {
        for (const [cc, f] of matched) expect(inWindow(f), `${cc} ${f.depart}-${f.return}`).toBe(true);
        const listed = homeList(shown);
        expect(listed.length).toBe(matched.length);
        for (const f of listed) {
          expect(inWindow(f), `${f.countryCode}`).toBe(true);
          expect(f.oneWay, f.countryCode).toBe(false);
        }
      });

      it("prices match the globe month files and the country files", () => {
        let compared = 0;
        for (const [cc, f] of matched) {
          const monthBest = globeMonths.map((g) => g.countries[cc]?.cheapestTrip ?? null).filter((x): x is Fare => !!x);
          // never cheaper than the cheapest fare of that type in the months it could depart in
          expect(f.price, cc).toBeGreaterThanOrEqual(Math.min(...monthBest.map((x) => x.price)));
          for (const b of monthBest) {
            // a month's cheapest fare that sits inside the window caps the window's price...
            if (inWindow(b)) expect(f.price, `${cc} vs globe ${b.depart}`).toBeLessThanOrEqual(b.price);
            // ...and the same itinerary has the same price
            if (same(f, b)) {
              expect(f.price, `${cc} ${f.depart}`).toBe(b.price);
              compared++;
            }
          }
          const country = read<CountryResponse>(`country/${cc}.json`);
          for (const row of country?.fares ?? []) {
            if (same(f, row)) {
              expect(f.price, `${cc} country row ${row.destAirport}`).toBe(row.price);
              compared++;
            }
          }
          const overall = globe.countries[cc]?.cheapestTrip;
          if (overall) expect(f.price, `${cc} vs globe.json`).toBeGreaterThanOrEqual(overall.price);
        }
        expect(compared).toBeGreaterThan(0);
      });
    }
  }
});
