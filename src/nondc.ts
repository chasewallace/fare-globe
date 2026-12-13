// Non-DC origins (docs/nondc-prices.md): real cached fares that start outside DC, e.g. HNL -> Tokyo.
//
// They are pieces of whole trips that start and end in DC (the trip builder chains real one-way fares,
// DC -> HNL -> TYO -> DC). Nothing here makes a price: every stored row is a fare Travelpayouts returned.
// The existing exports ignore any fare without DC at one end, so these never show on their own.
//
// A cell is one call:
//   catchall  /v2/prices/latest, origin X, whole year, one-way: one row per destination X flies to
//   sweep     /aviasales/v3/prices_for_dates, origin X, one month, no destination, unique=false: every
//             cached date to every destination
//   route     /aviasales/v3/prices_for_dates, origin X, destination Y, no departure_at: every cached date
// Cells live in search_cells (kind='nondc'), so the rotation carries across nights in the committed SQLite.
// Every call goes through the shared HTTP client (request cap) and call_ledger (daily budget).
import { RequestCapError, type Params } from "../scripts/lib/tp";
import { BUDGET, ENDPOINTS, MARKET, MONTHS_AHEAD, NEAR_MONTHS, NONDC, SEARCH } from "./config";
import * as db from "./db";
import type { DB } from "./db";
import type { TpClient } from "./fetchers";
import type { Geo } from "./geo";
import { recordHistory } from "./history";
import { fromLatest, fromPricesForDates } from "./normalize";
import { DAY_MS, monthsFrom } from "./planner";
import type { Fare } from "./types";

export const NONDC_KIND = "nondc";
const LIMIT = 1000;

export type NonDcMode = "catchall" | "sweep" | "route";

/** One non-DC pull: a catch-all or month sweep of an origin, or one route. */
export interface NonDcCell {
  key: string;
  mode: NonDcMode;
  origin: string;
  dest: string; // '' for catchall / sweep
  month: string; // YYYY-MM for sweep, '' otherwise
  lastChecked: number | null;
  rows: number;
  bestPrice: number | null;
  bestDepart: string | null;
  checks: number;
  emptyStreak: number;
}

/** What the trip builder (or the config) wants pulled: an origin sweep (`to` omitted) or one route. */
export interface NonDcNeed {
  from: string;
  to?: string;
}

export interface NonDcConfig {
  origins: readonly { city: string; mode: "sweep" | "catchall" }[];
  routes: readonly { from: string; to: readonly string[] }[];
  dueSlackHours: number;
}

/** search_cells key, same shape as the fill's: '<kind>:<origin>:<dest|->:<month|->:ow', with the mode in front of the origin. */
export const nonDcKey = (mode: NonDcMode, origin: string, dest = "", month = "") =>
  `${NONDC_KIND}:${mode}-${origin}:${dest || "-"}:${month || "-"}:ow`;

const blankCell = (mode: NonDcMode, origin: string, dest = "", month = ""): NonDcCell => ({
  key: nonDcKey(mode, origin, dest, month), mode, origin, dest, month, lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, checks: 0, emptyStreak: 0,
});

/** Days until a checked cell is due again. Catch-alls daily; sweeps daily for near months, twice a week after; routes 3 / 10 days. */
export function intervalDays(c: NonDcCell, now: number): number {
  if (c.mode === "catchall") return 1;
  if (c.mode === "sweep") {
    const idx = monthsFrom(now, MONTHS_AHEAD).indexOf(c.month);
    return idx >= 0 && idx < NEAR_MONTHS ? 1 : 3.5;
  }
  return c.rows > 0 ? SEARCH.recheckDays : SEARCH.recheckEmptyDays;
}

export function isDueNonDc(c: NonDcCell, now: number, slackHours: number = NONDC.dueSlackHours): boolean {
  if (c.lastChecked === null) return true;
  return now - c.lastChecked >= intervalDays(c, now) * DAY_MS - slackHours * 3_600_000;
}

