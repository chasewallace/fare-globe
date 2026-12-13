// Nightly static export (replaces the Worker for v1). Runs the pull pipeline in Node against a local
// SQLite file (same SQL and migrations as D1, via scripts/lib/sqlite-d1.ts), then writes the JSON
// documents of docs/api-contract.md into public/api/.
//
//   npx tsx scripts/export-snapshot.ts [--db data/antipode.sqlite] [--out public/api] [--max-calls N] [--no-pull] [--no-nondc]
//   (--max-calls 0 = --no-pull: offline, export from the existing SQLite only)
//
// - Pulls run in two phases (docs/search-plan.md). Phase 1 is the planner queue exactly as the Worker crons
//   would run it (sweep seeds first, then combo legs), <= 40 requests per invocation, capped at
//   SEARCH.plannedMax calls. Phase 2, the fill (src/search.ts), spends what is left on per-destination calls
//   for countries the sweep missed or marked weak. Both count in call_ledger: never past the daily budget
//   (850, hard cap 900 per UTC day) and never past --max-calls. Between the two phases, the non-DC pull
//   (src/nondc.ts) runs; with the trip builder on (TRIPS.enabled) saved trips add their needs to it
//   (src/tripbuilder/plan.ts). The token is read from TRAVELPAYOUTS_TOKEN and only ever sent as a header.
// - Fails (non-zero exit, nothing written) when one_way=false seeds return no RT rows, when the DB holds
//   no RT fares at all, when every pull errored, or when the export has zero countries with a fare.
// - Prunes fares/history/ledger older than 120 days (and past departures), then VACUUMs, so the SQLite
//   file committed by the nightly workflow stays small.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUDGET, GROUND, SEARCH, TRIPS } from "../src/config";
import type { ApiCombo } from "../src/trips";
import { commercialCountries, countryStatus, outboundByCountry, type Coverage } from "../src/coverage";
import { getLedger, loadFares } from "../src/db";
import { buildSnapshot, type SnapshotStats } from "../src/export";
import { createGeo } from "../src/geo";
import { loadHistory, recordHistory } from "../src/history";
import { runPullInvocation, utcDay } from "../src/pipeline";
import { scheduledRemaining } from "../src/planner";
import { rejectReason } from "../src/rejects";
import { fillTargets, loadCells, loadCountryChecks, planFill, rankCities, runFill, saveCountryStatus } from "../src/search";
import { createClient } from "./lib/tp";
import { sqliteD1 } from "./lib/sqlite-d1";
import { NONDC } from "../src/config";
import { runNonDc, type NonDcResult } from "../src/nondc";
import { loadTripModules, tripNeedsTonight, type TripModules, type TripNeedsResult } from "../src/tripbuilder/plan";
import { etDay } from "../src/tripbuilder/watch";
import { loadTripSpecs } from "./lib/trip-files";

export const RETENTION_DAYS = 120;
/** the non-DC pull with none of NONDC's own cells (--no-nondc): saved-trip needs only */
const NO_NONDC_CONFIG = { origins: [], routes: [], dueSlackHours: NONDC.dueSlackHours };
const DAY_MS = 86_400_000;
const MAX_INVOCATIONS = 60; // 60 x 40 > 900: enough for a full day's queue
const TOP_COMBOS_FOR_PLANNER = 600;

export interface ExportOptions {
  dbPath: string;
  outDir: string;
  maxCalls: number;
  pull: boolean;
  token?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /**
   * Pull fares from origins outside DC (src/nondc.ts, at most NONDC.nightlyMax calls, between phase 1 and the
   * fill). The CLI passes NONDC.enabled (off with --no-nondc); direct callers opt in.
   */
  nondc?: boolean;
  /** test hook: fake clock for the HTTP client's throttle/backoff */
  clientClock?: { now: () => number; sleep: (ms: number) => Promise<void> };
  /**
   * saved-trip needs for the non-DC pull (docs/trip-builder-spec.md §6.3); defaults: TRIPS.enabled, trips/,
   * engine loaded by path. keepForLater: calls the non-DC pull leaves for later phases with a floor (default 0).
   */
  trips?: { enabled?: boolean; modules?: TripModules | null; tripsDir?: string; keepForLater?: number };
}

export interface ExportReport {
  calls: number;
  /** calls by phase: sweep = seeds + catch-alls, legs = per-route combo legs (phase 1), fill = phase 2 */
  callsByPhase: { sweep: number; legs: number; fill: number };
  /** calls already in today's ledger before this run (an earlier run the same UTC day) */
  ledgerBefore: number;
  fill: { planned: number; cells: number; withRows: number; countries: number; targets: number; fares: number };
  coverage?: Coverage;
  /** non-DC origins phase (src/nondc.ts); absent when it did not run. Its calls are part of `calls`. */
  nondc?: Omit<NonDcResult, "errors"> & { budget: number };
  invocations: number;
  routesPulled: number;
  faresPulled: number;
  errors: number;
  rtSeeds: { pulled: number; rows: number };
  stats: SnapshotStats;
  files: number;
  dbBytesBefore?: number;
  /** saved-trip needs sent to the non-DC pull (only when the trip builder is on); their calls are in `nondc` */
  trips?: TripNeedsResult;
}

