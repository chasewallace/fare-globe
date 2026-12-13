// Leg pull planner. Pure functions; the Worker persists RouteState, the day's queue and the cursor in D1.
//
// priority = value x staleness x volatility
//   value      : seeds 100, catch-alls 50, routes 1 + bonuses (in a top combo, country with no fare yet)
//   staleness  : time since last pull / target interval (never pulled = 10, capped at 10)
//   volatility : EWMA of relative min-price change between pulls, mapped to [0.5, 3]
// Routes that come back empty back off 7 / 14 / 28 days. Budget: 850 scheduled requests per UTC day
// (50 reserve under the 900 hard cap, never used here), at most 40 requests per Worker invocation.
// The planner queue is phase 1 of the nightly search (sweep + combo legs, capped at SEARCH.plannedMax);
// phase 2, the fill, lives in search.ts.
import { BACKOFF_DAYS, BUDGET, HOME_SEEDS, MARKET, NEAR_MONTHS, ROUTE_HOME } from "./config";
import type { RouteState } from "./types";

export const DAY_MS = 86_400_000;
const MAX_STALENESS = 10;
const VOL_MIN = 0.5;
const VOL_MAX = 3;

export interface LedgerView {
  scheduled: number;
  reserve: number;
}

const blank = (key: string, kind: RouteState["kind"], value: number, over: Partial<RouteState>): RouteState => ({
  key, kind, market: MARKET, value, lastPulled: null, emptyStreak: 0, nextDue: null, volatility: 1, lastMinPrice: null, pulls: 0, ...over,
});

/** Months YYYY-MM starting at `now`'s UTC month. */
export function monthsFrom(now: number, n: number): string[] {
  const d = new Date(now);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1)).toISOString().slice(0, 7));
}

/** Seed and catch-all routes for the given months, for every home seed code (WAS, BWI). */
export function seedRoutes(months: string[]): RouteState[] {
  const out: RouteState[] = [];
  for (const home of HOME_SEEDS) {
    for (const m of months) {
      for (const ow of [true, false]) out.push(blank(`out_seed:${home}:${m}:${ow ? "ow" : "rt"}`, "out_seed", 100, { origin: home, month: m, oneWay: ow }));
      out.push(blank(`in_seed:${home}:${m}`, "in_seed", 100, { destination: home, month: m, oneWay: true }));
    }
    out.push(blank(`out_catchall:${home}`, "out_catchall", 50, { origin: home, oneWay: true }));
    // Round-trip catch-all (docs/coverage.md): the one-way catch-all is the only source for 10 countries in the
    // Dec 13 cache, and its round-trip twin had never been asked. 2 calls a night.
    out.push(blank(`out_catchall:${home}:rt`, "out_catchall", 50, { origin: home, oneWay: false }));
    out.push(blank(`in_catchall:${home}`, "in_catchall", 50, { destination: home, oneWay: true }));
  }
  return out;
}

/** Per-route calendar pulls: inbound B->WAS and outbound WAS->A. */
export function cityRoutes(inbound: Iterable<string>, outbound: Iterable<string>, market = MARKET): RouteState[] {
  const out: RouteState[] = [];
  for (const b of new Set(inbound)) out.push(blank(`in_route:${b}:${ROUTE_HOME}`, "in_route", 1, { origin: b, destination: ROUTE_HOME, oneWay: true, market }));
  for (const a of new Set(outbound)) out.push(blank(`out_route:${ROUTE_HOME}:${a}`, "out_route", 1, { origin: ROUTE_HOME, destination: a, oneWay: true, market }));
  return out;
}

/**
 * Merge the desired route set with stored state: keep state for known keys, add new keys,
 * drop seeds for months that have passed (and routes no longer desired). Values come from `desired`.
 */
export function mergeRoutes(existing: RouteState[], desired: RouteState[]): RouteState[] {
  const byKey = new Map(existing.map((r) => [r.key, r]));
  return desired.map((d) => {
    const e = byKey.get(d.key);
    return e ? { ...e, value: d.value, market: d.market } : d;
  });
}

