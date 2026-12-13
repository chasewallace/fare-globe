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
// any target gets a second one. A country's cells go city by city (hubs and cities already seen in fare data
// first, then the static ranking), WAS before BWI.
import { RequestCapError } from "../scripts/lib/tp";
import { BUDGET, HOME_SEEDS, HUBS, MARKET, SEARCH } from "./config";
import { commercialCities, type CountryStatus, type Trip, TRIPS } from "./coverage";
import * as db from "./db";
import type { DB } from "./db";
import { pullRoute, type TpClient } from "./fetchers";
import type { Geo } from "./geo";
import { recordHistory } from "./history";
import { DAY_MS } from "./planner";
import type { Fare, RouteState } from "./types";

export interface Cell {
  key: string;
  kind: "sweep" | "fill";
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

async function markCountriesChecked(d: DB, calls: Map<string, number>, nowIso: string): Promise<void> {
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
    for (const city of citiesFor(t.cc)) {
      for (const origin of HOME_SEEDS) {
        const key = cellKey("fill", origin, city, "", t.trip);
        const prev = cells.get(key);
        if (!isEligible(prev, now)) continue;
        list.push(prev ?? { key, kind: "fill", origin, dest: city, country: t.cc, month: "", trip: t.trip, lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0 });
      }
    }
    // never-checked first, then least recently checked; stable on the city/origin order above
    return list.map((c, i) => ({ c, i })).sort((a, b) => (a.c.lastChecked ?? -1) - (b.c.lastChecked ?? -1) || a.i - b.i).map((x) => x.c);
  });
  const out: Cell[] = [];
  for (let round = 0; out.length < budget; round++) {
    let any = false;
    for (const q of queues) {
      if (round < q.length) {
        any = true;
        out.push({ ...q[round], country: q[round].country });
        if (out.length >= budget) break;
      }
    }
    if (!any) break;
  }
  return out;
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
): Promise<FillResult> {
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
      await markCountriesChecked(d, perCountry, nowIso);
      await db.addToLedger(d, day, client.count, 0, nowIso);
    }
    for (const cc of perCountry.keys()) countries.add(cc);
    res.fares += batchFares.length;
    res.pulledFares.push(...batchFares);
    log(`fill batch: ${client.count} calls, ${updated.length} cells, ${batchFares.length} fares, ${i}/${plan.length} planned`);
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
