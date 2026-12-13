import { describe, it, expect } from "vitest";
import { generatePairs, candidateCities } from "../src/pairs";
import { createGeo, distanceKm } from "../src/geo";
import { DOMESTIC_COUNTRIES, HUBS } from "../src/config";
import { fromLatest, fromPricesForDates } from "../src/normalize";
import { hasProbeFixtures, probeBody } from "./helpers/fixtures";

const geo = createGeo();
const has = (pairs: { a: string; b: string }[], a: string, b: string) => pairs.some((p) => p.a === a && p.b === b);

describe("pair generator", () => {
  const pairs = generatePairs(HUBS, geo);

  it("includes BUE-SCL in both directions (~1,140 km, different countries, same continent)", () => {
    expect(has(pairs, "BUE", "SCL")).toBe(true);
    expect(has(pairs, "SCL", "BUE")).toBe(true);
    const p = pairs.find((x) => x.a === "BUE" && x.b === "SCL")!;
    expect(p.km).toBeGreaterThan(1000);
    expect(p.km).toBeLessThan(1300);
  });

  it("respects the 2,500 km cutoff exactly (matches brute force over the same cities)", () => {
    expect(pairs.every((p) => p.km <= 2500)).toBe(true);
    const cities = [...new Set(HUBS)].map((c) => geo.city(c)!).filter((c) => !DOMESTIC_COUNTRIES.has(c.country));
    const brute = new Set<string>();
    for (const a of cities) for (const b of cities) {
      if (a.code === b.code) continue;
      if (a.country !== b.country && a.continent !== b.continent) continue;
      if (distanceKm(a, b) <= 2500) brute.add(`${a.code}-${b.code}`);
    }
    expect(new Set(pairs.map((p) => `${p.a}-${p.b}`))).toEqual(brute);
  });

  it("a lower cutoff drops longer pairs; known examples in and out", () => {
    expect(has(pairs, "MAD", "LIS")).toBe(true); // ~500 km
    const lonAth = distanceKm(geo.city("LON")!, geo.city("ATH")!);
    expect(has(pairs, "LON", "ATH")).toBe(lonAth <= 2500);
    expect(has(pairs, "BUE", "LIM")).toBe(false); // ~3,100 km
    expect(has(generatePairs(["BUE", "SCL"], geo, 1000), "BUE", "SCL")).toBe(false);
  });

  it("different continent + different country is excluded even when close; same country always allowed", () => {
    expect(distanceKm(geo.city("MAD")!, geo.city("CMN")!)).toBeLessThan(2500);
    expect(has(pairs, "MAD", "CMN")).toBe(false); // Spain (EU) / Morocco (AF)
    expect(has(generatePairs(["YTO", "YMQ"], geo), "YTO", "YMQ")).toBe(true); // same country
  });

  it("never pairs US/home cities and never pairs a city with itself", () => {
    const p = generatePairs(["WAS", "BWI", "NYC", "MIA", "SJU", "LON", "LON", "PAR"], geo);
    expect(p.every((x) => !["WAS", "BWI", "NYC", "MIA", "SJU"].includes(x.a) && !["WAS", "BWI", "NYC", "MIA", "SJU"].includes(x.b))).toBe(true);
    expect(p.every((x) => x.a !== x.b)).toBe(true);
    expect(p.length).toBe(2);
  });
});

describe.skipIf(!hasProbeFixtures)("pair universe from probe fixtures", () => {
  it("candidate cities from real seeds + hubs yield pairs that still include BUE-SCL", () => {
    const ctx = { pulledAt: "2026-12-13T00:00:00Z", cityCode: geo.cityCode };
    const fares = [
      ...fromPricesForDates(probeBody("b3").data, { ...ctx, market: "us", source: "out_seed" }),
      ...fromLatest(probeBody("a1").data, { ...ctx, market: "us", source: "in_catchall" }),
    ];
    const cities = candidateCities(fares, geo);
    expect(cities.length).toBeGreaterThan(150);
    expect(cities).not.toContain("WAS");
    const pairs = generatePairs(cities, geo);
    expect(has(pairs, "BUE", "SCL")).toBe(true);
    expect(pairs.length).toBeGreaterThan(1000);
    expect(pairs.length).toBeLessThan(200_000);
  });
});
