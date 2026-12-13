// Orchestration: one pull invocation (cron, <=40 requests) and the nightly join. Plain TS over the DB
// interface, so it runs in node tests (node:sqlite + mocked fetch) and in the Worker (D1 + fetch).
import { createClient, RequestCapError } from "../scripts/lib/tp";
import { BUDGET, MONTHS_AHEAD } from "./config";
import * as db from "./db";
import type { DB } from "./db";
import { pullRoute, type TpClient } from "./fetchers";
import type { Geo } from "./geo";
import { cheapestPerCountry } from "./globe";
import { joinAll } from "./join";
import { candidateCities, generatePairs } from "./pairs";
import { loadCells, saveCells, sweepCell, type Cell } from "./search";
import { applyResult, cityRoutes, DAY_MS, mergeRoutes, monthsFrom, nextBatch, planDay, routeValue, scheduledRemaining, seedRoutes } from "./planner";
import type { Fare, RouteState } from "./types";

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);
const FARE_WINDOW_DAYS = 30; // fares older than this are ignored by the join (shown as stale after 7)
const TOP_OUT_ROUTES = 150; // outbound per-day calendars only for the A cities of the best combos

/** Desired route set for today: seeds + inbound routes for every candidate B + outbound calendars for top A. */
export async function desiredRoutes(d: DB, geo: Geo, now: number): Promise<RouteState[]> {
  const fares = await db.loadFares(d, utcDay(now), new Date(now - FARE_WINDOW_DAYS * DAY_MS).toISOString());
  const cities = candidateCities(fares, geo);
  const paired = new Set(generatePairs(cities, geo).map((p) => p.b));
  const { results: top } = await d
    .prepare("SELECT a_city, b_city FROM combos WHERE kind != 'none' ORDER BY total_usd ASC LIMIT ?")
    .bind(TOP_OUT_ROUTES * 4)
    .all<{ a_city: string; b_city: string }>();
  const topA = [...new Set(top.map((r) => r.a_city))].slice(0, TOP_OUT_ROUTES);
  const topCities = new Set([...top.map((r) => r.a_city), ...top.map((r) => r.b_city)]);
  const coveredCountries = new Set(fares.map((f) => geo.city(f.destCity)?.country));
  const uncovered = new Set(cities.filter((c) => !coveredCountries.has(geo.city(c)?.country)));
  const routes = [...seedRoutes(monthsFrom(now, MONTHS_AHEAD)), ...cityRoutes(paired, topA.length ? topA : [])];
  for (const r of routes) {
    if (r.kind === "in_route") r.value = routeValue(r.origin!, topCities, uncovered);
    if (r.kind === "out_route") r.value = routeValue(r.destination!, topCities, uncovered);
  }
  return routes;
}

export interface InvocationResult {
  day: string;
  requests: number;
  pulled: number;
  fares: number;
  errors: string[];
  /** Round-trip seeds (one_way=false) pulled in this invocation and the rows they returned. */
  rtSeeds: { pulled: number; rows: number };
  /** Fares pulled in this invocation (for price history). */
  pulledFares?: Fare[];
  /** API calls by route kind (pages included) */
  callsByKind: Record<string, number>;
  cursor: number;
  queueLength: number;
  done: boolean;
}

