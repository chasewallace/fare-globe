// Ground legs (Dec 13): only real surface routes (data/surface-routes.json, behind the surfaceRoutes flag)
// with a real ground fare, and only when the ground option saves >= GROUND.minSavingsUsd against the
// cheapest all-flight trip to the same country. No estimates anywhere: an unpriced ground leg is never shown.
// Acceptance tests run on the real snapshot in public/api (regenerated offline from data/antipode.sqlite).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GROUND } from "../src/config";
import { applyGroundRule, groundKmBetween } from "../src/export";
import { createGeo } from "../src/geo";
import { connectedByLand, landmassOf } from "../src/landmass";
import type { ApiCombo, ApiOption } from "../src/trips";
import { indexGraph, type SurfaceGraph } from "../src/surface/graph";
import { landPathKm } from "../src/water";
import { groundCombos } from "../ui/src/trip";
import type { Combo, CombosResponse, CountryResponse } from "../ui/src/types";

const geo = createGeo();
const API = join(import.meta.dirname, "..", "public", "api");
const city = (c: string) => geo.city(c)!;

describe("landmass table and land path", () => {
  it("Manila and Okinawa are not connected by land (Chase's iPhone bug)", () => {
    expect(connectedByLand(city("MNL"), city("OKA"))).toBe(false);
    expect(groundKmBetween(city("MNL"), city("OKA"))).toBeNull();
  });

  it("islands and island nations are their own landmass", () => {
    expect(landmassOf(city("OKA"))).not.toBe(landmassOf(city("TYO"))); // Ryukyu
    expect(landmassOf(city("MNL"))).not.toBe(landmassOf(city("CEB"))); // Luzon / Cebu
    expect(landmassOf(city("TPE"))).not.toBe(landmassOf(city("HKG"))); // Taiwan
    expect(landmassOf(city("CMB"))).not.toBe(landmassOf(city("DEL"))); // Sri Lanka
    expect(landmassOf(city("DPS"))).not.toBe(landmassOf(city("JKT"))); // Bali / Java
    expect(landmassOf(city("LON"))).not.toBe(landmassOf(city("PAR"))); // GB, joined only by the tunnel
    expect(landmassOf(city("DUB"))).not.toBe(landmassOf(city("LON"))); // Ireland
    expect(landmassOf(city("PMO"))).not.toBe(landmassOf(city("ROM"))); // Sicily
    expect(landmassOf(city("TCI"))).not.toBe(landmassOf(city("MAD"))); // Canaries
  });

  it("the Channel Tunnel is allowed for UK-FR/BE only", () => {
    expect(connectedByLand(city("LON"), city("PAR"))).toBe(true);
    expect(connectedByLand(city("LON"), city("BRU"))).toBe(true);
    expect(connectedByLand(city("LON"), city("AMS"))).toBe(false);
    expect(connectedByLand(city("EDI"), city("LON"))).toBe(true);
  });

  it("a straight line over the sea inside one landmass is rejected; a coast road is not", () => {
    expect(landPathKm(city("HEL"), city("TLL"))).toBeNull(); // Gulf of Finland
    expect(landPathKm(city("STO"), city("RIX"))).toBeNull(); // Baltic Sea
    expect(landPathKm(city("ROM"), city("SPU"))).toBeNull(); // Adriatic
    const bcnVlc = landPathKm(city("BCN"), city("VLC"))!; // the straight line is over the sea, the coast is land
    expect(bcnVlc).toBeGreaterThan(300);
    expect(bcnVlc).toBeLessThan(400);
    expect(landPathKm(city("BUE"), city("SCL"))).toBeLessThan(1300);
    expect(landPathKm(city("BKK"), city("SGN"))).toBeLessThan(900);
  });
});

const opt = (structure: ApiOption["structure"], total: number): ApiOption => ({
  structure, label: structure, total, legs: [], estimate: true, missingLeg: false, googleFlightsUrl: "",
});
const combo = (options: ApiOption[], groundPriceUsd: number | null = 60): ApiCombo => ({
  cityA: "A", cityAName: "A", countryA: "XA", cityB: "B", cityBName: "B", countryB: "XB",
  groundKm: 500, groundHint: "", options, headline: options[0] ?? null, groundPriceUsd,
});

