// Edge pulls, the planning half (docs/edge-pulls.md). Runs in the Vercel build (Node) after the ingest, so it sees
// every answer filed so far. Plans the same calls the nightly would make, in the same order (phase 1 planner
// queue, then return legs, then the fill), for whatever is left of today's budget. The Worker drains it.
import { BUDGET, SEARCH } from "../config";
import * as db from "../db";
import type { DB } from "../db";
import type { Geo } from "../geo";
import { desiredRoutes } from "../pipeline";
import { mergeRoutes, planDay } from "../planner";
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
  byType: { routes: number; returns: number; fill: number };
}

/** `skip`: keys the Worker already claimed today (in flight or filed), never queued twice the same day. */
export async function planEdgeQueue(d: DB, geo: Geo, now: number, skip: Set<string> = new Set()): Promise<EdgePlan> {
  const day = utcDay(now);
  const ledger = await db.getLedger(d, day);
  const used = Math.max(ledger.scheduled, await edgeCalls(d, day));
  const budget = Math.max(0, BUDGET.dailyScheduled - used);
  const plan: EdgePlan = { day, used, budget, rows: [], byType: { routes: 0, returns: 0, fill: 0 } };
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
  const phase2 = await planFillPhase(d, geo, now, budget - jobs.length);
  for (const cell of phase2.returns) if (!skip.has(cell.key)) (jobs.push({ type: "cell", cell }), plan.byType.returns++);
  for (const cell of phase2.fill) if (!skip.has(cell.key)) (jobs.push({ type: "cell", cell }), plan.byType.fill++);

  plan.rows = jobs.slice(0, budget).map((j, seq) => ({ day, seq, job_key: jobKey(j), url: jobUrl(j), job_json: JSON.stringify(j) }));
  return plan;
}
