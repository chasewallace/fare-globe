// Nightly search, phase 2: the fill (docs/search-plan.md).
//
// Phase 1 (planner.ts, pipeline.ts) sweeps: prices_for_dates with no destination for {WAS, BWI} x 12 months
// x {RT, OW}, plus the inbound seeds and catch-alls, plus per-route legs for combos. Each sweep call returns
// every destination that has a cached fare. The fill then spends the rest of the night's budget on
// per-destination calls, only for countries the sweep left without a fare of a trip type or whose fare is
// weak (coverage.ts). A fill cell is one origin (WAS|BWI) x destination city x trip type, asked for every
// cached date at once. Cells and countries remember when they were last checked (search_cells,
// country_search), so the rotation is least-recently-checked first across nights.
//
// Order: tier 0 = country with no fare at all, tier 1 = weak fare, tier 2 = missing one trip type; within a
// tier, the country checked longest ago first. Round-robin: every target gets its best unchecked cell before
// any target gets a second one. A country's cells go WAS city by city first (hubs and cities already seen in fare
// data first, then the static ranking), then BWI city by city: in the first real fill BWI cells returned fares 2
// times in 302 and WAS cells 27 times in 387 (docs/coverage.md), so BWI waits until every WAS city is asked.
//
// Return legs (docs/coverage.md): a second, smaller fill asks X->WAS one-way (every cached date, WAS route
// queries include BWI arrivals) for countries that have an outbound fare but no fare home into WAS/BWI, so a
// complete trip can be priced. Capped at SEARCH.returnMax calls a night and run before the outbound fill.
import { RequestCapError } from "../scripts/lib/tp";
import { BUDGET, HOME_SEEDS, HUBS, MARKET, ROUTE_HOME, SEARCH } from "./config";
import { commercialCities, commercialCountries, countryStatus, outboundByCountry, type CountryStatus, type Trip, TRIPS } from "./coverage";
import * as db from "./db";
import type { DB } from "./db";
import { pullRoute, type TpClient } from "./fetchers";
import { inboundByCountry } from "./gaps";
import type { Geo } from "./geo";
import { loadHistory, recordHistory } from "./history";
import { DAY_MS } from "./planner";
import { rejectReason } from "./rejects";
import type { Fare, RouteState } from "./types";

export interface Cell {
  key: string;
  /** sweep = phase 1 seed; fill = HOME -> city; return = city -> WAS (the leg home); dates = date calendars (src/datespull.ts) */
  kind: "sweep" | "fill" | "return" | "dates";
  origin: string;
  dest: string;
  country: string;
  month: string;
  trip: Trip;
  lastChecked: number | null;
  rows: number;
  bestPrice: number | null;
  bestDepart: string | null;
  bestReturn: string | null;
  checks: number;
  emptyStreak: number;
}

export const cellKey = (kind: Cell["kind"], origin: string, dest: string, month: string, trip: Trip) =>
  `${kind}:${origin}:${dest || "-"}:${month || "-"}:${trip}`;

export async function loadCells(d: DB, kind: Cell["kind"]): Promise<Map<string, Cell>> {
  const { results } = await d.prepare("SELECT * FROM search_cells WHERE kind = ?").bind(kind).all<any>();
  return new Map(
    results.map((r) => [
      r.cell_key,
      {
        key: r.cell_key, kind: r.kind, origin: r.origin, dest: r.dest_city, country: r.country, month: r.month, trip: r.trip,
        lastChecked: r.last_checked ? Date.parse(r.last_checked) : null, rows: r.rows, bestPrice: r.best_price ?? null,
        bestDepart: r.best_depart ?? null, bestReturn: r.best_return ?? null, checks: r.checks, emptyStreak: r.empty_streak,
      } satisfies Cell,
    ]),
  );
}

export async function saveCells(d: DB, cells: Cell[]): Promise<void> {
  const sql = `INSERT INTO search_cells (cell_key, kind, origin, dest_city, country, month, trip, last_checked, rows, best_price, best_depart, best_return, checks, empty_streak)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (cell_key) DO UPDATE SET last_checked = excluded.last_checked, rows = excluded.rows, best_price = excluded.best_price,
      best_depart = excluded.best_depart, best_return = excluded.best_return, checks = excluded.checks, empty_streak = excluded.empty_streak,
      country = excluded.country`;
  const stmts = cells.map((c) =>
    d.prepare(sql).bind(
      c.key, c.kind, c.origin, c.dest, c.country, c.month, c.trip, c.lastChecked === null ? null : new Date(c.lastChecked).toISOString(),
      c.rows, c.bestPrice, c.bestDepart, c.bestReturn, c.checks, c.emptyStreak,
    ),
  );
  for (let i = 0; i < stmts.length; i += 100) await d.batch(stmts.slice(i, i + 100));
}