/** Every cell the config and the extra needs ask for (deduplicated), before any due check. */
export function desiredNonDcCells(cfg: NonDcConfig, now: number, needs: NonDcNeed[] = []): NonDcCell[] {
  const months = monthsFrom(now, MONTHS_AHEAD);
  const out = new Map<string, NonDcCell>();
  const add = (c: NonDcCell) => { if (!out.has(c.key)) out.set(c.key, c); };
  const sweepOrigins = new Set(cfg.origins.filter((o) => o.mode === "sweep").map((o) => o.city));
  for (const n of needs) if (!n.to) sweepOrigins.add(n.from);
  for (const o of cfg.origins) add(blankCell("catchall", o.city));
  for (const city of sweepOrigins) {
    add(blankCell("catchall", city));
    for (const m of months) add(blankCell("sweep", city, "", m));
  }
  for (const r of cfg.routes) for (const to of r.to) add(blankCell("route", r.from, to));
  for (const n of needs) if (n.to) add(blankCell("route", n.from, n.to));
  return [...out.values()];
}

/**
 * Tonight's non-DC cells, at most `budget`. Order: catch-alls (one call covers every destination of an
 * origin), near-month sweeps, routes (never asked first, then least recently asked), far-month sweeps.
 */
export function planNonDc(cfg: NonDcConfig, stored: Map<string, NonDcCell>, now: number, budget: number, needs: NonDcNeed[] = []): NonDcCell[] {
  if (budget <= 0) return [];
  const near = new Set(monthsFrom(now, NEAR_MONTHS));
  const rank = (c: NonDcCell) => (c.mode === "catchall" ? 0 : c.mode === "sweep" && near.has(c.month) ? 1 : c.mode === "route" ? 2 : 3);
  const due = desiredNonDcCells(cfg, now, needs)
    .map((c) => stored.get(c.key) ?? c)
    .filter((c) => isDueNonDc(c, now, cfg.dueSlackHours));
  return due
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || (a.c.lastChecked ?? -1) - (b.c.lastChecked ?? -1) || a.i - b.i)
    .slice(0, budget)
    .map((x) => x.c);
}

/** The exact request for a cell. Pure, so tests can check parameters without a network. */
export function nonDcRequest(c: NonDcCell): { path: string; params: Params; parse: "pfd" | "latest" } {
  const market = MARKET; // tp.ts writes market and currency=usd on every URL
  switch (c.mode) {
    case "catchall":
      return { path: ENDPOINTS.catchAll, parse: "latest", params: { origin: c.origin, period_type: "year", one_way: true, limit: LIMIT, page: 1, show_to_affiliates: false, sorting: "price", market } };
    case "sweep":
      return { path: ENDPOINTS.route, parse: "pfd", params: { origin: c.origin, departure_at: c.month, one_way: true, unique: false, limit: LIMIT, page: 1, sorting: "price", market } };
    case "route":
      return { path: ENDPOINTS.route, parse: "pfd", params: { origin: c.origin, destination: c.dest, one_way: true, unique: false, limit: LIMIT, page: 1, sorting: "price", market } };
  }
}

/** One cell, paged like the fill (a page capped at LIMIT rows asks for the next, up to SEARCH.maxPages). */
export async function pullNonDc(client: TpClient, c: NonDcCell, geo: Geo, pulledAt: string): Promise<Fare[]> {
  const req = nonDcRequest(c);
  const rows: any[] = [];
  let page = 0;
  let last = 0;
  do {
    page++;
    const body = await client.get(req.path, { ...req.params, page });
    const data: any[] = Array.isArray(body?.data) ? body.data : [];
    rows.push(...data);
    last = data.length;
  } while (last >= LIMIT && page < SEARCH.maxPages);
  const ctx = { market: MARKET, pulledAt, source: "nondc" as const, cityCode: geo.cityCode };
  const fares = req.parse === "pfd" ? fromPricesForDates(rows, ctx) : fromLatest(rows, ctx);
  // One-ways only (NONDC docs in config.ts); a round-trip row would never be asked for, but keep the rule explicit.
  return fares.filter((f) => f.returnDate === null);
}

export function checkedNonDc(c: NonDcCell, fares: Fare[], now: number): NonDcCell {
  let best: Fare | undefined;
  for (const f of fares) if (!best || f.priceUsd < best.priceUsd) best = f;
  return { ...c, lastChecked: now, rows: fares.length, checks: c.checks + 1, emptyStreak: fares.length ? 0 : c.emptyStreak + 1, bestPrice: best?.priceUsd ?? null, bestDepart: best?.departDate ?? null };
}

// ---- storage (search_cells, kind='nondc') ---------------------------------------------------------

