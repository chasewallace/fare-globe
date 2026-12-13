// OpenStreetMap ferry routes (route=ferry ways and relations) -> SurfaceRoute[]. Pure: the build script
// (scripts/build-surface.ts) does the Overpass requests and the caching.
//
// Data © OpenStreetMap contributors, available under the Open Database License (ODbL 1.0). Routes derived
// from it form a Derivative Database: data/surface-routes.json must keep the attribution below and, if it is
// published or used publicly, be offered under the ODbL (see data/surface/README.md).
import type { SurfaceRoute } from "./graph";
import { parseDuration } from "./graph";

export const OSM_ATTRIBUTION = "Ferry routes © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)";

/** Overpass QL for ferry ways and relations within radiusM of any of the points. */
export function overpassQuery(points: { lat: number; lon: number }[], radiusM: number, timeoutS = 120): string {
  const parts = points.flatMap(({ lat, lon }) => {
    const at = `(around:${radiusM},${lat.toFixed(4)},${lon.toFixed(4)})`;
    return [`way["route"="ferry"]${at};`, `relation["route"="ferry"]${at};`];
  });
  return `[out:json][timeout:${timeoutS}];\n(\n${parts.join("\n")}\n);\nout tags geom qt;`;
}

interface LatLon {
  lat: number;
  lon: number;
}
interface OsmMember {
  type: "node" | "way" | "relation";
  ref: number;
  role?: string;
  lat?: number;
  lon?: number;
  geometry?: LatLon[];
}
interface OsmElement {
  type: "node" | "way" | "relation";
  id: number;
  tags?: Record<string, string>;
  geometry?: LatLon[];
  members?: OsmMember[];
}
export interface OverpassResponse {
  elements: OsmElement[];
}

const STOP_ROLES = /^(stop|stop_entry_only|stop_exit_only|platform)/;

/** The two ends of a ferry way or relation, or null when the element has no usable geometry. */
export function endpoints(e: OsmElement): [LatLon, LatLon] | null {
  if (e.type === "way") {
    const g = e.geometry ?? [];
    return g.length >= 2 ? [g[0], g[g.length - 1]] : null;
  }
  if (e.type === "relation") {
    const ms = e.members ?? [];
    const stops = ms.filter((m) => m.type === "node" && STOP_ROLES.test(m.role ?? "") && m.lat !== undefined);
    if (stops.length >= 2) {
      const a = stops[0], b = stops[stops.length - 1];
      return [{ lat: a.lat!, lon: a.lon! }, { lat: b.lat!, lon: b.lon! }];
    }
    const ways = ms.filter((m) => m.type === "way" && (m.geometry?.length ?? 0) >= 2);
    if (!ways.length) return null;
    const first = ways[0].geometry!, last = ways[ways.length - 1].geometry!;
    if (ways.length === 1) return [first[0], first[first.length - 1]];
    // Orient the chain: start at the end of the first way that is not shared with the second, and vice versa.
    const near = (p: LatLon, q: LatLon) => Math.abs(p.lat - q.lat) < 1e-4 && Math.abs(p.lon - q.lon) < 1e-4;
    const second = ways[1].geometry!;
    const touches = (p: LatLon) => near(p, second[0]) || near(p, second[second.length - 1]);
    const start = touches(first[0]) ? first[first.length - 1] : first[0];
    const prev = ways[ways.length - 2].geometry!;
    const touchesPrev = (p: LatLon) => near(p, prev[0]) || near(p, prev[prev.length - 1]);
    const end = touchesPrev(last[0]) ? last[last.length - 1] : last[0];
    return [start, end];
  }
  return null;
}

/** Maps a terminal's position to the nearest city code (within the caller's radius), or null. */
export type NearestCity = (p: LatLon) => string | null;

/**
 * Ferry routes between two different cities. Duplicates (the same city pair from several ways or relations,
 * or a relation and its member way) collapse to one route: the fastest one with a published duration.
 * OSM carries no usable fares, so priceUsd is always null.
 */
export function routesFromOverpass(resp: OverpassResponse, nearest: NearestCity, checkedOn: string): SurfaceRoute[] {
  const best = new Map<string, SurfaceRoute>();
  for (const e of resp.elements ?? []) {
    if (e.type !== "way" && e.type !== "relation") continue;
    const tags = e.tags ?? {};
    if (tags.route !== "ferry" || /^(no|private)$/.test(tags.access ?? "")) continue;
    const ends = endpoints(e);
    if (!ends) continue;
    const a = nearest(ends[0]);
    const b = nearest(ends[1]);
    if (!a || !b || a === b) continue;
    const route: SurfaceRoute = {
      from: a < b ? a : b,
      to: a < b ? b : a,
      mode: "ferry",
      minutes: parseDuration(tags.duration),
      priceUsd: null,
      ...(tags.operator ? { operator: tags.operator } : {}),
      source: "osm",
      sourceUrl: `https://www.openstreetmap.org/${e.type}/${e.id}`,
      checkedOn,
      ...(tags.name ? { note: tags.name } : {}),
    };
    const k = `${route.from}|${route.to}`;
    const cur = best.get(k);
    const better = !cur || (route.minutes !== null && (cur.minutes === null || route.minutes < cur.minutes));
    if (better) best.set(k, route);
  }
  return [...best.values()].sort((x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to));
}