/** Cell state after a call that returned `fares`. */
export function checked(c: Cell, fares: Fare[], now: number): Cell {
  let best: Fare | undefined;
  for (const f of fares) if (!best || f.priceUsd < best.priceUsd) best = f;
  return {
    ...c, lastChecked: now, rows: fares.length, checks: c.checks + 1, emptyStreak: fares.length ? 0 : c.emptyStreak + 1,
    bestPrice: best?.priceUsd ?? null, bestDepart: best?.departDate ?? null, bestReturn: best?.returnDate ?? null,
  };
}

export async function loadCountryChecks(d: DB): Promise<Map<string, number | null>> {
  const { results } = await d.prepare("SELECT country, last_checked FROM country_search").all<any>();
  return new Map(results.map((r) => [r.country, r.last_checked ? Date.parse(r.last_checked) : null]));
}

export async function markCountriesChecked(d: DB, calls: Map<string, number>, nowIso: string): Promise<void> {
  const sql = `INSERT INTO country_search (country, last_checked, checks, updated_at) VALUES (?,?,?,?)
    ON CONFLICT (country) DO UPDATE SET last_checked = excluded.last_checked, checks = checks + excluded.checks, updated_at = excluded.updated_at`;
  const stmts = [...calls].map(([cc, n]) => d.prepare(sql).bind(cc, nowIso, n, nowIso));
  for (let i = 0; i < stmts.length; i += 100) await d.batch(stmts.slice(i, i + 100));
}

/** After the export: the best RT/OW price and weak flags per country (for reporting and the next plan). */
export async function saveCountryStatus(d: DB, status: Map<string, CountryStatus>, nowIso: string): Promise<void> {
  const sql = `INSERT INTO country_search (country, best_rt, best_ow, weak_rt, weak_ow, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT (country) DO UPDATE SET best_rt = excluded.best_rt, best_ow = excluded.best_ow, weak_rt = excluded.weak_rt,
      weak_ow = excluded.weak_ow, updated_at = excluded.updated_at`;
  const stmts = [...status].map(([cc, s]) =>
    d.prepare(sql).bind(cc, s.rt?.fare.priceUsd ?? null, s.ow?.fare.priceUsd ?? null, s.rt?.weak ? 1 : 0, s.ow?.weak ? 1 : 0, nowIso),
  );
  for (let i = 0; i < stmts.length; i += 100) await d.batch(stmts.slice(i, i + 100));
}

// ---- planning (pure) ------------------------------------------------------------------------------

export interface FillTarget {
  cc: string;
  trip: Trip;
  tier: 0 | 1 | 2; // 0 no fare at all, 1 weak, 2 missing this trip type
  lastChecked: number | null;
}

export function fillTargets(status: Map<string, CountryStatus>, countries: Iterable<string>, lastChecked: Map<string, number | null>): FillTarget[] {
  const out: FillTarget[] = [];
  for (const cc of countries) {
    const s = status.get(cc) ?? {};
    const none = !s.rt && !s.ow;
    for (const trip of TRIPS) {
      const b = s[trip];
      const tier = none ? 0 : b?.weak ? 1 : !b ? 2 : null;
      if (tier !== null) out.push({ cc, trip, tier, lastChecked: lastChecked.get(cc) ?? null });
    }
  }
  return out.sort(
    (a, b) => a.tier - b.tier || (a.lastChecked ?? -1) - (b.lastChecked ?? -1) || a.cc.localeCompare(b.cc) || (a.trip === "rt" ? -1 : 1),
  );
}

/** Cities searched for a country: hubs first, then cities seen in fare data (most rows first), then the static ranking. */
export function rankCities(cc: string, seen: Map<string, number>, geo: Geo): string[] {
  const hubs = new Set(HUBS);
  const fromData = [...seen.keys()].filter((c) => geo.city(c)?.country === cc);
  const all = [...new Set([...fromData, ...commercialCities(cc)])];
  const staticIdx = new Map(commercialCities(cc).map((c, i) => [c, i]));
  return all.sort(
    (a, b) =>
      Number(hubs.has(b)) - Number(hubs.has(a)) ||
      (seen.get(b) ?? 0) - (seen.get(a) ?? 0) ||
      (staticIdx.get(a) ?? 99) - (staticIdx.get(b) ?? 99) ||
      a.localeCompare(b),
  );
}