/** One cron invocation: plan (first run of the day), then pull the next <=40 queued routes. */
export async function runPullInvocation(
  d: DB,
  geo: Geo,
  now: number,
  makeClient: (maxRequests: number) => TpClient,
  opts: { queueLimit?: number } = {},
): Promise<InvocationResult> {
  const day = utcDay(now);
  const ledger = await db.getLedger(d, day);
  let state = await db.getCursor(d, day);
  let routes = await db.loadRoutes(d);
  if (!state) {
    routes = mergeRoutes(routes, await desiredRoutes(d, geo, now));
    await db.saveRoutes(d, routes);
    state = { queue: planDay(routes, now, ledger, opts.queueLimit), cursor: 0 };
    await db.setCursor(d, day, state.queue, 0);
  }
  const batch = nextBatch(state.queue, state.cursor, ledger);
  const res: InvocationResult = { day, requests: 0, pulled: 0, fares: 0, errors: [], rtSeeds: { pulled: 0, rows: 0 }, callsByKind: {}, cursor: state.cursor, queueLength: state.queue.length, done: batch.done };
  if (!batch.keys.length) return res;

  // Hard cap in the HTTP client itself (retries included): never more than this batch, never past today's budget.
  const cap = Math.min(BUDGET.perInvocation, scheduledRemaining(ledger));
  const client = makeClient(cap + 1); // tp.ts never sends request number maxRequests
  const byKey = new Map(routes.map((r) => [r.key, r]));
  const updated: RouteState[] = [];
  const fares: Fare[] = [];
  const sweepPrev = await loadCells(d, "sweep");
  const sweep: Cell[] = [];
  const pulledAt = new Date(now).toISOString();
  let processed = 0;
  try {
    for (const key of batch.keys) {
      const r = byKey.get(key);
      processed++;
      if (!r) continue;
      const before = client.count;
      try {
        const p = await pullRoute(client, r, { pulledAt, cityCode: geo.cityCode });
        fares.push(...p.fares);
        const cell = sweepCell(r, p.fares, now, sweepPrev.get(`sweep:${r.origin}:-:${r.month}:${r.oneWay === false ? "rt" : "ow"}`));
        if (cell) sweep.push(cell);
        if (r.kind === "out_seed" && r.oneWay === false) {
          res.rtSeeds.pulled++;
          res.rtSeeds.rows += p.fares.filter((f) => f.returnDate !== null).length;
        }
        const minPrice = p.fares.length ? Math.min(...p.fares.map((f) => f.priceUsd)) : null;
        updated.push(applyResult(r, { rows: p.fares.length, minPrice }, now));
        res.pulled++;
      } catch (e) {
        if (e instanceof RequestCapError) {
          processed--; // not attempted; stays in the queue for the next invocation
          throw e;
        }
        res.errors.push(`${key}: ${(e as Error).message}`); // route keeps its old state and is retried on a later day
      } finally {
        res.callsByKind[r.kind] = (res.callsByKind[r.kind] ?? 0) + (client.count - before);
      }
    }
  } catch (e) {
    if (!(e instanceof RequestCapError)) throw e;
    res.errors.push(`cap: ${(e as Error).message}`);
  } finally {
    res.requests = client.count;
    await db.upsertFares(d, fares);
    await db.saveRoutes(d, updated);
    await saveCells(d, sweep);
    await db.addToLedger(d, day, client.count, 0, pulledAt);
    await db.setCursor(d, day, state.queue, state.cursor + processed);
  }
  res.fares = fares.length;
  res.pulledFares = fares;
  res.cursor = state.cursor + processed;
  res.done = res.cursor >= state.queue.length || scheduledRemaining({ scheduled: ledger.scheduled + client.count, reserve: 0 }) <= 0;
  return res;
}

export interface NightlyResult {
  fares: number;
  pairs: number;
  combos: { real: number; estimate: number; none: number };
  countries: number;
  ms: number;
}

/** Nightly: pairs from current fares, join, keep real + estimate combos, rebuild the globe layer. */
export async function runNightly(d: DB, geo: Geo, now: number, opts: { writePairs?: boolean } = {}): Promise<NightlyResult> {
  const t0 = Date.now();
  const fares = await db.loadFares(d, utcDay(now), new Date(now - FARE_WINDOW_DAYS * DAY_MS).toISOString());
  const pairs = generatePairs(candidateCities(fares, geo), geo);
  const combos = joinAll(pairs, fares, monthsFrom(now, MONTHS_AHEAD), now);
  const kept = combos.filter((c) => c.kind !== "none"); // "none" is derived in the UI; storing it would blow D1's daily write quota
  const nowIso = new Date(now).toISOString();
  if (opts.writePairs) await db.replacePairs(d, pairs);
  await db.replaceCombos(d, kept, nowIso);
  const globe = cheapestPerCountry(fares, geo, now);
  await db.replaceCountryBest(d, globe, nowIso);
  return {
    fares: fares.length,
    pairs: pairs.length,
    combos: { real: kept.filter((c) => c.kind === "real").length, estimate: kept.filter((c) => c.kind === "estimate").length, none: combos.length - kept.length },
    countries: new Set(globe.map((g) => g.country)).size,
    ms: Date.now() - t0,
  };
}

export function workerClient(token: string) {
  return (maxRequests: number) => createClient({ token, maxRequests, maxRetries: 2, log: () => {} });
}