export class ExportError extends Error {}

export async function runExport(o: ExportOptions): Promise<ExportReport> {
  const now = o.now ?? (() => Date.now());
  const log = o.log ?? ((l: string) => console.log(l));
  if (o.dbPath !== ":memory:") mkdirSync(dirname(o.dbPath), { recursive: true });
  const d = sqliteD1(o.dbPath);
  const geo = createGeo();
  const report: ExportReport = {
    calls: 0, callsByPhase: { sweep: 0, legs: 0, fill: 0 }, ledgerBefore: 0,
    fill: { planned: 0, cells: 0, withRows: 0, countries: 0, targets: 0, fares: 0 },
    invocations: 0, routesPulled: 0, faresPulled: 0, errors: 0, rtSeeds: { pulled: 0, rows: 0 },
    stats: undefined as unknown as SnapshotStats, files: 0,
  };
  const firstErrors: string[] = [];

  try {
    // --max-calls 0 means offline: export from the existing SQLite only, no token needed, no network.
    if (o.pull && o.maxCalls > 0) {
      if (!o.token) throw new ExportError("TRAVELPAYOUTS_TOKEN is not set");
      const token = o.token;
      const maxCalls = Math.min(o.maxCalls, BUDGET.dailyScheduled);
      report.ledgerBefore = (await getLedger(d, utcDay(now()))).scheduled;
      // Phase 1: sweep + combo legs (planner queue), capped at SEARCH.plannedMax.
      const phase1Max = Math.min(maxCalls, SEARCH.plannedMax);
      for (let i = 0; i < MAX_INVOCATIONS && report.calls < phase1Max; i++) {
        const left = phase1Max - report.calls;
        const t = now();
        const res = await runPullInvocation(d, geo, t, (maxRequests) =>
          createClient({ token, fetchImpl: o.fetchImpl, maxRequests: Math.min(maxRequests, left + 1), maxRetries: 2, log: () => {}, ...o.clientClock }),
          { queueLimit: SEARCH.plannedMax },
        );
        for (const [k, n] of Object.entries(res.callsByKind)) {
          if (k === "out_route" || k === "in_route") report.callsByPhase.legs += n;
          else report.callsByPhase.sweep += n;
        }
        report.invocations++;
        report.calls += res.requests;
        report.routesPulled += res.pulled;
        report.faresPulled += res.fares;
        report.errors += res.errors.filter((e) => !e.startsWith("cap:")).length;
        report.rtSeeds.pulled += res.rtSeeds.pulled;
        report.rtSeeds.rows += res.rtSeeds.rows;
        for (const e of res.errors) if (firstErrors.length < 5 && !e.startsWith("cap:")) firstErrors.push(e);
        if (res.pulledFares?.length) await recordHistory(d, utcDay(t), res.pulledFares);
        log(`invocation ${report.invocations}: ${res.requests} calls, ${res.pulled} routes, ${res.fares} fares, cursor ${res.cursor}/${res.queueLength}${res.errors.length ? `, ${res.errors.length} errors` : ""}`);
        if (res.done || (res.requests === 0 && res.cursor >= res.queueLength)) break;
      }
      // Saved trips (docs/trip-builder-spec.md §6.3, only with the trip builder on): their route needs go to
      // the non-DC pull below as extra cells, so there is one puller and one cap (src/tripbuilder/plan.ts).
      let tripNeeds: TripNeedsResult | undefined;
      if (o.trips?.enabled ?? TRIPS.enabled) {
        const tt = now();
        const modules = o.trips?.modules !== undefined ? o.trips.modules : await loadTripModules(log);
        if (modules) {
          const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
          const { specs, bad } = loadTripSpecs(o.trips?.tripsDir ?? resolve(root, "trips"));
          for (const b of bad) log(`trips/${b.file} skipped: ${b.error}`);
          tripNeeds = await tripNeedsTonight(d, tt, etDay(tt), { specs, modules, cfg: o.nondc ? NONDC : NO_NONDC_CONFIG, log });
          report.trips = tripNeeds;
        }
      }
      // Non-DC origins (docs/nondc-prices.md): real fares that start outside DC, only ever pieces of whole DC
      // trips. Capped at NONDC.nightlyMax, or TRIPS.nightlyMax while saved trips add needs; what it spends
      // comes out of the fill below (ledger + report.calls). `trips.keepForLater` holds calls back for the
      // phases after this one that have a floor of their own (PR #20's return legs and fill).
      const extra = tripNeeds?.needs ?? [];
      if (o.nondc || extra.length) {
        const tn = now();
        const cap = extra.length ? Math.max(NONDC.nightlyMax, TRIPS.nightlyMax) : NONDC.nightlyMax;
        const nb = Math.max(0, Math.min(cap, maxCalls - report.calls, scheduledRemaining(await getLedger(d, utcDay(tn))) - (o.trips?.keepForLater ?? 0)));
        if (nb > 0) {
          const { errors, ...nr } = await runNonDc(d, geo, tn, nb, (maxRequests) =>
            createClient({ token, fetchImpl: o.fetchImpl, maxRequests, maxRetries: 2, log: () => {}, ...o.clientClock }), log,
            { cfg: o.nondc ? NONDC : NO_NONDC_CONFIG, needs: extra });
          report.calls += nr.requests;
          report.faresPulled += nr.fares;
          report.routesPulled += nr.cells;
          report.errors += errors.length;
          for (const e of errors) if (firstErrors.length < 5) firstErrors.push(e);
          report.nondc = { ...nr, budget: nb };
          log(`non-DC: ${nr.requests} calls (budget ${nb}), ${nr.withRows}/${nr.cells} cells with fares, ${nr.fares} fares, origins with fares: ${nr.originsWithFares.join(" ") || "none"}`);
        }
      }

      // Phase 2: fill, with what is left of --max-calls and of today's budget.
      const t2 = now();
      const fillBudget = Math.min(maxCalls - report.calls, scheduledRemaining(await getLedger(d, utcDay(t2))));
      if (fillBudget > 0) {
        const today2 = utcDay(t2);
        const all = await loadFares(d, today2, new Date(t2 - RETENTION_DAYS * DAY_MS).toISOString());
        const valid = all.filter((f) => !rejectReason(f, geo, t2));
        const status = countryStatus(outboundByCountry(valid, geo, today2), geo, await loadHistory(d));
        const onGlobe = new Set(Object.keys(geo.countryNames()));
        const targets = fillTargets(status, [...commercialCountries()].filter((cc) => onGlobe.has(cc)), await loadCountryChecks(d));
        const seen = new Map<string, number>();
        for (const f of valid) for (const c of [f.originCity, f.destCity]) seen.set(c, (seen.get(c) ?? 0) + 1);
        const plan = planFill(targets, (cc) => rankCities(cc, seen, geo), await loadCells(d, "fill"), t2, fillBudget);
        log(`fill: ${targets.length} targets (${new Set(targets.map((x) => x.cc)).size} countries), ${plan.length} cells planned, budget ${fillBudget}`);
        const fr = await runFill(d, geo, t2, plan, fillBudget, (maxRequests) =>
          createClient({ token, fetchImpl: o.fetchImpl, maxRequests, maxRetries: 2, log: () => {}, ...o.clientClock }), log);
        report.calls += fr.requests;
        report.callsByPhase.fill = fr.requests;
        report.faresPulled += fr.fares;
        report.routesPulled += fr.cells;
        report.errors += fr.errors.length;
        for (const e of fr.errors) if (firstErrors.length < 5) firstErrors.push(e);
        report.fill = { planned: fr.planned, cells: fr.cells, withRows: fr.withRows, countries: fr.countries, targets: targets.length, fares: fr.fares };
      }
      for (const e of firstErrors) log(`  error: ${e}`); // tp.ts redacts the token from every message
      if (report.routesPulled === 0 && report.errors > 0) throw new ExportError(`every pull failed (${report.errors} errors)`);
      if (report.rtSeeds.pulled > 0 && report.rtSeeds.rows === 0) {
        throw new ExportError(`one_way=false returned no RT rows (${report.rtSeeds.pulled} RT seed calls)`);
      }
    }

    const t = now();
    prune(d.raw, t);
    const today = utcDay(t);
    const rt = d.raw.prepare("SELECT count(*) n FROM fares WHERE return_date != '' AND depart_date >= ?").get(today) as { n: number };
    if (rt.n === 0) throw new ExportError("no RT fares in the database (one_way=false data missing)");

    const fares = await loadFares(d, today, new Date(t - RETENTION_DAYS * DAY_MS).toISOString());
    const snap = buildSnapshot({ fares, geo, now: t, history: await loadHistory(d) });
    report.stats = snap.stats;
    report.coverage = snap.coverage;
    const cv = snap.coverage;
    log(`coverage (of ${cv.countriesWithCommercialAirport} countries with a commercial airport): any fare ${cv.withAnyFare}, round trip ${cv.withRoundTrip}, one-way ${cv.withOneWay}, weak ${cv.weak}`);
    if (snap.status) await saveCountryStatus(d, snap.status, new Date(t).toISOString());
    if (snap.stats.countriesWithFare === 0) throw new ExportError("export produced zero countries with a fare");

    saveTopCombos(d.raw, snap.plannerCombos, new Date(t).toISOString());
    log(`ground pairs: ${snap.stats.groundPairsOnLand} priced on one landmass, ${snap.stats.groundPairsShown} shown (save >= $${GROUND.minSavingsUsd} vs flying)`);

    rmSync(o.outDir, { recursive: true, force: true });
    for (const [rel, doc] of snap.files) {
      const file = join(o.outDir, rel);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(doc) + "\n");
    }
    report.files = snap.files.size;
    d.raw.exec("VACUUM");
    return report;
  } finally {
    d.raw.close();
  }
}

