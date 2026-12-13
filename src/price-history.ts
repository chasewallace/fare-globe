// Price history export for the trip card (feature flag FEATURES.priceHistory, src/flags.ts).
// The UI is static, so the price_history table (src/history.ts: cheapest price seen per route per UTC day)
// reaches it as small JSON files, one per destination country: public/api/history/CC.json, loaded when
// that country's card opens.
//
// - Washington is one origin: WAS (DCA, IAD) and BWI are merged into "DC" by taking the cheaper of the
//   two on each day, because the card shows the cheapest fare from any DC airport.
// - A route goes into the file of every non-home country it touches (a Lisbon-Madrid leg is in PT and ES).
//   Domestic countries (DOMESTIC_COUNTRIES) get no file.
// - File: { generatedAt, start, routes: { "DC-LIS-rt": [[dayOffset, price], ...] } }, dayOffset counted in
//   days from `start` (the oldest day in the file), price in whole USD. Rows are sorted by day.
import { DOMESTIC_COUNTRIES, HOME_CITIES } from "./config";
import type { Geo } from "./geo";
import { DEAL } from "./history";

export const HOME_KEY = "DC";

/** When a route has enough history for a percentile: the deal rule's thresholds (src/history.ts). */
export const HISTORY_RULE = { minObs: DEAL.minObs, minSpanDays: DEAL.minSpanDays } as const;

export interface HistoryFile {
  generatedAt: string;
  /** YYYY-MM-DD, day 0 of the offsets */
  start: string;
  /** route key -> [dayOffset, price][] sorted by day */
  routes: Record<string, [number, number][]>;
}

export type Obs = { day: string; price: number };

const DAY_MS = 86_400_000;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** "WAS-LIS-rt" -> "DC-LIS-rt"; home city codes on either end become DC. */
export function mergedKey(routeKey: string): string {
  const [a, b, t] = routeKey.split("-");
  const end = (c: string) => (HOME_CITIES.has(c) ? HOME_KEY : c);
  return `${end(a)}-${end(b)}-${t}`;
}

/** Merge home cities into DC, keeping the cheapest price per merged route per day. */
export function mergeHome(history: Map<string, Obs[]>): Map<string, Obs[]> {
  const byKey = new Map<string, Map<string, number>>();
  for (const [k, obs] of history) {
    const mk = mergedKey(k);
    const days = byKey.get(mk) ?? byKey.set(mk, new Map()).get(mk)!;
    for (const o of obs) {
      const cur = days.get(o.day);
      if (cur === undefined || o.price < cur) days.set(o.day, o.price);
    }
  }
  const out = new Map<string, Obs[]>();
  for (const [k, days] of byKey) out.set(k, [...days].sort(([x], [y]) => (x < y ? -1 : 1)).map(([day, price]) => ({ day, price })));
  return out;
}

/** Countries a merged route belongs to: every end that is not DC and not domestic. */
export function routeCountries(key: string, geo: Geo): string[] {
  const [a, b] = key.split("-");
  const out = new Set<string>();
  for (const c of [a, b]) {
    if (c === HOME_KEY) continue;
    const cc = geo.city(c)?.country;
    if (cc && !DOMESTIC_COUNTRIES.has(cc)) out.add(cc);
  }
  return [...out];
}

/** public/api/history/CC.json documents (path relative to public/api -> document). */
export function buildHistoryFiles(history: Map<string, Obs[]>, geo: Geo, now: number): Map<string, HistoryFile> {
  const merged = mergeHome(history);
  const byCountry = new Map<string, [string, Obs[]][]>();
  for (const [k, obs] of merged) {
    if (!obs.length) continue;
    for (const cc of routeCountries(k, geo)) (byCountry.get(cc) ?? byCountry.set(cc, []).get(cc)!).push([k, obs]);
  }
  const generatedAt = new Date(now).toISOString();
  const files = new Map<string, HistoryFile>();
  for (const cc of [...byCountry.keys()].sort()) {
    const routes = byCountry.get(cc)!.sort(([x], [y]) => (x < y ? -1 : 1));
    const start = routes.reduce((m, [, obs]) => (obs[0].day < m ? obs[0].day : m), routes[0][1][0].day);
    const t0 = dayMs(start);
    const doc: HistoryFile = { generatedAt, start, routes: {} };
    for (const [k, obs] of routes) doc.routes[k] = obs.map((o) => [Math.round((dayMs(o.day) - t0) / DAY_MS), Math.round(o.price)]);
    files.set(`history/${cc}.json`, doc);
  }
  return files;
}

/** Observations back from a file row. */
export function routeObs(file: HistoryFile, key: string): Obs[] {
  const rows = file.routes[key];
  if (!rows) return [];
  const t0 = dayMs(file.start);
  return rows.map(([d, price]) => ({ day: new Date(t0 + d * DAY_MS).toISOString().slice(0, 10), price }));
}

/** True when a route has enough history for a percentile: >= 5 days spanning >= 14 days. */
export function hasEnoughHistory(obs: Obs[]): boolean {
  if (obs.length < HISTORY_RULE.minObs) return false;
  const days = obs.map((o) => dayMs(o.day));
  return (Math.max(...days) - Math.min(...days)) / DAY_MS >= HISTORY_RULE.minSpanDays;
}

/**
 * How good a price is against the route's history: the share of observed days whose cheapest price was
 * higher than `price` (ties count half), 0-100. 90 = cheaper than 90% of the days seen.
 * undefined when the route doesn't have enough history (hasEnoughHistory).
 */
export function pricePercentile(price: number, obs: Obs[]): number | undefined {
  if (!hasEnoughHistory(obs)) return undefined;
  let above = 0;
  let tie = 0;
  for (const o of obs) {
    if (o.price > price) above++;
    else if (o.price === price) tie++;
  }
  return Math.round(((above + tie / 2) / obs.length) * 100);
}

/**
 * Daily series of a trip made of several legs: on each day every leg was seen, the sum of the legs'
 * cheapest prices. A lower bound for a multi-ticket total (each leg's cheapest may be on different dates).
 * For the complete-trip totals (duet/complete-trips); not used by the card yet.
 */
export function combineLegs(legs: Obs[][]): Obs[] {
  if (!legs.length) return [];
  const maps = legs.map((l) => new Map(l.map((o) => [o.day, o.price])));
  return legs[0]
    .filter((o) => maps.every((m) => m.has(o.day)))
    .map((o) => ({ day: o.day, price: maps.reduce((s, m) => s + m.get(o.day)!, 0) }));
}
