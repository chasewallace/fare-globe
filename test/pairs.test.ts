import { describe, it, expect } from "vitest";
import { generatePairs, candidateCities } from "../src/pairs";
import { createGeo, distanceKm } from "../src/geo";
import { DOMESTIC_COUNTRIES, GROUND, HUBS } from "../src/config";
import { connectedByLand } from "../src/landmass";
import { fromLatest, fromPricesForDates } from "../src/normalize";
import { hasProbeFixtures, probeBody } from "./helpers/fixtures";

const geo = createGeo();
const has = (pairs: { a: string; b: string }[], a: string, b: string) => pairs.some((p) => p.a === a && p.b === b);

describe("pair generator", () => {
  const pairs = generatePairs(HUBS, geo);

  it("includes BUE-SCL in both directions (~1,140 km, both on the South American landmass)", () => {
    expect(has(pairs, "BUE", "SCL")).toBe(true);
    expect(has(pairs, "SCL", "BUE")).toBe(true);
    const p = pairs.find((x) => x.a === "BUE" && x.b === "SCL")!;
    expect(p.km).toBeGreaterThan(1000);
    expect(p.km).toBeLessThan(1300);
  });

  it("respects GROUND.maxKm and the same-landmass rule exactly (matches brute force over the same cities)", () => {
    expect(pairs.every((p) => p.km <= GROUND.maxKm)).toBe(true);
    const cities = [...new Set(HUBS)].map((c) => geo.city(c)!).filter((c) => !DOMESTIC_COUNTRIES.has(c.country));
    const brute = new Set<string>();
    for (const a of cities) for (const b of cities) {
      if (a.code === b.code) continue;
      if (!connectedByLand(a, b)) continue;
      if (distanceKm(a, b) <= GROUND.maxKm) brute.add(`${a.code}-${b.code}`);
    }
    expect(new Set(pairs.map((p) => `${p.a}-${p.b}`))).toEqual(brute);
  });

  it("a lower cutoff drops longer pairs; known examples in and out", () => {
    expect(has(pairs, "MAD", "LIS")).toBe(true); // ~500 km
    expect(has(pairs, "BUE", "LIM")).toBe(false); // ~3,100 km
    expect(has(generatePairs(["BUE", "SCL"], geo, 1000), "BUE", "SCL")).toBe(false);
  });

  it("never pairs across water: islands, island nations, Africa/Europe, the Darién Gap", () => {
    expect(has(generatePairs(["MNL", "OKA"], geo), "MNL", "OKA")).toBe(false); // Chase's bug: Manila -> Okinawa "by bus"
    expect(has(generatePairs(["MNL", "TPE", "HKG", "SGN"], geo), "MNL", "HKG")).toBe(false);
    expect(has(generatePairs(["MAD", "CMN"], geo), "MAD", "CMN")).toBe(false); // Strait of Gibraltar
    expect(has(generatePairs(["LON", "DUB"], geo), "LON", "DUB")).toBe(false); // Irish Sea
    expect(has(generatePairs(["PTY", "BOG"], geo), "PTY", "BOG")).toBe(false); // Darién Gap, no road
    expect(has(generatePairs(["NAS", "HAV"], geo), "NAS", "HAV")).toBe(false);
    expect(has(generatePairs(["YTO", "YMQ"], geo), "YTO", "YMQ")).toBe(true); // same landmass
    expect(has(generatePairs(["LON", "PAR"], geo), "LON", "PAR")).toBe(true); // Channel Tunnel, listed explicitly
    expect(has(generatePairs(["LON", "AMS"], geo), "LON", "AMS")).toBe(false); // the tunnel is UK-FR/BE only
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
