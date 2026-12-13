// Country shapes (Natural Earth 50m via world-atlas, ids remapped to ISO alpha-2 at build time),
// tap hit-testing and pill anchors. Loaded once from /generated/countries-50m.json.
import { geoArea, geoBounds, geoCentroid, geoContains } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { Feature, MultiLineString } from "geojson";

export interface CountryShape {
  cc: string;
  features: Feature[];
  /** [[west, south], [east, north]]; west > east when the box crosses the antimeridian */
  bounds: [[number, number], [number, number]];
  anchor: [number, number]; // [lng, lat]
}

export interface World {
  shapes: Map<string, CountryShape>;
  borders: MultiLineString;
  coast: MultiLineString;
}

// Hand-placed pill anchors (spec §5.3: not the centroid). [lng, lat]
const ANCHORS: Record<string, [number, number]> = {
  CA: [-80, 51],
  GB: [-2, 53],
  RU: [55, 57],
  FR: [2.4, 46.6],
  NO: [9, 61],
  CL: [-70.8, -33.5],
  AR: [-64.5, -34.5],
  NZ: [172.5, -41.5],
  ID: [112, -7.4],
  MY: [102, 4],
  PT: [-8.1, 39.6],
  IS: [-18.5, 64.9],
  DK: [9.3, 56],
  JP: [138.3, 36.2],
  GR: [22, 39.4],
  IT: [12.6, 42.8],
  ES: [-3.7, 40.2],
  HR: [16.2, 45.4],
  US: [-77.4, 38.9],
  BR: [-48, -14],
  CN: [108, 33],
  AU: [134, -25],
  IN: [79, 22],
  MX: [-101, 22],
  PH: [121.5, 15.5],
  VN: [106, 16],
  TH: [101, 15.5],
  NL: [5.4, 52.2],
  HN: [-86.6, 14.8],
  PA: [-80.2, 8.5],
  CR: [-84.1, 10],
  FJ: [178, -17.8],
  KI: [-157.4, 1.9],
};

let world: Promise<World> | null = null;

export function loadWorld(): Promise<World> {
  world ??= fetch("/generated/countries-50m.json")
    .then((r) => {
      if (!r.ok) throw new Error(`countries ${r.status}`);
      return r.json();
    })
    .then(build);
  return world;
}

function build(topo: any): World {
  const obj = topo.objects.countries;
  const fc = feature(topo, obj) as { features: Feature[] };
  const groups = new Map<string, Feature[]>();
  for (const f of fc.features) {
    const cc = f.id as string | null;
    if (!cc) continue;
    let g = groups.get(cc);
    if (!g) groups.set(cc, (g = []));
    g.push(f);
  }
  const shapes = new Map<string, CountryShape>();
  for (const [cc, features] of groups) {
    shapes.set(cc, { cc, features, bounds: unionBounds(features), anchor: ANCHORS[cc] ?? anchorOf(features) });
  }
  const borders = mesh(topo, obj, (a: any, b: any) => a !== b && a.id !== b.id);
  const coast = mesh(topo, obj, (a: any, b: any) => a === b);
  return { shapes, borders, coast };
}

export function unionBounds(fs: Feature[]): [[number, number], [number, number]] {
  if (fs.length === 1) return geoBounds(fs[0]);
  const fc = { type: "FeatureCollection", features: fs } as const;
  return geoBounds(fc as any);
}

/** Centroid of the largest polygon (keeps France's anchor in Europe, not between it and Guiana). */
export function anchorOf(fs: Feature[]): [number, number] {
  let best: { area: number; c: [number, number] } | null = null;
  for (const f of fs) {
    const g = f.geometry;
    const polys =
      g.type === "MultiPolygon"
        ? g.coordinates.map((coordinates) => ({ type: "Polygon" as const, coordinates }))
        : g.type === "Polygon"
          ? [g]
          : [];
    for (const p of polys) {
      const area = geoArea(p);
      if (!best || area > best.area) best = { area, c: geoCentroid(p) };
    }
  }
  return best?.c ?? geoCentroid(fs[0]);
}

export function inBounds(b: CountryShape["bounds"], lng: number, lat: number): boolean {
  const [[w, s], [e, n]] = b;
  if (lat < s - 0.01 || lat > n + 0.01) return false;
  return w <= e ? lng >= w - 0.01 && lng <= e + 0.01 : lng >= w - 0.01 || lng <= e + 0.01;
}

/** Country under a point, or null for ocean. Small islands win over the larger box around them. */
export function countryAt(w: World, lng: number, lat: number): string | null {
  for (const s of w.shapes.values()) {
    if (!inBounds(s.bounds, lng, lat)) continue;
    for (const f of s.features) if (geoContains(f, [lng, lat])) return s.cc;
  }
  return null;
}

/** Nearest country within maxDeg (for taps on tiny islands). */
export function nearestCountry(w: World, lng: number, lat: number, maxDeg = 1.2): string | null {
  let best: { cc: string; d: number } | null = null;
  for (const s of w.shapes.values()) {
    const [x, y] = s.anchor;
    let dx = Math.abs(x - lng);
    if (dx > 180) dx = 360 - dx;
    const d = Math.hypot(dx * Math.cos((lat * Math.PI) / 180), y - lat);
    if (d < maxDeg && (!best || d < best.d)) best = { cc: s.cc, d };
  }
  return best?.cc ?? null;
}

// Airports and cities (IATA code -> [lat, lon, countryCode]); lazy, used by arcs and layover badges.
let places: Promise<Record<string, [number, number, string]>> | null = null;
let placesSync: Record<string, [number, number, string]> | null = null;
export function loadPlaces() {
  places ??= fetch("/generated/places.json")
    .then((r) => (r.ok ? r.json() : {}))
    .then((p) => (placesSync = p));
  return places;
}
export const placeSync = (code: string) => placesSync?.[code] ?? null;
export const countryOfAirport = (code: string): string | undefined => placesSync?.[code]?.[2];

/** Washington area, the origin. */
export const ORIGIN = { lat: 38.95, lng: -77.45, code: "IAD" };