describe("savings rule (applyGroundRule)", () => {
  const flight = opt("round-trip", 1500);

  it("keeps an option saving exactly the threshold, drops one a dollar short; savings net of the ground fare", () => {
    // rt-* totals already include the real ground fare; the others get it added.
    const g = 60;
    const kept = applyGroundRule([combo([opt("rt-a-ground-back", 1000), opt("two-one-ways", 1000 - g + 1)])], flight);
    expect(kept).toHaveLength(1);
    expect(kept[0].options.map((o) => [o.structure, o.savings])).toEqual([["rt-a-ground-back", GROUND.minSavingsUsd]]);
    expect(kept[0].headline!.structure).toBe("rt-a-ground-back");
  });

  it("drops a combo with no option saving enough, and everything when there is no all-flight price", () => {
    expect(applyGroundRule([combo([opt("rt-b-ground-start", 1001)])], flight)).toEqual([]);
    expect(applyGroundRule([combo([opt("rt-b-ground-start", 100)])], null)).toEqual([]);
  });

  it("never shows a combo whose ground leg has no real fare (no estimates anywhere)", () => {
    expect(applyGroundRule([combo([opt("rt-a-ground-back", 100)], null)], flight)).toEqual([]);
    const { groundPriceUsd: _g, ...older } = combo([opt("rt-a-ground-back", 100)]);
    expect(applyGroundRule([older as ApiCombo], flight)).toEqual([]); // older combos had no ground fare at all
  });

  it("the threshold comes from config (one constant)", () => {
    expect(GROUND.minSavingsUsd).toBe(500);
    expect(applyGroundRule([combo([opt("rt-a-ground-back", 1200)])], flight, 300)).toHaveLength(1);
  });

  it("UI guard: options without a savings figure (older snapshots) or under the threshold are not shown", () => {
    const c = (savings: number | undefined) => ({ ...combo([{ ...opt("rt-a-ground-back", 900), savings }]) }) as unknown as Combo;
    expect(groundCombos([c(undefined), c(499)])).toEqual([]);
    expect(groundCombos([c(500)])).toHaveLength(1);
  });
});

describe.skipIf(!existsSync(join(API, "combos")))("acceptance: the real snapshot in public/api", () => {
  // (the body is collected even when skipped, so the read is guarded)
  const files = existsSync(join(API, "combos")) ? readdirSync(join(API, "combos")).filter((f) => f.endsWith(".json")) : [];
  const docs = files.map((f) => [f.slice(0, 2), JSON.parse(readFileSync(join(API, "combos", f), "utf8")) as CombosResponse] as const);
  const all = docs.flatMap(([cc, d]) => d.combos.map((c) => [cc, c, d.allFlight ?? null] as const));
  const graph = JSON.parse(readFileSync(join(import.meta.dirname, "..", "data", "surface-routes.json"), "utf8")) as SurfaceGraph;
  const surface = indexGraph(graph);

  it("every ground combo is a real surface route with a real ground fare, within GROUND.maxKm", () => {
    for (const [, c] of all) {
      const k = `${c.cityA}|${c.cityB}`;
      expect(surface.byPair.has(k), k).toBe(true);
      expect(c.groundPriceUsd, k).toBeTypeOf("number");
      expect(c.groundKm).toBeLessThanOrEqual(GROUND.maxKm);
      expect(c.options.every((o) => !o.estimate && o.structure !== "open-jaw-estimate"), k).toBe(true);
    }
  });

  it("MNL / OKA never appear as a ground pair", () => {
    for (const [, c] of all) expect([c.cityA, c.cityB].sort().join("-")).not.toBe("MNL-OKA");
  });

  it("every ground option beats the all-flight alternative of its country by >= $500, and says by how much", () => {
    for (const [cc, c, allFlight] of all) {
      expect(allFlight?.total, cc).toBeTypeOf("number");
      expect([c.countryA, c.countryB]).toContain(cc);
      expect(c.options.length).toBeGreaterThan(0);
      expect(c.headline).toEqual(c.options[0]);
      for (const o of c.options) {
        const ground = o.structure === "rt-a-ground-back" || o.structure === "rt-b-ground-start" ? 0 : c.groundPriceUsd!;
        expect(o.savings, `${cc} ${c.cityA}-${c.cityB} ${o.structure}`).toBe(Math.round(allFlight!.total! - (o.total! + ground)));
        expect(o.savings!).toBeGreaterThanOrEqual(GROUND.minSavingsUsd);
      }
    }
  });

  it("the all-flight version is the country's cheapest flight-only trip (never dearer than its cheapest round trip)", () => {
    for (const [cc, d] of docs) {
      const file = join(API, "country", `${cc}.json`);
      if (!d.allFlight || !existsSync(file)) continue;
      const country = JSON.parse(readFileSync(file, "utf8")) as CountryResponse;
      expect(["round-trip", "two-one-ways"]).toContain(d.allFlight.structure);
      if (country.cheapestRoundTrip) expect(d.allFlight.total!, cc).toBeLessThanOrEqual(country.cheapestRoundTrip.price);
    }
  });
});
