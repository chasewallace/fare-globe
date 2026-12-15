// Edge pulls, the planning half (docs/edge-pulls.md). Runs in the Vercel build (Node) after the ingest, so it sees
// every answer filed so far. Plans the calls the nightly and the daytime refresh runs would make (see
// planEdgeQueue for the order), for whatever is left of today's budget. The Worker drains it.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadTripSpecs } from "../../scripts/lib/trip-files";
import { BUDGET, DATES_PULL, EDGE, HOPS, NONDC, SEARCH, TRIPS } from "../config";
import { DATES_KIND, datesTargets, planDates, type DatesTarget } from "../datespull";
import * as db from "../db";
import type { DB } from "../db";
import type { Geo } from "../geo";
import type { Fare } from "../types";
import { desiredRoutes } from "../pipeline";
import { loadExtraPairs } from "../extra-pairs";
import { dcAnchors, hopPairs, loadHopClusters, planHops, rankHopPairs } from "../hops";
import { loadNonDcCells, nonDcKey, planNonDc, NONDC_KIND, type NonDcConfig, type NonDcNeed } from "../nondc";
import { DAY_MS, mergeRoutes, planDay } from "../planner";
import { rejectReason } from "../rejects";
import { loadTripModules, tripNeedsTonight, type TripModules } from "../tripbuilder/plan";
import { etDay } from "../tripbuilder/watch";
import { loadCells, planFillPhase, type Cell } from "../search";
import { jobKey, jobUrl, type EdgeJob, type EdgePhase } from "./jobs";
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
  byType: Record<EdgePhase, number>;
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

export interface PlanOptions extends NonDcOptions {
  /** calls already claimed today per phase (from today's claimed queue rows), for each phase's daily share */
  spent?: Partial<Record<EdgePhase, number>>;
  /** the dates pull (src/datespull.ts); default DATES_PULL.enabled */
  dates?: boolean;
  /** daytime re-checks of the cheapest trips; the build passes DATES_REFRESH === "true" */
  refresh?: boolean;
  /** hop fares between stops (src/hops.ts); default HOPS.enabled */
  hops?: boolean;
  /** data/hop-clusters.json by default; "" = none */
  hopClustersPath?: string;
}

/**
 * The rest of today's queue. Order: daytime re-checks (when on), the planner routes (phase 1), the non-DC pull,
 * hop fares between stops (when on), the dates pull (when on), return legs, the fill. Each phase keeps the nightly's own cap for the UTC day, and
 * all of them share BUDGET.dailyScheduled. `skip`: keys the Worker already claimed today, never queued twice
 * the same day.
 */
