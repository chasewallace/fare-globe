// Surface routes (task 7, Dec 13): the shared flags config, the surface-route graph, OSM ferry parsing, and
// combos built only from real routes with real ground fares (no estimates anywhere).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGeo, distanceKm } from "../src/geo";
import { bestRoute, realFareUsd, formatMinutes, indexGraph, parseDuration, surfaceHint, type SurfaceGraph, type SurfaceRoute } from "../src/surface/graph";
import { endpoints, overpassQuery, routesFromOverpass, type OverpassResponse } from "../src/surface/osm";

const geo = createGeo();
const route = (p: Partial<SurfaceRoute>): SurfaceRoute => ({
  from: "LON", to: "PAR", mode: "train", minutes: 136, priceUsd: 55, priceKind: "fare", operator: "Eurostar",
  source: "operator", sourceUrl: "https://example.test/lon-par", checkedOn: "2026-12-13", ...p,
});

describe("surface-route graph", () => {
  it("indexes routes both ways unless one-way, and skips self-loops", () => {
    const idx = indexGraph({ routes: [route({}), route({ from: "ATH", to: "JTR", mode: "ferry", oneWay: true }), route({ from: "X", to: "X" })] });
    expect(idx.byPair.has("PAR|LON")).toBe(true);
    expect(idx.byPair.has("JTR|ATH")).toBe(false);
    expect([...idx.pairs].sort()).toEqual(["ATH|JTR", "LON|PAR"]);
  });

  it("picks the cheapest route whose price counts, else the fastest", () => {
    const idx = indexGraph({ routes: [route({ priceUsd: 80, sourceUrl: "a" }), route({ priceUsd: 40, priceKind: "from", sourceUrl: "b" }), route({ priceUsd: null, minutes: 100, sourceUrl: "c" })] });
    expect(bestRoute(idx, "LON", "PAR")!.sourceUrl).toBe("b");
    expect(bestRoute(idx, "LON", "PAR", (r) => realFareUsd(r) !== null)!.sourceUrl).toBe("a");
    expect(bestRoute(idx, "LON", "PAR", () => false)!.sourceUrl).toBe("c");
    expect(bestRoute(idx, "LON", "AMS")).toBeNull();
  });

  it("parses durations and writes the hint", () => {
    expect(parseDuration("6:06")).toBe(366);
    expect(parseDuration("06:06:00")).toBe(366);
    expect(parseDuration("PT2H16M")).toBe(136);
    expect(parseDuration("45")).toBe(45);
    expect(parseDuration("about 6 hours")).toBeNull();
    expect(formatMinutes(136)).toBe("2h 16m");
    expect(surfaceHint(route({}))).toBe("Eurostar train 2h 16m");
    expect(surfaceHint(route({ operator: undefined, mode: "ferry", minutes: null }))).toBe("ferry, time not published");
  });

  it("a published 'from' fare or a missing price never prices a leg (Chase: no estimates anywhere)", () => {
    expect(realFareUsd(route({}))).toBe(55);
    expect(realFareUsd(route({ priceKind: "from" }))).toBeNull();
    expect(realFareUsd(route({ priceKind: undefined }))).toBeNull();
    expect(realFareUsd(route({ priceKind: "from" }), true)).toBe(55);
    expect(realFareUsd(route({ priceUsd: null }))).toBeNull();
  });

  it("the committed graph is small, attributed, uses known cities and invents no prices", () => {
    const file = join(import.meta.dirname, "..", "data", "surface-routes.json");
    const text = readFileSync(file, "utf8");
    const g = JSON.parse(text) as SurfaceGraph;
    expect(text.length).toBeLessThan(200_000);
    expect(g.attribution.length).toBeGreaterThan(0);
    if (g.routes.some((r) => r.source === "osm")) expect(g.attribution.join(" ")).toMatch(/OpenStreetMap contributors.*ODbL/);
    for (const r of g.routes) {
      expect(geo.city(r.from), r.from).toBeDefined();
      expect(geo.city(r.to), r.to).toBeDefined();
      expect(r.sourceUrl).toMatch(/^https:\/\//);
      if (r.source === "osm") expect(r.priceUsd).toBeNull();
      if (r.priceUsd !== null) expect(r.priceKind ?? "from").toMatch(/^(fare|from)$/);
    }
  });
});

describe("OSM ferry parsing", () => {
  const resp: OverpassResponse = {
    elements: [
      { type: "way", id: 1, tags: { route: "ferry", duration: "06:06", operator: "Blue Star Ferries", name: "Piraeus - Santorini" },
        geometry: [{ lat: 37.94, lon: 23.64 }, { lat: 37.5, lon: 24.5 }, { lat: 36.39, lon: 25.43 }] },
      { type: "way", id: 2, tags: { route: "ferry", duration: "8:00" }, geometry: [{ lat: 36.39, lon: 25.43 }, { lat: 37.94, lon: 23.64 }] },
      { type: "way", id: 3, tags: { route: "ferry", access: "private" }, geometry: [{ lat: 37.94, lon: 23.64 }, { lat: 36.39, lon: 25.43 }] },
      { type: "relation", id: 4, tags: { route: "ferry" }, members: [
        { type: "node", ref: 1, role: "stop", lat: 37.94, lon: 23.64 }, { type: "node", ref: 2, role: "stop", lat: 37.95, lon: 23.65 }] },
    ],
  };
  const near = (p: { lat: number; lon: number }) => (distanceKm(p, geo.city("ATH")!) < 60 ? "ATH" : distanceKm(p, geo.city("JTR")!) < 60 ? "JTR" : null);

  it("maps both ends to cities, keeps the fastest duplicate, drops private and same-city routes, never prices", () => {
    const routes = routesFromOverpass(resp, near, "2026-12-13");
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({ from: "ATH", to: "JTR", mode: "ferry", minutes: 366, priceUsd: null, source: "osm", sourceUrl: "https://www.openstreetmap.org/way/1" });
  });

  it("relation ends come from its first and last stops", () => {
    expect(endpoints(resp.elements[3])).toEqual([{ lat: 37.94, lon: 23.64 }, { lat: 37.95, lon: 23.65 }]);
  });

  it("the Overpass query asks for ferry ways and relations around each point", () => {
    const q = overpassQuery([{ lat: 37.94, lon: 23.64 }], 60000);
    expect(q).toContain('way["route"="ferry"](around:60000,37.9400,23.6400);');
    expect(q).toContain('relation["route"="ferry"](around:60000,37.9400,23.6400);');
  });
});

describe("real fares only", () => {
  it("a route prices a leg only with a real dated fare, never a 'from' floor or no fare", () => {
    expect(realFareUsd(route({}))).toBe(55);
    expect(realFareUsd(route({ priceKind: "from" }))).toBeNull();
    expect(realFareUsd(route({ priceKind: undefined }))).toBeNull();
    expect(realFareUsd(route({ priceUsd: null }))).toBeNull();
  });
});