/** Target refresh interval (days) before volatility scaling. */
export function baseIntervalDays(r: RouteState, now: number): number {
  if (r.kind === "out_seed" || r.kind === "in_seed") {
    const idx = monthsFrom(now, 24).indexOf(r.month ?? "");
    return idx >= 0 && idx < NEAR_MONTHS ? 1 : 3.5; // near months daily, far months twice a week
  }
  if (r.kind === "out_catchall" || r.kind === "in_catchall") return 1;
  return 3;
}

export function staleness(r: RouteState, now: number): number {
  if (r.lastPulled === null) return MAX_STALENESS;
  return Math.min(MAX_STALENESS, Math.max(0, (now - r.lastPulled) / (baseIntervalDays(r, now) * DAY_MS)));
}

export const priority = (r: RouteState, now: number) => r.value * staleness(r, now) * r.volatility;
export const isDue = (r: RouteState, now: number) => r.nextDue === null || now >= r.nextDue;

/** Scheduled budget left today. Never dips into the on-demand reserve. */
export const scheduledRemaining = (l: LedgerView) => Math.max(0, BUDGET.dailyScheduled - l.scheduled);
export const reserveRemaining = (l: LedgerView) => Math.max(0, BUDGET.reserve - l.reserve);

/** Today's queue: due routes by descending priority, truncated to the remaining scheduled budget (and to `limit`). */
export function planDay(routes: RouteState[], now: number, ledger: LedgerView, limit = Infinity): string[] {
  return routes
    .filter((r) => isDue(r, now))
    .map((r) => ({ key: r.key, p: priority(r, now) }))
    .sort((a, b) => b.p - a.p || a.key.localeCompare(b.key))
    .slice(0, Math.min(limit, scheduledRemaining(ledger)))
    .map((x) => x.key);
}

/** Next slice of the queue for one invocation: <= perInvocation and <= remaining budget. */
export function nextBatch(queue: string[], cursor: number, ledger: LedgerView, perInvocation: number = BUDGET.perInvocation): { keys: string[]; cursor: number; done: boolean } {
  const n = Math.max(0, Math.min(perInvocation, scheduledRemaining(ledger), queue.length - cursor));
  const keys = queue.slice(cursor, cursor + n);
  const next = cursor + n;
  return { keys, cursor: next, done: next >= queue.length || scheduledRemaining(ledger) - n <= 0 };
}

/** Update refresh state after a pull. rows = rows returned; minPrice = cheapest fare in the result. */
export function applyResult(r: RouteState, res: { rows: number; minPrice: number | null }, now: number): RouteState {
  const pulls = r.pulls + 1;
  if (res.rows === 0) {
    const emptyStreak = r.emptyStreak + 1;
    const days = BACKOFF_DAYS[Math.min(emptyStreak, BACKOFF_DAYS.length) - 1];
    return { ...r, pulls, lastPulled: now, emptyStreak, nextDue: now + days * DAY_MS };
  }
  let volatility = r.volatility;
  if (r.lastMinPrice && res.minPrice) {
    const change = Math.abs(res.minPrice - r.lastMinPrice) / r.lastMinPrice;
    const target = VOL_MIN + 10 * change; // 0% -> 0.5, 5% -> 1.0, 25%+ -> 3
    volatility = Math.min(VOL_MAX, Math.max(VOL_MIN, 0.6 * r.volatility + 0.4 * target));
  }
  const intervalDays = Math.min(7, Math.max(1, baseIntervalDays(r, now) / volatility));
  return { ...r, pulls, lastPulled: now, emptyStreak: 0, volatility, lastMinPrice: res.minPrice ?? r.lastMinPrice, nextDue: now + intervalDays * DAY_MS };
}

/** Route value from the latest join: cities in top combos or in countries without a fare get pulled sooner. */
export function routeValue(city: string, topCities: Set<string>, cityInUncoveredCountry: Set<string>): number {
  return 1 + (topCities.has(city) ? 2 : 0) + (cityInUncoveredCountry.has(city) ? 1 : 0);
}