export function isEligible(c: Cell | undefined, now: number): boolean {
  if (!c || c.lastChecked === null) return true;
  const days = c.rows > 0 ? SEARCH.recheckDays : SEARCH.recheckEmptyDays;
  return now - c.lastChecked >= days * DAY_MS;
}

/** The night's fill cells, at most `budget`, round-robin over the targets. */
export function planFill(targets: FillTarget[], citiesFor: (cc: string) => string[], cells: Map<string, Cell>, now: number, budget: number): Cell[] {
  const queues = targets.map((t) => {
    const list: Cell[] = [];
    // every WAS city before any BWI city (BWI's yield is a tenth of WAS's, docs/coverage.md)
    for (const origin of HOME_SEEDS) {
      for (const city of citiesFor(t.cc)) {
        const key = cellKey("fill", origin, city, "", t.trip);
        const prev = cells.get(key);
        if (!isEligible(prev, now)) continue;
        list.push(prev ?? { key, kind: "fill", origin, dest: city, country: t.cc, month: "", trip: t.trip, lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0 });
      }
    }
    return oldestFirst(list);
  });
  return roundRobin(queues, budget);
}

/** Never-checked first, then least recently checked; stable on the given order. */
const oldestFirst = (list: Cell[]) =>
  list.map((c, i) => ({ c, i })).sort((a, b) => (a.c.lastChecked ?? -1) - (b.c.lastChecked ?? -1) || a.i - b.i).map((x) => x.c);

/** One cell per queue per round until the budget is spent or every queue is empty. */
function roundRobin(queues: Cell[][], budget: number): Cell[] {
  const out: Cell[] = [];
  for (let round = 0; out.length < budget; round++) {
    let any = false;
    for (const q of queues) {
      if (round < q.length) {
        any = true;
        out.push({ ...q[round] });
        if (out.length >= budget) break;
      }
    }
    if (!any) break;
  }
  return out;
}

// ---- return legs (pure) ---------------------------------------------------------------------------

export interface ReturnTarget {
  cc: string;
  /** last time any return cell of this country was asked (null = never) */
  lastChecked: number | null;
}

/**
 * Countries that have an outbound fare (either trip type) but no fare home (city -> WAS/BWI): without a way
 * home a complete trip shows no price. Never-asked countries first, then the one asked longest ago.
 */
export function returnTargets(status: Map<string, CountryStatus>, inbound: Set<string>, countries: Iterable<string>, cells: Map<string, Cell>): ReturnTarget[] {
  const last = new Map<string, number>();
  for (const c of cells.values()) {
    if (c.kind !== "return" || c.lastChecked === null) continue;
    last.set(c.country, Math.max(last.get(c.country) ?? 0, c.lastChecked));
  }
  const out: ReturnTarget[] = [];
  for (const cc of countries) {
    const s = status.get(cc);
    if (!s || !(s.rt || s.ow) || inbound.has(cc)) continue;
    out.push({ cc, lastChecked: last.get(cc) ?? null });
  }
  return out.sort((a, b) => (a.lastChecked ?? -1) - (b.lastChecked ?? -1) || a.cc.localeCompare(b.cc));
}

/** Cities to fly home from: the cities the country's outbound fares fly into (cheapest trip first), then the fill ranking. */
export function returnCities(cc: string, status: CountryStatus | undefined, ranked: string[]): string[] {
  const first = [status?.rt?.fare.destCity, status?.ow?.fare.destCity].filter((c): c is string => !!c);
  return [...new Set([...first, ...ranked])];
}

/** The night's return cells (city -> WAS, one-way, every cached date), at most `budget`, round-robin over countries. */
export function planReturns(targets: ReturnTarget[], citiesFor: (cc: string) => string[], cells: Map<string, Cell>, now: number, budget: number): Cell[] {
  const queues = targets.map((t) => {
    const list: Cell[] = [];
    for (const city of citiesFor(t.cc)) {
      const key = cellKey("return", city, ROUTE_HOME, "", "ow");
      const prev = cells.get(key);
      if (!isEligible(prev, now)) continue;
      list.push(prev ?? { key, kind: "return", origin: city, dest: ROUTE_HOME, country: t.cc, month: "", trip: "ow", lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0 });
    }
    return oldestFirst(list);
  });
  return roundRobin(queues, budget);
}