/** Drop fares/history/ledger older than RETENTION_DAYS and past departures; collapse duplicate fare rows. */
export function prune(raw: ReturnType<typeof sqliteD1>["raw"], now: number): void {
  const today = utcDay(now);
  const cutoff = new Date(now - RETENTION_DAYS * DAY_MS).toISOString();
  const cutoffDay = cutoff.slice(0, 10);
  raw.exec("BEGIN");
  try {
    raw.prepare("DELETE FROM fares WHERE found_at < ? OR depart_date < ?").run(cutoff, today);
    // Same route + dates seen with several airlines/stops: keep the cheapest (then freshest) row only.
    raw.exec(`DELETE FROM fares WHERE rowid IN (SELECT rowid FROM (SELECT rowid, ROW_NUMBER() OVER (
      PARTITION BY origin_city, dest_city, depart_date, return_date, market ORDER BY price_usd, found_at DESC) rn FROM fares) WHERE rn > 1)`);
    raw.prepare("DELETE FROM price_history WHERE day < ?").run(cutoffDay);
    raw.prepare("DELETE FROM call_ledger WHERE day < ?").run(cutoffDay);
    raw.prepare("DELETE FROM pull_cursor WHERE day < ?").run(today);
    raw.exec("DELETE FROM city_pairs"); // rebuilt from fares on every run; not needed between runs
    raw.exec("COMMIT");
  } catch (e) {
    raw.exec("ROLLBACK");
    throw e;
  }
}