export async function planEdgeQueue(d: DB, geo: Geo, now: number, skip: Set<string> = new Set(), o: PlanOptions = {}): Promise<EdgePlan> {
  const day = utcDay(now);
  const ledger = await db.getLedger(d, day);
  const used = Math.max(ledger.scheduled, await edgeCalls(d, day));
  const budget = Math.max(0, BUDGET.dailyScheduled - used);
  const plan: EdgePlan = { day, used, budget, rows: [], byType: { refresh: 0, routes: 0, nondc: 0, hops: 0, dates: 0, returns: 0, fill: 0 } };
  if (budget <= 0) return plan;
  const spent = (p: EdgePhase) => o.spent?.[p] ?? 0;
  const datesOn = o.dates ?? DATES_PULL.enabled;
  const dense = datesOn && DATES_PULL.denseSweep;
  const jobs: EdgeJob[] = [];
  const taken = new Set(skip);
  const add = (j: EdgeJob, phase: EdgePhase) => {
    const k = jobKey(j);
    if (taken.has(k) || jobs.length >= budget) return false;
    taken.add(k);
    jobs.push({ ...j, phase });
    plan.byType[phase]++;
    return true;
  };

  // Fares of the last 30 days that pass the rejects (the dates phases and the hop order use them).
  let recent: Fare[] | null = null;
  const recentFares = async () =>
    (recent ??= (await db.loadFares(d, day, new Date(now - 30 * DAY_MS).toISOString())).filter((f) => !rejectReason(f, geo, now)));

  // Daily dates context (both the re-checks and the dates pull rank countries by their cheapest DC fare).
  let datesCtx: { targets: DatesTarget[]; stored: Map<string, Cell> } | null = null;
  const dctx = async () => {
    if (!datesCtx) {
      datesCtx = { targets: datesTargets(await recentFares(), geo), stored: await loadCells(d, DATES_KIND) };
    }
    return datesCtx;
  };

  // 0. Daytime re-checks of the cheapest trips (refresh mode), first so they go out soon after this build.
  if (o.refresh) {
    const room = Math.max(0, Math.min(EDGE.refresh.perBuild, EDGE.refresh.maxPerDay - spent("refresh"), budget));
    const { targets, stored } = await dctx();
    for (const cell of planDates(targets, stored, now, room + taken.size, { refresh: true })) {
      if (plan.byType.refresh >= room) break;
      add({ type: "cell", cell }, "refresh");
    }
  }

  // 1. The planner queue (sweeps, catch-alls, combo legs).
  const routes = mergeRoutes(await db.loadRoutes(d), await desiredRoutes(d, geo, now));
  await db.saveRoutes(d, routes);
  const byKey = new Map(routes.map((r) => [r.key, r]));
  const view = { scheduled: used, reserve: 0 };
  for (const k of planDay(routes, now, view, SEARCH.plannedMax)) add({ type: "route", route: byKey.get(k)! }, "routes");

  // Hop pairs (src/hops.ts), worked out first so the non-DC cap below doesn't count them.
  const hopsOn = o.hops ?? HOPS.enabled;
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const hopPath = o.hopClustersPath === undefined ? resolve(root, "data/hop-clusters.json") : o.hopClustersPath;
  const hops = hopsOn && hopPath ? hopPairs(loadHopClusters(hopPath, o.log), geo) : [];
  let storedNd: Awaited<ReturnType<typeof loadNonDcCells>> | null = null;
  const nonDcCells = async () => (storedNd ??= await loadNonDcCells(d));

  // 2. Non-DC (saved trips, wishlist hops), under the nightly's cap for the UTC day: cells already checked
  // today and non-DC keys the Worker claimed today count against it (hop pairs have their own cap).
  const nd = await nonDcNeedsToday(d, now, o);
  const ndKeys = new Set(nd.needs.filter((n) => n.to).map((n) => nonDcKey("route", n.from, n.to)));
  const hopOnly = new Set(hops.map((p) => nonDcKey("route", p.from, p.to)).filter((k) => !ndKeys.has(k)));
  if (nd.needs.length || nd.cfg !== NO_NONDC_CONFIG) {
    const cap = nd.needs.length ? Math.max(NONDC.nightlyMax, TRIPS.nightlyMax) : NONDC.nightlyMax;
    const stored = await nonDcCells();
    let spentNd = [...skip].filter((k) => k.startsWith(`${NONDC_KIND}:`) && !hopOnly.has(k)).length;
    for (const c of stored.values()) if (c.lastChecked !== null && utcDay(c.lastChecked) === day && !skip.has(c.key) && !hopOnly.has(c.key)) spentNd++;
    const room = Math.max(0, Math.min(cap - spentNd, budget - jobs.length));
    for (const cell of planNonDc(nd.cfg, stored, now, room + skip.size, nd.needs)) {
      if (plan.byType.nondc >= room) break;
      add({ type: "nondc", cell }, "nondc");
    }
  }

  // 2b. Hop fares between stops (multi-country trips), at most HOPS.dailyMax a UTC day, before the dates pull,
  // the return legs and the fill, so they come out of the fill.
  if (hops.length) {
    const room = Math.max(0, Math.min(HOPS.dailyMax - spent("hops"), budget - jobs.length));
    if (room > 0) {
      const ranked = rankHopPairs(hops, dcAnchors(await recentFares(), geo, now));
      for (const cell of planHops(ranked, await nonDcCells(), now, NONDC.dueSlackHours)) {
        if (plan.byType.hops >= room) break;
        add({ type: "nondc", cell }, "hops");
      }
    }
  }

  // 3. The dates pull: more real dates per route for countries that already have fares.
  if (datesOn) {
    const room = Math.max(0, Math.min(DATES_PULL.nightlyMax - spent("dates"), budget - jobs.length));
    const { targets, stored } = await dctx();
    for (const cell of planDates(targets, stored, now, room + taken.size, { refresh: false })) {
      if (plan.byType.dates >= room) break;
      add({ type: "cell", cell }, "dates");
    }
  }

  // 4. Return legs, then the fill, with what is left.
  const phase2 = await planFillPhase(d, geo, now, budget - jobs.length);
  for (const cell of phase2.returns) add({ type: "cell", cell }, "returns");
  for (const cell of phase2.fill) add({ type: "cell", cell }, "fill");

  plan.rows = jobs.slice(0, budget).map((j, seq) => ({ day, seq, job_key: jobKey(j), url: jobUrl(j, { dense }), job_json: JSON.stringify(j) }));
  return plan;
}
