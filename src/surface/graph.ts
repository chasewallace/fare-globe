// Surface-route graph: real bus, train and ferry legs between two cities (Travelpayouts city codes), built by
// scripts/build-surface.ts into data/surface-routes.json from
//   - data/surface/operators.json: hand-entered facts from operators' own published timetables and fare pages,
//     one source URL and check date per route;
//   - OpenStreetMap route=ferry ways and relations via Overpass (ODbL, attribution required), when the build
//     script can reach Overpass.
// Pure (no I/O). Route data only for now: since complete-trips (PR #24) nothing prices a ground leg, and a
// leg may only enter a priced trip with a real dated fare (realFareUsd below; Chase, Dec 13: a published
// "from" fare doesn't count). The trip builder is the planned reader.

export type GroundMode = "bus" | "train" | "ferry";

export type SurfaceSource = "operator" | "osm";

export interface SurfaceRoute {
  /** city codes; a route is usable both ways unless oneWay is set */
  from: string;
  to: string;
  mode: GroundMode;
  /** door-to-door time on the vehicle as published (station to station), null when the source gives none */
  minutes: number | null;
  /** cheapest published one-way fare in USD, null when the source gives none (never estimated) */
  priceUsd: number | null;
  /**
   * "fare": a real fare for a bookable trip. "from": the operator's published lowest fare ("from $55, subject
   * to availability"), which is not a fare for any trip's dates and does not price a leg unless
   * SURFACE_ACCEPTS_FROM_FARES (below) is on. Missing means "from".
   */
  priceKind?: "fare" | "from";
  /** what the price is, e.g. "from, Standard class, subject to availability" */
  priceNote?: string;
  operator?: string;
  source: SurfaceSource;
  /** operator page or OSM element URL the facts came from */
  sourceUrl: string;
  /** day the source was read (YYYY-MM-DD) */
  checkedOn: string;
  oneWay?: boolean;
  note?: string;
}

export interface SurfaceGraph {
  version: 1;
  generatedAt: string;
  /** attribution lines that must travel with the data (ODbL for OSM-derived routes) */
  attribution: string[];
  routes: SurfaceRoute[];
}

export interface SurfaceIndex {
  /** every route usable from a to b, keyed "a|b" */
  byPair: Map<string, SurfaceRoute[]>;
  /** unordered pairs that have at least one route, "a|b" with a < b */
  pairs: Set<string>;
}

const key = (a: string, b: string) => `${a}|${b}`;

export function indexGraph(g: Pick<SurfaceGraph, "routes">): SurfaceIndex {
  const byPair = new Map<string, SurfaceRoute[]>();
  const pairs = new Set<string>();
  const add = (k: string, r: SurfaceRoute) => (byPair.get(k) ?? byPair.set(k, []).get(k)!).push(r);
  for (const r of g.routes) {
    if (!r.from || !r.to || r.from === r.to) continue;
    add(key(r.from, r.to), r);
    if (!r.oneWay) add(key(r.to, r.from), r);
    pairs.add(r.from < r.to ? key(r.from, r.to) : key(r.to, r.from));
  }
  return { byPair, pairs };
}

/**
 * The route to use from a to b: the cheapest one whose price counts (`counts`, by default any price); with no
 * such price, the fastest one (and the caller treats the leg as unpriced). null when there is no route.
 */
export function bestRoute(idx: SurfaceIndex, a: string, b: string, counts: (r: SurfaceRoute) => boolean = (r) => r.priceUsd !== null): SurfaceRoute | null {
  const list = idx.byPair.get(key(a, b));
  if (!list?.length) return null;
  const priced = list.filter(counts);
  const pool = priced.length ? priced : list;
  return [...pool].sort(
    (x, y) => (priced.length ? (x.priceUsd ?? 0) - (y.priceUsd ?? 0) : 0) || (x.minutes ?? Infinity) - (y.minutes ?? Infinity) || x.sourceUrl.localeCompare(y.sourceUrl),
  )[0];
}

export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

/** The hint shown in place of "by ground ~N h", e.g. "Eurostar train 2h 16m" or "ferry, time not published". */
export function surfaceHint(r: SurfaceRoute): string {
  const who = r.operator ? `${r.operator} ${r.mode}` : r.mode;
  return r.minutes === null ? `${who}, time not published` : `${who} ${formatMinutes(r.minutes)}`;
}

/** Parse an OSM-style duration ("6:06", "06:06:00", "PT6H6M", "45") into minutes; null when unreadable. */
export function parseDuration(s: string | undefined): number | null {
  if (!s) return null;
  const t = s.trim();
  let m = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Math.round(Number(m[3]) / 60) : 0);
  m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?$/i.exec(t);
  if (m && (m[1] || m[2] || m[3])) return Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  if (/^\d{1,4}$/.test(t)) return Number(t);
  return null;
}

/**
 * Operator pages publish only "from" fares (e.g. "from $55, subject to availability"). Chase (Dec 13): no
 * estimates anywhere, only real observed fares. A "from" floor is not a fare for the trip's dates, so it does
 * not price a leg unless this is switched on.
 */
export const SURFACE_ACCEPTS_FROM_FARES = false;

/** The route's fare when it counts as real, else null. */
export function realFareUsd(r: SurfaceRoute, acceptFrom = SURFACE_ACCEPTS_FROM_FARES): number | null {
  if (r.priceUsd === null) return null;
  if ((r.priceKind ?? "from") === "from" && !acceptFrom) return null;
  return r.priceUsd;
}
