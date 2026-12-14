// Edge pulls, the planning half (docs/edge-pulls.md). Runs in the Vercel build (Node) after the ingest, so it sees
// every answer filed so far. Plans the same calls the nightly would make, in the same order (phase 1 planner
// queue, then the non-DC pull for saved trips and wishlist hops, then return legs, then the fill), for whatever is
// left of today's budget. The Worker drains it.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTripSpecs } from "../../scripts/lib/trip-files";
import { BUDGET, NONDC, SEARCH, TRIPS } from "../config";
import * as db from "../db";
import type { DB } from "../db";
import type { Geo } from "../geo";
import { desiredRoutes } from "../pipeline";
import { loadExtraPairs } from "../extra-pairs";
import { loadNonDcCells, planNonDc, NONDC_KIND, type NonDcConfig, type NonDcNeed } from "../nondc";
import { mergeRoutes, planDay } from "../planner";
import { loadTripModules, tripNeedsTonight, type TripModules } from "../tripbuilder/plan";
import { etDay } from "../tripbuilder/watch";
import { planFillPhase } from "../search";
import { jobKey, jobUrl, type EdgeJob } from "./jobs";
import { edgeCalls, utcDay } from "./pull";

export interface QueueRow {
  day: string;
  seq: number;
  job_key: string;
  url: string;
  job_json: string;
}

export interface EdgePlan {
  day: string;
  /** calls already spent today: the larger of the build's ledger and the Worker's own count */
  used: number;
  budget: number;
  rows: QueueRow[];
  byType: { routes: number; returns: number; fill: number; nondc: number };
}

/** The non-DC pull with none of NONDC's own cells: saved-trip needs and wishlist pairs only (as the nightly's --no-nondc). */
const NO_NONDC_CONFIG: NonDcConfig = { origins: [], routes: [], dueSlackHours: NONDC.dueSlackHours };

export interface NonDcOptions {
  /** NONDC's own origins and routes too (the nightly's --nondc); default NONDC.enabled */
  nondc?: boolean;
  /** saved trips (TRIPS.enabled by default); modules null = engine missing, skip trips */
  trips?: { enabled?: boolean; modules?: TripModules | null; tripsDir?: string };
  /** data/extra-pairs.json by default; "" = none */
  extraPairsPath?: string;
  log?: (line: string) => void;
}

/**
 * What the non-DC pull should cover today, exactly as scripts/export-snapshot.ts gathers it for the nightly:
 * saved trips' route needs (src/tripbuilder/plan.ts) plus wishlist hop pairs (data/extra-pairs.json).
 */
export async function nonDcNeedsToday(d: DB, now: number, o: NonDcOptions = {}): Promise<{ cfg: NonDcConfig; needs: NonDcNeed[]; trips: number; pairs: number }> {
  const log = o.log ?? (() => {});
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const cfg = (o.nondc ?? NONDC.enabled) ? NONDC : NO_NONDC_CONFIG;
  const needs: NonDcNeed[] = [];
  let trips = 0;
  if (o.trips?.enabled ?? TRIPS.enabled) {
    const modules = o.trips?.modules !== undefined ? o.trips.modules : await loadTripModules(log);
    if (modules) {
      const { specs, bad } = loadTripSpecs(o.trips?.tripsDir ?? resolve(root, "trips"));
      for (const b of bad) log(`trips/${b.file} skipped: ${b.error}`);
      const tn = await tripNeedsTonight(d, now, etDay(now), { specs, modules, cfg, log });
      needs.push(...tn.needs);
      trips = tn.needs.length;
    }
  }
  const path = o.extraPairsPath === undefined ? resolve(root, "data/extra-pairs.json") : o.extraPairsPath;
  const pairs = path ? loadExtraPairs(path, log) : [];
  const have = new Set(needs.map((n) => `${n.from}-${n.to ?? ""}`));
  for (const p of pairs) if (!have.has(`${p.from}-${p.to}`)) needs.push(p);
  return { cfg, needs, trips, pairs: pairs.length };
}

/** `skip`: keys the Worker already claimed today (in flight or filed), never queued twice the same day. */
export async function planEdgeQueue(d: DB, geo: Geo, now: number, skip: Set<string> = new Set(), nonDc: NonDcOptions = {}): Promise<EdgePlan> {
  const day = utcDay(now);
  const ledger = await db.getLedger(d, day);
  const used = Math.max(ledger.scheduled, await edgeCalls(d, day));
  const budget = Math.max(0, BUDGET.dailyScheduled - used);
  const plan: EdgePlan = { day, used, budget, rows: [], byType: { routes: 0, returns: 0, fill: 0, nondc: 0 } };
  if (budget <= 0) return plan;

  const routes = mergeRoutes(await db.loadRoutes(d), await desiredRoutes(d, geo, now));
  await db.saveRoutes(d, routes);
  const byKey = new Map(routes.map((r) => [r.key, r]));
  const jobs: EdgeJob[] = [];
  const view = { scheduled: used, reserve: 0 };
  for (const k of planDay(routes, now, view, SEARCH.plannedMax)) {
    if (skip.has(k)) continue;
    jobs.push({ type: "route", route: byKey.get(k)! });
    plan.byType.routes++;
  }
  // Non-DC (saved trips, wishlist hops), under the nightly's cap for the whole UTC day: cells already checked
  // today and non-DC keys the Worker claimed today count against it.
  const nd = await nonDcNeedsToday(d, now, nonDc);
  if (nd.needs.length || nd.cfg !== NO_NONDC_CONFIG) {
    const cap = nd.needs.length ? Math.max(NONDC.nightlyMax, TRIPS.nightlyMax) : NONDC.nightlyMax;
    const stored = await loadNonDcCells(d);
    let spent = [...skip].filter((k) => k.startsWith(`${NONDC_KIND}:`)).length;
    for (const c of stored.values()) if (c.lastChecked !== null && utcDay(c.lastChecked) === day && !skip.has(c.key)) spent++;
    const room = Math.max(0, Math.min(cap - spent, budget - jobs.length));
    for (const cell of planNonDc(nd.cfg, stored, now, room + skip.size, nd.needs)) {
      if (plan.byType.nondc >= room) break;
      if (skip.has(cell.key)) continue;
      jobs.push({ type: "nondc", cell });
      plan.byType.nondc++;
    }
  }
  const phase2 = await planFillPhase(d, geo, now, budget - jobs.length);
  for (const cell of phase2.returns) if (!skip.has(cell.key)) (jobs.push({ type: "cell", cell }), plan.byType.returns++);
  for (const cell of phase2.fill) if (!skip.has(cell.key)) (jobs.push({ type: "cell", cell }), plan.byType.fill++);

  plan.rows = jobs.slice(0, budget).map((j, seq) => ({ day, seq, job_key: jobKey(j), url: jobUrl(j), job_json: JSON.stringify(j) }));
  return plan;
}
