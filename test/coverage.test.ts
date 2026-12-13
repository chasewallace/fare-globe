import { describe, expect, it } from "vitest";
import { commercialCountries, countryStatus, coverageOf, outboundByCountry } from "../src/coverage";
import { buildSnapshot } from "../src/export";
import { createGeo } from "../src/geo";
import type { Fare } from "../src/types";

const geo = createGeo();
const NOW = Date.parse("2026-12-13T09:00:00Z");
const TODAY = "2026-12-13";

const rt = (origin: string, dest: string, price: number, depart = "2027-02-10", ret = "2027-02-24"): Fare => ({
  originCity: origin, destCity: dest, departDate: depart, returnDate: ret, airline: "", stops: 1, market: "us", priceUsd: price,
  foundAt: "2026-12-12T00:00:00Z", pulledAt: "2026-12-12T00:00:00Z", source: "out_seed",
});

// East African neighbours of Kenya with ordinary round trips, plus Kenya as one itinerary quoted from WAS and BWI.
const neighbours = [rt("WAS", "ADD", 1150), rt("WAS", "DAR", 1300), rt("WAS", "EBB", 1250), rt("WAS", "KGL", 1400), rt("WAS", "JNB", 1100)];
const kenya = [rt("WAS", "NBO", 2097, "2026-12-15", "2026-12-30"), rt("BWI", "NBO", 2255, "2026-12-15", "2026-12-30")];
const status = (fares: Fare[], history?: Map<string, { day: string; price: number }[]>) => countryStatus(outboundByCountry(fares, geo, TODAY), geo, history);

describe("weak price rule", () => {
  it("catches Kenya: one itinerary (WAS and BWI quoting it count once) and >= 40% above the 5 nearest", () => {
    const ke = status([...neighbours, ...kenya]).get("KE")!.rt!;
    expect(ke.fare.priceUsd).toBe(2097);
    expect(ke.itineraries).toBe(1);
    expect(ke.single).toBe(true);
    expect(ke.neighborMedian).toBe(1250);
    expect(ke.weak).toBe(true);
  });

  it("a single observation alone is not weak", () => {
    const ke = status([...neighbours, rt("WAS", "NBO", 1300, "2026-12-15", "2026-12-30")]).get("KE")!.rt!;
    expect(ke.single).toBe(true);
    expect(ke.weak).toBe(false); // 1300 < 1.4 x 1250
  });

  it("a second itinerary from the same search day is still one observation (the Dec 13 Kenya data)", () => {
    const ke = status([...neighbours, ...kenya, rt("WAS", "NBO", 2895, "2026-12-18", "2026-12-31")]).get("KE")!.rt!;
    expect(ke.itineraries).toBe(2);
    expect(ke.searchDays).toBe(1);
    expect(ke.weak).toBe(true);
  });

  it("expensive but seen on two different search days is not weak", () => {
    const later = { ...rt("WAS", "NBO", 2150, "2027-03-01", "2027-03-15"), foundAt: "2026-12-10T00:00:00Z" };
    const ke = status([...neighbours, ...kenya, later]).get("KE")!.rt!;
    expect(ke.searchDays).toBe(2);
    expect(ke.weak).toBe(false);
  });

  it("re-reading the same cached quote on later nights is not a new observation", () => {
    const history = new Map([["WAS-NBO-rt", [{ day: "2026-12-12", price: 2097 }, { day: "2026-12-13", price: 2097 }]]]);
    const ke = status([...neighbours, ...kenya], history).get("KE")!.rt!;
    expect(ke.historyDays).toBe(2);
    expect(ke.weak).toBe(true);
  });

  it("needs at least 3 neighbouring countries with a fare of the same trip type", () => {
    expect(status([neighbours[0], neighbours[1], ...kenya]).get("KE")!.rt!.weak).toBe(false);
  });

  it("round trip and one-way are judged separately", () => {
    const owNeighbours = neighbours.map((f) => ({ ...f, returnDate: null, priceUsd: f.priceUsd / 2 }));
    const s = status([...neighbours, ...owNeighbours, ...kenya]).get("KE")!;
    expect(s.rt!.weak).toBe(true);
    expect(s.ow).toBeUndefined();
  });

  it("the export marks the weak fare weak: true wherever it appears and never hides it", () => {
    const snap = buildSnapshot({ fares: [...neighbours, ...kenya], geo, now: NOW });
    const globe = snap.files.get("globe.json") as any;
    expect(globe.countries.KE.cheapestRoundTrip).toMatchObject({ price: 2097, weak: true });
    expect(globe.countries.KE.cheapest).toMatchObject({ price: 2097, weak: true });
    expect(globe.countries.ET.cheapestRoundTrip.weak).toBeUndefined();
    expect((snap.files.get("country/KE.json") as any).fares[0].weak).toBe(true);
    expect(snap.stats.weak).toBe(1);
    expect(JSON.stringify([...snap.files.values()])).not.toMatch(/"verified"/);
  });
});

describe("coverage against countries with a commercial airport", () => {
  it("excludes the US and its territories, and territories without an airport", () => {
    const c = commercialCountries();
    expect(c.has("KE")).toBe(true);
    expect(c.has("US")).toBe(false);
    expect(c.has("PR")).toBe(false);
    for (const cc of ["AQ", "VA", "MC", "PN"]) expect(c.has(cc)).toBe(false);
  });

  it("counts RT, OW and any fare, and the weak countries", () => {
    const s = status([...neighbours, ...kenya]);
    const cov = coverageOf(s, ["KE", "ET", "TZ", "UG", "RW", "ZA", "MN", "AQ"]);
    expect(cov).toMatchObject({ countriesWithCommercialAirport: 7, withAnyFare: 6, withRoundTrip: 6, withOneWay: 0, weak: 1 });
  });
});
