// Edge pulls, the filing half (docs/edge-pulls.md). Runs in the Vercel build (Node), never in the Worker. Each
// raw_pulls row is one Travelpayouts answer the Worker stored as text; this turns it into fares exactly the way
// the nightly does (src/pipeline.ts phase 1, src/search.ts fill), so the export cannot tell the two paths apart.
import { assertNotRub } from "../../scripts/lib/tp";
import * as db from "../db";
import type { DB } from "../db";
import { LIMIT, requestFor, sourceOf } from "../fetchers";
import type { Geo } from "../geo";
import { recordHistory } from "../history";
import { MARKET } from "../config";
import { checkedNonDc, loadNonDcCells, nonDcRequest, saveNonDcCells, type NonDcCell } from "../nondc";
import { fromLatest, fromPricesForDates } from "../normalize";
import { applyResult } from "../planner";
import { checked, loadCells, markCountriesChecked, saveCells, sweepCell, type Cell } from "../search";
import type { Fare, RouteState } from "../types";
import { jobRoute, type EdgeJob } from "./jobs";

export interface RawPull {
  id: number;
  job_key: string;
  job_json: string;
  url: string;
  status: number;
  body: string;
  pulled_at: string;
  calls: number;
}

export interface IngestResult {
  pulls: number;
  ok: number;
  calls: number;
  fares: number;
  /** answers that came back with the full LIMIT rows (more pages exist; the next plan asks again) */
  truncated: number;
  errors: string[];
  maxId: number;
}

/** File every raw pull into fares, price history, route/cell state and the call ledger. */
export async function ingestRawPulls(d: DB, geo: Geo, raws: RawPull[]): Promise<IngestResult> {
  const res: IngestResult = { pulls: 0, ok: 0, calls: 0, fares: 0, truncated: 0, errors: [], maxId: 0 };
  if (!raws.length) return res;
  const routes = new Map((await db.loadRoutes(d)).map((r) => [r.key, r]));
  const cells = new Map<string, Cell>();
  for (const kind of ["sweep", "fill", "return", "dates"] as const) for (const [k, c] of await loadCells(d, kind)) cells.set(k, c);
  const touchedRoutes = new Map<string, RouteState>();
  const touchedCells = new Map<string, Cell>();
  let nonDcCells: Map<string, NonDcCell> | null = null; // loaded on the first non-DC answer
  const touchedNonDc = new Map<string, NonDcCell>();
  const faresByDay = new Map<string, Fare[]>();
  const callsByDay = new Map<string, number>();
  const countryCalls = new Map<string, Map<string, number>>(); // pulled_at -> country -> calls (fill cells only)

  for (const raw of [...raws].sort((a, b) => a.id - b.id)) {
    res.pulls++;
    res.maxId = Math.max(res.maxId, raw.id);
    res.calls += raw.calls;
    const day = raw.pulled_at.slice(0, 10);
    callsByDay.set(day, (callsByDay.get(day) ?? 0) + raw.calls);
    let job: EdgeJob;
    try {
      job = JSON.parse(raw.job_json);
    } catch {
      res.errors.push(`${raw.job_key}: bad job`);
      continue;
    }
    if (raw.status !== 200) {
      res.errors.push(`${raw.job_key}: HTTP ${raw.status}`); // state unchanged: the next plan asks again
      continue;
    }
    let rows: any[];
    try {
      const body = JSON.parse(raw.body);
      assertNotRub(body);
      rows = Array.isArray(body?.data) ? body.data : [];
    } catch (e) {
      res.errors.push(`${raw.job_key}: ${(e as Error).message.slice(0, 120)}`);
      continue;
    }
    const at = Date.parse(raw.pulled_at);
    if (job.type === "nondc") {
      // Same parse and filter as src/nondc.ts pullNonDc: one-way rows only, source "nondc".
      const req = nonDcRequest(job.cell);
      const ctx = { market: MARKET, pulledAt: raw.pulled_at, source: "nondc" as const, cityCode: geo.cityCode };
      const fares = (req.parse === "pfd" ? fromPricesForDates(rows, ctx) : fromLatest(rows, ctx)).filter((f) => f.returnDate === null);
      if (rows.length >= LIMIT) res.truncated++;
      res.ok++;
      res.fares += fares.length;
      (faresByDay.get(day) ?? faresByDay.set(day, []).get(day)!).push(...fares);
      nonDcCells ??= await loadNonDcCells(d);
      const cur = touchedNonDc.get(job.cell.key) ?? nonDcCells.get(job.cell.key) ?? job.cell;
      touchedNonDc.set(cur.key, checkedNonDc(cur, fares, at));
      continue;
    }
    const route = jobRoute(job);
    const req = requestFor(route);
    const ctx = { pulledAt: raw.pulled_at, cityCode: geo.cityCode, market: route.market, source: sourceOf(route) };
    const fares = req.parse === "pfd" ? fromPricesForDates(rows, ctx) : fromLatest(rows, ctx);
    if (rows.length >= LIMIT) res.truncated++;
    res.ok++;
    res.fares += fares.length;
    (faresByDay.get(day) ?? faresByDay.set(day, []).get(day)!).push(...fares);

    if (job.type === "route") {
      const cur = touchedRoutes.get(route.key) ?? routes.get(route.key) ?? route;
      const minPrice = fares.length ? Math.min(...fares.map((f) => f.priceUsd)) : null;
      touchedRoutes.set(route.key, applyResult(cur, { rows: fares.length, minPrice }, at));
      const sweepKey = `sweep:${route.origin}:-:${route.month}:${route.oneWay === false ? "rt" : "ow"}`;
      const cell = sweepCell(route, fares, at, touchedCells.get(sweepKey) ?? cells.get(sweepKey));
      if (cell) touchedCells.set(cell.key, cell);
    } else {
      const cur = touchedCells.get(job.cell.key) ?? cells.get(job.cell.key) ?? job.cell;
      touchedCells.set(cur.key, checked(cur, fares, at));
      if (job.cell.kind === "fill" && job.cell.country) {
        const m = countryCalls.get(raw.pulled_at) ?? countryCalls.set(raw.pulled_at, new Map()).get(raw.pulled_at)!;
        m.set(job.cell.country, (m.get(job.cell.country) ?? 0) + raw.calls);
      }
    }
  }

  for (const [day, fares] of faresByDay) {
    await db.upsertFares(d, fares);
    if (fares.length) await recordHistory(d, day, fares);
  }
  await db.saveRoutes(d, [...touchedRoutes.values()]);
  await saveCells(d, [...touchedCells.values()]);
  if (touchedNonDc.size) await saveNonDcCells(d, [...touchedNonDc.values()], geo);
  for (const [at, m] of [...countryCalls].sort()) await markCountriesChecked(d, m, at);
  for (const [day, n] of callsByDay) await db.addToLedger(d, day, n, 0, new Date().toISOString());
  return res;
}
