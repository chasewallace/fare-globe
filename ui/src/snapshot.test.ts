import { describe, expect, it } from "vitest";
import { cheapestFromGlobe, filterCombos, filterCountry, mergeCombos, mergeCountries, mergeGlobes, monthsIn, normalizeAsOf } from "./snapshot";
import type { Combo, CountryResponse, Fare, Option } from "./types";

const fare = (destCity: string, price: number, depart: string, extra: Partial<Fare> = {}): Fare => ({
  price, depart, return: null, oneWay: true, originAirport: "IAD", destAirport: destCity, destCity, destCityName: destCity,
  countryCode: "PT", airline: "TP", stops: 0, market: "us", seenDaysAgo: 1, stale: false, estimate: false, ...extra,
});
const opt = (legs: Fare[], total: number | null): Option => ({
  structure: "round-trip", label: "", total, legs, estimate: false, missingLeg: false, googleFlightsUrl: "",
});
const combo = (a: string, b: string, o: Option[]): Combo => ({
  cityA: a, cityAName: a, countryA: "PT", cityB: b, cityBName: b, countryB: "ES", groundKm: 600, groundHint: "",
  options: o, headline: o.filter((x) => x.total != null).sort((x, y) => x.total! - y.total!)[0] ?? null,
});
const country = (fares: Fare[], asOf: string): CountryResponse => ({ asOf, country: { cc: "PT", name: "Portugal" }, fares, facts: null });

describe("static snapshot", () => {
  it("lists the months of a range, across a year end", () => {
    expect(monthsIn({ from: "2026-11", to: "2027-02" })).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });
  it("takes asOf, else generatedAt", () => {
    expect(normalizeAsOf({ generatedAt: "2026-12-13T06:00:00Z" }).asOf).toBe("2026-12-13T06:00:00Z");
    expect(normalizeAsOf({ asOf: "a", generatedAt: "b" }).asOf).toBe("a");
  });
  it("merges month globes to the cheapest per country and the latest time", () => {
    const g = mergeGlobes([
      { asOf: "2026-12-12T06:00:00Z", countries: { PT: { cheapest: fare("LIS", 400, "2027-03-02") }, JP: { cheapest: null } } },
      { asOf: "2026-12-13T06:00:00Z", countries: { PT: { cheapest: fare("OPO", 350, "2027-04-02") }, JP: { cheapest: fare("TYO", 700, "2027-04-09") } } },
    ]);
    expect(g.countries.PT.cheapest?.price).toBe(350);
    expect(g.countries.JP.cheapest?.price).toBe(700);
    expect(g.asOf).toBe("2026-12-13T06:00:00Z");
    expect(cheapestFromGlobe(g, 1).fares.map((f) => f.price)).toEqual([350]);
  });
  it("merges country months to the cheapest fare per city", () => {
    const c = mergeCountries([
      country([fare("LIS", 400, "2027-03-02"), fare("OPO", 500, "2027-03-05")], "2026-12-13T06:00:00Z"),
      country([fare("LIS", 380, "2027-04-02")], "2026-12-13T06:00:00Z"),
    ]);
    expect(c.fares.map((f) => [f.destCity, f.price])).toEqual([["LIS", 380], ["OPO", 500]]);
  });
  it("cuts the all-dates country file to the range", () => {
    const c = filterCountry(country([fare("LIS", 400, "2027-03-02"), fare("OPO", 500, "2027-05-05")], "t"), { from: "2027-04", to: "2027-05" });
    expect(c.fares.map((f) => f.destCity)).toEqual(["OPO"]);
  });
  it("cuts combos to options departing in range and re-picks the headline", () => {
    const r = filterCombos(
      { asOf: "t", combos: [combo("LIS", "MAD", [opt([fare("LIS", 300, "2027-03-01")], 600), opt([fare("LIS", 350, "2027-04-01")], 700)])] },
      { from: "2027-04", to: "2027-04" },
    );
    expect(r.combos[0].headline?.total).toBe(700);
    expect(filterCombos(r, { from: "2027-09", to: "2027-09" }).combos).toEqual([]);
  });
  it("keeps the cheaper copy of the same combo across months", () => {
    const a = combo("LIS", "MAD", [opt([fare("LIS", 300, "2027-03-01")], 600)]);
    const b = combo("LIS", "MAD", [opt([fare("LIS", 300, "2027-04-01")], 550)]);
    expect(mergeCombos([{ asOf: "t", combos: [a] }, { asOf: "t", combos: [b] }]).combos.map((c) => c.headline?.total)).toEqual([550]);
  });
});
