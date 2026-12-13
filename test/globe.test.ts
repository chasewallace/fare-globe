import { describe, it, expect } from "vitest";
import { cheapestPerCountry } from "../src/globe";
import { createGeo } from "../src/geo";
import { fromPricesForDates } from "../src/normalize";
import type { Fare } from "../src/types";
import { hasSpikeFixtures, spikeRows } from "./helpers/fixtures";

const geo = createGeo();
const NOW = Date.UTC(2026, 11, 13, 12);
const f = (dest: string, date: string, price: number, over: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: dest, departDate: date, returnDate: null, airline: "XX", stops: 0, market: "us", priceUsd: price,
  foundAt: "2026-12-12T00:00:00Z", pulledAt: "2026-12-13T00:00:00Z", source: "out_seed", ...over,
});

describe("cheapest per country per month", () => {
  it("min across cities, OW and RT, per (country, month); excludes domestic, inbound and past fares", () => {
    const rows = cheapestPerCountry([
      f("LON", "2027-01-10", 400), f("MAN", "2027-01-12", 350), f("LON", "2027-01-15", 300, { returnDate: "2027-01-25" }),
      f("LON", "2027-02-10", 500), f("MIA", "2027-01-10", 50), f("SJU", "2027-01-10", 60), f("PAR", "2026-12-01", 10),
      { ...f("PAR", "2027-01-20", 5), originCity: "LON", destCity: "WAS" },
      f("PAR", "2027-01-20", 420, { foundAt: "2026-11-20T00:00:00Z" }),
    ], geo, NOW);
    const gbJan = rows.find((r) => r.country === "GB" && r.month === "2027-01")!;
    expect(gbJan).toMatchObject({ priceUsd: 300, trip: "RT", destCity: "LON" });
    expect(rows.find((r) => r.country === "GB" && r.month === "2027-02")!.priceUsd).toBe(500);
    expect(rows.some((r) => r.country === "US" || r.country === "PR")).toBe(false);
    const frJan = rows.find((r) => r.country === "FR" && r.month === "2027-01")!;
    expect(frJan.priceUsd).toBe(420);
    expect(frJan.stale).toBe(true);
    expect(rows.find((r) => r.country === "FR" && r.month === "2026-12")).toBeUndefined();
  });
});

describe.skipIf(!hasSpikeFixtures)("globe on spike data", () => {
  it("covers dozens of countries with the spike's cheapest Jan fares", () => {
    const ctx = { pulledAt: "2026-12-13T01:04:00Z", cityCode: geo.cityCode, market: "us", source: "out_seed" as const };
    const fares = ["WAS", "BWI", "IAD", "DCA"].flatMap((o) => ["ow", "rt"].flatMap((k) => fromPricesForDates(spikeRows(`outbound_${o}_2027-01_${k}`), ctx)));
    const rows = cheapestPerCountry(fares, geo, Date.parse("2026-12-13T02:00:00Z")).filter((r) => r.month === "2027-01");
    expect(rows.length).toBeGreaterThan(30);
    expect(new Set(rows.map((r) => r.country)).size).toBe(rows.length);
  });
});