export async function loadNonDcCells(d: DB): Promise<Map<string, NonDcCell>> {
  const { results } = await d.prepare("SELECT * FROM search_cells WHERE kind = ?").bind(NONDC_KIND).all<any>();
  const out = new Map<string, NonDcCell>();
  for (const r of results) {
    const mode = String(r.cell_key).split(":")[1]?.split("-")[0] as NonDcMode;
    out.set(r.cell_key, {
      key: r.cell_key, mode, origin: r.origin, dest: r.dest_city, month: r.month, lastChecked: r.last_checked ? Date.parse(r.last_checked) : null,
      rows: r.rows, bestPrice: r.best_price ?? null, bestDepart: r.best_depart ?? null, checks: r.checks, emptyStreak: r.empty_streak,
    });
  }
  return out;
}

export async function saveNonDcCells(d: DB, cells: NonDcCell[], geo: Geo): Promise<void> {
  const sql = `INSERT INTO search_cells (cell_key, kind, origin, dest_city, country, month, trip, last_checked, rows, best_price, best_depart, best_return, checks, empty_streak)
    VALUES (?,?,?,?,?,?,'ow',?,?,?,?,NULL,?,?)
    ON CONFLICT (cell_key) DO UPDATE SET last_checked = excluded.last_checked, rows = excluded.rows, best_price = excluded.best_price,
      best_depart = excluded.best_depart, checks = excluded.checks, empty_streak = excluded.empty_streak`;
  const stmts = cells.map((c) =>
    d.prepare(sql).bind(
      c.key, NONDC_KIND, c.origin, c.dest, c.dest ? geo.city(c.dest)?.country ?? "" : "", c.month,
      c.lastChecked === null ? null : new Date(c.lastChecked).toISOString(), c.rows, c.bestPrice, c.bestDepart, c.checks, c.emptyStreak,
    ),
  );
  for (let i = 0; i < stmts.length; i += 100) await d.batch(stmts.slice(i, i + 100));
}

// ---- running ---------------------------------------------------------------------------------------

export interface NonDcResult {
  requests: number;
  planned: number;
  cells: number;
  withRows: number;
  fares: number;
  /** origins that returned at least one fare tonight */
  originsWithFares: string[];
  errors: string[];
}

/**
 * Pull tonight's non-DC cells within `budget` calls. Batches of BUDGET.perInvocation, each with its own
 * capped client; fares, history, cells and the ledger are written after every batch.
 */
export async function runNonDc(
  d: DB,
  geo: Geo,
  now: number,
  budget: number,
  makeClient: (maxRequests: number) => TpClient,
  log: (line: string) => void = () => {},
  opts: { cfg?: NonDcConfig; needs?: NonDcNeed[] } = {},
): Promise<NonDcResult> {
  const plan = planNonDc(opts.cfg ?? NONDC, await loadNonDcCells(d), now, budget, opts.needs);
  const res: NonDcResult = { requests: 0, planned: plan.length, cells: 0, withRows: 0, fares: 0, originsWithFares: [], errors: [] };
  const day = new Date(now).toISOString().slice(0, 10);
  const nowIso = new Date(now).toISOString();
  const origins = new Set<string>();
  let i = 0;
  while (i < plan.length && res.requests < budget) {
    const cap = Math.min(BUDGET.perInvocation, budget - res.requests);
    const client = makeClient(cap + 1); // tp.ts never sends request number maxRequests
    const batch: Fare[] = [];
    const updated: NonDcCell[] = [];
    try {
      while (i < plan.length && client.count < cap) {
        const c = plan[i];
        try {
          const fares = await pullNonDc(client, c, geo, nowIso);
          batch.push(...fares);
          updated.push(checkedNonDc(c, fares, now));
          res.cells++;
          if (fares.length) {
            res.withRows++;
            origins.add(c.origin);
          }
        } catch (e) {
          if (e instanceof RequestCapError) throw e;
          res.errors.push(`${c.key}: ${(e as Error).message}`);
        }
        i++;
      }
    } catch (e) {
      if (!(e instanceof RequestCapError)) throw e; // cap hit mid-cell (paging): the cell stays due for the next batch / night
    } finally {
      res.requests += client.count;
      await db.upsertFares(d, batch);
      if (batch.length) await recordHistory(d, day, batch);
      await saveNonDcCells(d, updated, geo);
      await db.addToLedger(d, day, client.count, 0, nowIso);
    }
    res.fares += batch.length;
    log(`non-DC batch: ${client.count} calls, ${updated.length} cells, ${batch.length} fares, ${i}/${plan.length} planned`);
    if (client.count === 0) break;
  }
  res.originsWithFares = [...origins].sort();
  return res;
}
