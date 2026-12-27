// Nightly static export (replaces the Worker for v1). Runs the pull pipeline in Node against a local
// SQLite file (same SQL and migrations as D1, via scripts/lib/sqlite-d1.ts), then writes the JSON
// documents of docs/api-contract.md into public/api/.
//
//   npx tsx scripts/export-snapshot.ts [--db data/antipode.sqlite] [--out public/api] [--max-calls N] [--no-pull] [--nondc | --no-nondc]
//                                      [--dates | --no-dates] [--refresh]
//   --dates: dense sweep + per-route date calendars (src/datespull.ts, DATES_PULL); off unless DATES_PULL.enabled.
//   --refresh: a short daytime run: only the dates phase for the cheapest countries (DATES_PULL.refresh*), then
//              the export. Implies --dates. Shares the UTC day's ledger with the nightly.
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
import { BUDGET, DATES_PULL, SEARCH, TRIPS } from "../src/config";
import { HIDE_DAYS } from "../src/freshness";
import { runDates, type DatesResult } from "../src/datespull";
import type { Coverage } from "../src/coverage";
import { getLedger, loadFares } from "../src/db";
import { apiFare, buildSnapshot, type PlannerTarget, type SnapshotStats } from "../src/export";
import { buildProgress, loadRecord, saveRecord } from "../src/antipode-progress";
import { createGeo } from "../src/geo";
import { buildLegFiles } from "../src/tripbuilder/legs-export";
import { loadHistory, recordHistory } from "../src/history";
import { buildHistoryFiles } from "../src/price-history";
import { runPullInvocation, utcDay } from "../src/pipeline";
import { scheduledRemaining } from "../src/planner";
import { runFillPhase, saveCountryStatus } from "../src/search";
import { createClient } from "./lib/tp";
import { wrongPlaces, type Places } from "./lib/place-check";
import geoJson from "../data/geo.json";
import { sqliteD1 } from "./lib/sqlite-d1";
import { NONDC } from "../src/config";
import { runNonDc, type NonDcResult } from "../src/nondc";
import { loadExtraPairs } from "../src/extra-pairs";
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
   * fill). Off by default: the CLI passes NONDC.enabled (false) unless --nondc turns it on; --no-nondc always
   * turns it off. Direct callers opt in.
   */
  nondc?: boolean;
  /** test hook: fake clock for the HTTP client's throttle/backoff */
  clientClock?: { now: () => number; sleep: (ms: number) => Promise<void> };
  /**
   * saved-trip needs for the non-DC pull (docs/trip-builder-spec.md §6.3); defaults: TRIPS.enabled, trips/,
   * engine loaded by path. keepForLater: calls the non-DC pull leaves for later phases with a floor (default 0).
   */
  trips?: { enabled?: boolean; modules?: TripModules | null; tripsDir?: string; keepForLater?: number };
  /**
   * Wishlist hop fares (src/extra-pairs.ts): the file listing city groups whose pairs join the non-DC pull as
   * route needs, under its cap. Default data/extra-pairs.json, used only when that file says enabled; null = none.
   */
  extraPairsPath?: string | null;
  /** Dates pull (src/datespull.ts): dense sweep in phase 1 and per-route calendars before the fill. Default DATES_PULL.enabled. */
  dates?: boolean;
  /** Refresh run: skip phase 1, non-DC and the fill; only the dates phase in refresh mode (implies dates). */
  refresh?: boolean;
  /** Only fares found within this many days build trips. Default and most: HIDE_DAYS (Audit 4 C16, C21). */
  maxAgeDays?: number;
}