export const cellRoute = (c: Cell): RouteState => ({
  key: c.key, kind: "fill", origin: c.origin, destination: c.dest, oneWay: c.trip === "ow", market: MARKET,
  value: 1, lastPulled: c.lastChecked, emptyStreak: c.emptyStreak, nextDue: null, volatility: 1, lastMinPrice: c.bestPrice, pulls: c.checks,
});

// ---- running -------------------------------------------------------------------------------------

export interface FillResult {
  requests: number;
  planned: number;
  cells: number;
  withRows: number;
  fares: number;
  countries: number;
  errors: string[];
  pulledFares: Fare[];
}

/** Pull the planned cells in <= perInvocation batches; persist fares, history, ledger and cell state per batch. */
export async function runFill(
  d: DB,
  geo: Geo,
  now: number,
  plan: Cell[],
  budget: number,
  makeClient: (maxRequests: number) => TpClient,
  log: (line: string) => void = () => {},
  opts: { label?: string; markCountries?: boolean } = {},
): Promise<FillResult> {
  const label = opts.label ?? "fill";
  const markCountries = opts.markCountries ?? true; // return cells keep their own rotation (search_cells), not country_search
  const res: FillResult = { requests: 0, planned: plan.length, cells: 0, withRows: 0, fares: 0, countries: 0, errors: [], pulledFares: [] };
  const day = new Date(now).toISOString().slice(0, 10);
  const nowIso = new Date(now).toISOString();
  const countries = new Set<string>();
  let i = 0;
  while (i < plan.length && res.requests < budget) {
    const cap = Math.min(BUDGET.perInvocation, budget - res.requests);
    const client = makeClient(cap + 1); // tp.ts never sends request number maxRequests
    const batchFares: Fare[] = [];
    const updated: Cell[] = [];
    const perCountry = new Map<string, number>();
    try {
      while (i < plan.length && client.count < cap) {
        const c = plan[i];
        const before = client.count;
        try {
          const p = await pullRoute(client, cellRoute(c), { pulledAt: nowIso, cityCode: geo.cityCode });
          batchFares.push(...p.fares);
          updated.push(checked(c, p.fares, now));
          res.cells++;
          if (p.fares.length) res.withRows++;
        } catch (e) {
          if (e instanceof RequestCapError) throw e;
          res.errors.push(`${c.key}: ${(e as Error).message}`);
        }
        if (client.count > before) perCountry.set(c.country, (perCountry.get(c.country) ?? 0) + (client.count - before));
        i++;
      }
    } catch (e) {
      if (!(e instanceof RequestCapError)) throw e; // batch cap hit mid-cell (paging): the cell is retried next batch
    } finally {
      res.requests += client.count;
      await db.upsertFares(d, batchFares);
      if (batchFares.length) await recordHistory(d, day, batchFares);
      await saveCells(d, updated);
      if (markCountries) await markCountriesChecked(d, perCountry, nowIso);
      await db.addToLedger(d, day, client.count, 0, nowIso);
    }
    for (const cc of perCountry.keys()) countries.add(cc);
    res.fares += batchFares.length;
    res.pulledFares.push(...batchFares);
    log(`${label} batch: ${client.count} calls, ${updated.length} cells, ${batchFares.length} fares, ${i}/${plan.length} planned`);
    if (client.count === 0) break;
  }
  res.countries = countries.size;
  return res;
}

/** Sweep cells (phase 1 seeds) are recorded too, so the plan doc can show when each was last asked. */
export function sweepCell(r: RouteState, fares: Fare[], now: number, prev?: Cell): Cell | null {
  if (r.kind !== "out_seed" || !r.origin || !r.month) return null;
  const trip: Trip = r.oneWay === false ? "rt" : "ow";
  const key = cellKey("sweep", r.origin, "", r.month, trip);
  const base: Cell = prev ?? { key, kind: "sweep", origin: r.origin, dest: "", country: "", month: r.month, trip, lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0 };
  return checked(base, fares, now);
}

// ---- phase 2 as a whole ---------------------------------------------------------------------------