/** The planner pulls outbound calendars for the A cities of the best combos: keep a short list in `combos`. */
function saveTopCombos(raw: ReturnType<typeof sqliteD1>["raw"], combos: ApiCombo[], nowIso: string): void {
  const seen = new Map<string, { a: string; b: string; total: number; label: string; structure: string; km: number }>();
  for (const c of combos) {
    if (!c.headline || c.headline.total === null) continue;
    seen.set(`${c.cityA}|${c.cityB}`, { a: c.cityA, b: c.cityB, total: c.headline.total, label: c.headline.label, structure: c.headline.structure, km: c.groundKm });
  }
  const top = [...seen.values()].sort((x, y) => x.total - y.total).slice(0, TOP_COMBOS_FOR_PLANNER);
  raw.exec("BEGIN");
  try {
    raw.exec("DELETE FROM combos");
    const ins = raw.prepare(`INSERT INTO combos (a_city, b_city, month, kind, total_usd, flexible_dates, estimate, stale, label, km, computed_at)
      VALUES (?, ?, '', ?, ?, 0, ?, 0, ?, ?, ?)`);
    for (const c of top) ins.run(c.a, c.b, c.structure === "two-one-ways" ? "real" : "estimate", c.total, c.structure === "two-one-ways" ? 0 : 1, c.label, c.km, nowIso);
    raw.exec("COMMIT");
  } catch (e) {
    raw.exec("ROLLBACK");
    throw e;
  }
}

export function parseArgs(argv: string[]) {
  const get = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const maxCalls = Number(get("--max-calls") ?? BUDGET.dailyScheduled);
  return {
    dbPath: resolve(root, get("--db") ?? "data/antipode.sqlite"),
    outDir: resolve(root, get("--out") ?? "public/api"),
    maxCalls,
    // --max-calls 0 is the same as --no-pull: offline export from the existing SQLite.
    pull: !argv.includes("--no-pull") && maxCalls !== 0,
    nondc: NONDC.enabled && !argv.includes("--no-nondc"),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!Number.isFinite(args.maxCalls) || args.maxCalls < 0) {
    console.error("--max-calls must be a non-negative number");
    process.exit(2);
  }
  runExport({ ...args, token: process.env.TRAVELPAYOUTS_TOKEN })
    .then((r) => {
      console.log(JSON.stringify({ ok: true, ...r }, null, 2));
    })
    .catch((e) => {
      console.error(`EXPORT FAILED: ${(e as Error).message}`);
      process.exit(1);
    });
}