export interface ExportReport {
  calls: number;
  /** calls by phase: sweep = seeds + catch-alls, legs = per-route combo legs (phase 1); returns + fill = phase 2 */
  callsByPhase: { sweep: number; legs: number; returns: number; fill: number };
  /** calls already in today's ledger before this run (an earlier run the same UTC day) */
  ledgerBefore: number;
  fill: { planned: number; cells: number; withRows: number; countries: number; targets: number; fares: number };
  /** return-leg fill (city -> WAS) for countries with an outbound fare and no fare home */
  returns: { planned: number; cells: number; withRows: number; countries: number; targets: number; fares: number };
  coverage?: Coverage;
  /** dates phase (src/datespull.ts); absent when it did not run. Its calls are part of `calls`. */
  dates?: Omit<DatesResult, "errors"> & { budget: number };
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
  /** wishlist hop pairs (data/extra-pairs.json) sent to the non-DC pull; their calls are in `nondc` */
  extraPairs?: number;
}

export class ExportError extends Error {}

export async function runExport(o: ExportOptions): Promise<ExportReport> {
  const now = o.now ?? (() => Date.now());
  const log = o.log ?? ((l: string) => console.log(l));
  if (o.dbPath !== ":memory:") mkdirSync(dirname(o.dbPath), { recursive: true });
  const d = sqliteD1(o.dbPath);
  const geo = createGeo();
  const report: ExportReport = {
    calls: 0, callsByPhase: { sweep: 0, legs: 0, returns: 0, fill: 0 }, ledgerBefore: 0,
    fill: { planned: 0, cells: 0, withRows: 0, countries: 0, targets: 0, fares: 0 },
    returns: { planned: 0, cells: 0, withRows: 0, countries: 0, targets: 0, fares: 0 },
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
      const datesOn = !!(o.dates ?? DATES_PULL.enabled) || !!o.refresh;
      const makeClient = (maxRequests: number) =>
        createClient({ token, fetchImpl: o.fetchImpl, maxRequests, maxRetries: 2, log: () => {}, ...o.clientClock });
      // The dates phase (src/datespull.ts): a refresh run is only this; the nightly runs it before the fill.
      const runDatesPhase = async (cap: number) => {
        const td = now();
        const nb = Math.max(0, Math.min(cap, maxCalls - report.calls, scheduledRemaining(await getLedger(d, utcDay(td)))));
        if (nb <= 0) return;
        const { errors, ...dr } = await runDates(d, geo, td, nb, makeClient, log, { refresh: !!o.refresh });
        report.calls += dr.requests;
        report.faresPulled += dr.fares;
        report.routesPulled += dr.cells;
        report.errors += errors.length;
        for (const e of errors) if (firstErrors.length < 5) firstErrors.push(e);
        report.dates = { ...dr, budget: nb };
        log(`dates: ${dr.requests} calls (budget ${nb}), ${dr.withRows}/${dr.cells} cells with fares, ${dr.fares} fares`);
      };
      if (o.refresh) await runDatesPhase(DATES_PULL.refreshMax);
      else {
        // Phase 1: sweep + combo legs (planner queue), capped at SEARCH.plannedMax.
        const phase1Max = Math.min(maxCalls, SEARCH.plannedMax);
        for (let i = 0; i < MAX_INVOCATIONS && report.calls < phase1Max; i++) {
          const left = phase1Max - report.calls;
          const t = now();
          const res = await runPullInvocation(d, geo, t, (maxRequests) =>
            createClient({ token, fetchImpl: o.fetchImpl, maxRequests: Math.min(maxRequests, left + 1), maxRetries: 2, log: () => {}, ...o.clientClock }),
            { queueLimit: SEARCH.plannedMax, dense: datesOn },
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
        const extra = [...(tripNeeds?.needs ?? [])];
        // Wishlist hop fares (data/extra-pairs.json, off unless it says enabled): pairs like MAD -> RAK that a
        // multi-stop wishlist trip needs, pulled as route cells under the same cap as saved trips.
        {
          const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
          const path = o.extraPairsPath === undefined ? resolve(root, "data/extra-pairs.json") : o.extraPairsPath;
          const pairs = path ? loadExtraPairs(path, log) : [];
          if (pairs.length) {
            const have = new Set(extra.map((n) => `${n.from}-${n.to ?? ""}`));
            for (const p of pairs) if (!have.has(`${p.from}-${p.to}`)) extra.push(p);
            report.extraPairs = pairs.length;
            log(`extra pairs: ${pairs.length} wishlist hop routes join the non-DC pull`);
          }
        }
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

        // Dates: per-route calendars for countries that already have fares, out of the fill's share.
        if (datesOn) await runDatesPhase(DATES_PULL.nightlyMax);

        // Phase 2: return legs, then the fill, with what is left of --max-calls and of today's budget.
        const t2 = now();
        const fillBudget = Math.min(maxCalls - report.calls, scheduledRemaining(await getLedger(d, utcDay(t2))));
        if (fillBudget > 0) {
          const ph = await runFillPhase(d, geo, t2, fillBudget, (maxRequests) =>
            createClient({ token, fetchImpl: o.fetchImpl, maxRequests, maxRetries: 2, log: () => {}, ...o.clientClock }), log, RETENTION_DAYS);
          for (const fr of [ph.returns, ph.fill]) {
            report.calls += fr.requests;
            report.faresPulled += fr.fares;
            report.routesPulled += fr.cells;
            report.errors += fr.errors.length;
            for (const e of fr.errors) if (firstErrors.length < 5) firstErrors.push(e);
          }
          report.callsByPhase.returns = ph.returns.requests;
          report.callsByPhase.fill = ph.fill.requests;
          const fr = ph.fill;
          report.fill = { planned: fr.planned, cells: fr.cells, withRows: fr.withRows, countries: fr.countries, targets: ph.targets, fares: fr.fares };
          report.returns = { planned: ph.returns.planned, cells: ph.returns.cells, withRows: ph.returns.withRows, countries: ph.returns.countries, targets: ph.returnTargets, fares: ph.returns.fares };
        }
      } // end of the nightly phases (not a refresh run)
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

    // Freshness (src/freshness.ts): only fares found in the last 7 days build trips; older ones stay in SQLite for
    // the history and the rotation. Nothing over 7 days, or undated, is a price (C16). Fewer days for tests only.
    const ageDays = o.maxAgeDays != null && o.maxAgeDays > 0 ? Math.min(o.maxAgeDays, HIDE_DAYS) : HIDE_DAYS;
    const fares = await loadFares(d, today, new Date(t - ageDays * DAY_MS).toISOString());
    log(`freshness: trips built only from fares found in the last ${ageDays} days (${fares.length} fares)`);
    // Wrong places (Audit 4 C67): name any place a fare uses that sits over 500 km outside its own country.
    // data/geo.json already carries the fixes (scripts/build-geo.ts: overrides, then the city's coordinates).
    const wrong = wrongPlaces(geoJson.places as unknown as Places, fares.flatMap((f) => [f.originAirport, f.destAirport, f.originCity, f.destCity].filter((c): c is string => !!c)));
    for (const w of wrong) log(`wrong place: ${w.code} is ${w.km} km outside its country in data/geo.json; its pin falls back to its city where one is known`);
    const history = await loadHistory(d);
    const snap = buildSnapshot({ fares, geo, now: t, history });
    // Price history per route for the card (src/price-history.ts): public/api/history/CC.json.
    for (const [rel, doc] of buildHistoryFiles(history, geo, t)) snap.files.set(rel, doc);
    report.stats = snap.stats;
    report.coverage = snap.coverage;
    const cv = snap.coverage;
    log(`coverage (of ${cv.countriesWithCommercialAirport} countries with a commercial airport): any fare ${cv.withAnyFare}, round trip ${cv.withRoundTrip}, one-way ${cv.withOneWay}, weak ${cv.weak}`);
    if (snap.status) await saveCountryStatus(d, snap.status, new Date(t).toISOString());
    if (snap.stats.countriesWithFare === 0) throw new ExportError("export produced zero countries with a fare");

    savePlannerTargets(d.raw, snap.plannerTargets, new Date(t).toISOString());
    const k = snap.stats.completeTripsByKind;
    log(`complete trips: ${snap.stats.countriesWithCompleteTrip} countries (round trip ${k["round-trip"]}, 2 tickets ${k["two-one-ways"]}), no way home ${snap.stats.noWayHome}`);
    const m = snap.stats.multi;
    log(`multi-country trips: ${m.trips} (2 countries ${m.twoCountries}, 3+ ${m.threePlus}) from ${m.hopPairsWithFares} hop pairs with fares, ${m.routesSearched}/${m.routesTotal} routes searched${m.timedOut ? ", stopped at the time limit" : ""}`);

    // Antipode progress: today's closest complete round trip + the best-so-far record (kept in antipode_record).
    const prevRecord = loadRecord(d.raw);
    const asOf = (snap.files.get("globe.json") as { asOf?: string } | undefined)?.asOf;
    const progress = buildProgress({ fares, geo, now: t, history, prev: prevRecord, asOf, toApi: (f) => apiFare(f, geo, t, { history }) });
    if (progress.record !== prevRecord) saveRecord(d.raw, progress.record, new Date(t).toISOString());
    snap.files.set("antipode.json", progress.doc);

    // Trip builder legs (docs/trip-builder-spec.md §5.1), only behind the backend half of the flag.
    if (TRIPS.enabled) for (const [rel, doc] of buildLegFiles(fares, geo, t)) snap.files.set(rel, doc);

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

/** Drop fares/history/ledger older than RETENTION_DAYS and past departures. Every row of a trip stays (C24). */
export function prune(raw: ReturnType<typeof sqliteD1>["raw"], now: number): void {
  const today = utcDay(now);
  const cutoff = new Date(now - RETENTION_DAYS * DAY_MS).toISOString();
  const cutoffDay = cutoff.slice(0, 10);
  raw.exec("BEGIN");
  try {
    raw.prepare("DELETE FROM fares WHERE found_at < ? OR depart_date < ?").run(cutoff, today);
    // No collapsing of a trip's rows here (Audit 4 C24): SQL can't see `fit`, and the fare sheet's `Other flights`
    // needs the others. The export chooses, in C22's order.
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

/**
 * The planner (src/pipeline.ts desiredRoutes) pulls per-day outbound calendars for the cities in `combos`.
 * Two-city ground combos are gone (no estimates), so the list is now the cities of real complete trips that
 * hang on one-ways: the best "2 tickets" trips, then one-ways out with no way home yet. Stored as a = b = city.
 */
function savePlannerTargets(raw: ReturnType<typeof sqliteD1>["raw"], targets: PlannerTarget[], nowIso: string): void {
  const seen = new Map<string, PlannerTarget>();
  for (const t of targets) if (!seen.has(t.city)) seen.set(t.city, t);
  const top = [...seen.values()].sort((x, y) => (x.total ?? Infinity) - (y.total ?? Infinity)).slice(0, TOP_COMBOS_FOR_PLANNER);
  raw.exec("BEGIN");
  try {
    raw.exec("DELETE FROM combos");
    const ins = raw.prepare(`INSERT INTO combos (a_city, b_city, month, kind, total_usd, flexible_dates, estimate, stale, label, km, computed_at)
      VALUES (?, ?, '', 'real', ?, 0, 0, 0, ?, 0, ?)`);
    for (const c of top) ins.run(c.city, c.city, c.total ?? 999_999, c.label, nowIso);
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
    nondc: !argv.includes("--no-nondc") && (NONDC.enabled || argv.includes("--nondc")),
    refresh: argv.includes("--refresh"),
    dates: !argv.includes("--no-dates") && (DATES_PULL.enabled || argv.includes("--dates") || argv.includes("--refresh")),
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