export interface FillPhaseResult {
  /** outbound fill (HOME -> city) */
  fill: FillResult;
  targets: number;
  /** return-leg fill (city -> WAS) */
  returns: FillResult;
  returnTargets: number;
}

/** What both the nightly fill and the edge planner need: country status from the fares in the DB and city ranking. */
async function fillContext(d: DB, geo: Geo, now: number, retentionDays: number) {
  const today = new Date(now).toISOString().slice(0, 10);
  const all = await db.loadFares(d, today, new Date(now - retentionDays * DAY_MS).toISOString());
  const valid = all.filter((f) => !rejectReason(f, geo, now));
  const status = countryStatus(outboundByCountry(valid, geo, today), geo, await loadHistory(d));
  const onGlobe = new Set(Object.keys(geo.countryNames()));
  const countries = [...commercialCountries()].filter((cc) => onGlobe.has(cc));
  const seen = new Map<string, number>();
  for (const f of valid) for (const c of [f.originCity, f.destCity]) seen.set(c, (seen.get(c) ?? 0) + 1);
  const ranked = (cc: string) => rankCities(cc, seen, geo);
  const inbound = new Set(inboundByCountry(valid, geo, today).keys());
  // a combo leg (in_route, city -> WAS) is the same call: skip cities phase 1 asked within the empty-recheck window
  const askedHome = new Set(
    (await db.loadRoutes(d))
      .filter((r) => r.kind === "in_route" && r.origin && r.lastPulled !== null && now - r.lastPulled < SEARCH.recheckEmptyDays * DAY_MS)
      .map((r) => r.origin!),
  );
  const homeCities = (cc: string) => returnCities(cc, status.get(cc), ranked(cc)).filter((c) => !askedHome.has(c));
  return { status, countries, ranked, inbound, homeCities };
}

/**
 * Phase 2 of the night with `budget` calls: plan from the fares in the DB (rejects applied), run the return-leg
 * fill first (at most SEARCH.returnMax), then the outbound fill with everything that is left.
 */
export async function runFillPhase(
  d: DB,
  geo: Geo,
  now: number,
  budget: number,
  makeClient: (maxRequests: number) => TpClient,
  log: (line: string) => void = () => {},
  retentionDays = 120,
): Promise<FillPhaseResult> {
  const { status, countries, ranked, inbound, homeCities } = await fillContext(d, geo, now, retentionDays);

  // Return legs first: small, and the complete-trip prices depend on them.
  const retCells = await loadCells(d, "return");
  const rTargets = returnTargets(status, inbound, countries, retCells);
  const rPlan = planReturns(rTargets, homeCities, retCells, now, Math.min(SEARCH.returnMax, budget));
  log(`return legs: ${rTargets.length} countries with an outbound fare and no fare home, ${rPlan.length} cells planned`);
  const returns = await runFill(d, geo, now, rPlan, Math.min(SEARCH.returnMax, budget), makeClient, log, { label: "return", markCountries: false });

  const left = budget - returns.requests;
  const targets = fillTargets(status, countries, await loadCountryChecks(d));
  const plan = left > 0 ? planFill(targets, ranked, await loadCells(d, "fill"), now, left) : [];
  log(`fill: ${targets.length} targets (${new Set(targets.map((x) => x.cc)).size} countries), ${plan.length} cells planned, budget ${left}`);
  const fill = await runFill(d, geo, now, plan, Math.max(0, left), makeClient, log);
  return { fill, targets: targets.length, returns, returnTargets: rTargets.length };
}

/**
 * Phase 2 as a plan only (edge pulls, src/edge/plan.ts): the same return cells and fill cells the night would
 * pull, one call each, without pulling. Return cells first (at most SEARCH.returnMax), then the fill with the rest.
 */
export async function planFillPhase(d: DB, geo: Geo, now: number, budget: number, retentionDays = 120): Promise<{ returns: Cell[]; fill: Cell[] }> {
  if (budget <= 0) return { returns: [], fill: [] };
  const { status, countries, ranked, inbound, homeCities } = await fillContext(d, geo, now, retentionDays);
  const retCells = await loadCells(d, "return");
  const returns = planReturns(returnTargets(status, inbound, countries, retCells), homeCities, retCells, now, Math.min(SEARCH.returnMax, budget));
  const left = budget - returns.length;
  const fill = left > 0 ? planFill(fillTargets(status, countries, await loadCountryChecks(d)), ranked, await loadCells(d, "fill"), now, left) : [];
  return { returns, fill };
}
