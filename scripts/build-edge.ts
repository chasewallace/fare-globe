// Vercel build step for edge pulls (docs/edge-pulls.md). Runs before `npm run build` when DATA_SOURCE=d1
// (scripts/vercel-build.sh). Cloudflare D1 is the one store; nothing is committed to git.
//
//   1. Apply any migration D1 does not have yet (same files and _migrations table as the nightly SQLite).
//   2. Copy D1 into a fresh local SQLite file. First build ever (D1 has no fares): seed from data/antipode.sqlite.
//   3. File the Worker's raw answers into fares, history and route/cell state (src/edge/ingest.ts).
//   4. Export public/api exactly as the nightly does, with no pulls (scripts/export-snapshot.ts), then the
//      nightly's two alert steps on the fresh data: rare finds (scripts/alerts.ts) and saved trips
//      (scripts/trip-watch.ts, which also writes public/api/trips/). Each is safe to run several times a day.
//   5. Plan what is left of today's calls (src/edge/plan.ts), with daytime re-checks when DATES_REFRESH is "true".
//   6. Write back to D1: only rows that changed, then drop the filed raw answers and replace the unclaimed queue.
//
//   CF_ACCOUNT_ID=... CF_D1_DATABASE_ID=... CF_API_TOKEN=... npx tsx scripts/build-edge.ts [--out public/api] [--dry-run]
//   --dry-run: read D1 and build public/api, write nothing back.
// No Travelpayouts token here: the build never calls Travelpayouts. A failure exits non-zero, so Vercel keeps the
// last good deployment.
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ingestRawPulls, type RawPull } from "../src/edge/ingest";
import { jobPhase, type EdgeJob, type EdgePhase } from "../src/edge/jobs";
import { planEdgeQueue, type PlanOptions } from "../src/edge/plan";
import { utcDay } from "../src/edge/pull";
import { createGeo } from "../src/geo";
import { upsertFares } from "../src/db";
import { bwiProof, LIVE_ANSWERS_SQL, liveFares, liveSince, type LiveAnswerRow } from "../src/live-fares";
import { d1Rest, diffTable, dumpTable, insertStatements, splitStatements, sqlLiteral, type D1Rest } from "./lib/d1-rest";
import { runAlerts, type AlertRunReport } from "./alerts";
import { runExport } from "./export-snapshot";
import { runTripWatch, type TripWatchReport } from "./trip-watch";
import type { TripModules } from "../src/tripbuilder/plan";
import { sqliteD1 } from "./lib/sqlite-d1";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Tables the Worker writes; the build never diffs them (see step 6). */
const EDGE_TABLES = new Set(["pull_queue", "raw_pulls", "edge_calls", "edge_state", "_migrations"]);
/** Written by taps while a build runs (migrations/0008_live.sql). The build neither copies nor writes these back: it asks D1. */
const LIVE_TABLES = new Set(["live_spend", "live_answers", "watches"]);

export interface BuildEdgeOptions {
  rest: D1Rest;
  outDir: string;
  workDir: string;
  seedPath?: string;
  dryRun?: boolean;
  now?: () => number;
  log?: (line: string) => void;
  migrationsDir?: string;
  /** plan options (tests, dry run); default: saved trips + data/extra-pairs.json, DATES_PULL, DATES_REFRESH */
  plan?: PlanOptions;
  /** environment for the alert steps and DATES_REFRESH (NTFY_TOPIC, ALERTS_ENABLED); default process.env */
  env?: Record<string, string | undefined>;
  /** fetch for ntfy (tests, dry run) */
  fetchImpl?: typeof fetch;
  /** trip engine for the trip-watch step (tests); default loads it */
  tripModules?: TripModules | null;
  tripsDir?: string;
}

export interface BuildEdgeReport {
  migrationsApplied: string[];
  seeded: boolean;
  rowsRead: number;
  ingest: { pulls: number; ok: number; calls: number; fares: number; truncated: number; errors: number };
  export: { files: number; countriesWithFare: number };
  alerts: Pick<AlertRunReport, "delivery" | "newTonight" | "candidates"> & { pinged: number } | { error: string };
  trips: Pick<TripWatchReport, "state" | "delivery" | "trips" | "priced" | "alerts" | "sent" | "files"> | { error: string };
  plan: { day: string; used: number; budget: number; queued: number } & Record<EdgePhase, number>;
  written: { upserts: number; deletes: number; statements: number };
  d1Statements: number;
}

type Row = Record<string, unknown>;

async function applyMigrations(rest: D1Rest, dir: string, dryRun: boolean): Promise<string[]> {
  if (dryRun) return [];
  await rest.query("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set((await rest.query<{ name: string }>("SELECT name FROM _migrations")).map((r) => r.name));
  const applied: string[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    for (const stmt of splitStatements(readFileSync(join(dir, name), "utf8"))) await rest.query(stmt);
    await rest.query("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)", [name, new Date().toISOString()]);
    applied.push(name);
  }
  return applied;
}

function localTables(raw: ReturnType<typeof sqliteD1>["raw"]) {
  const names = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  return names.map((name) => {
    const info = raw.prepare(`PRAGMA table_info("${name}")`).all() as { name: string; pk: number }[];
    const cols = info.map((c) => c.name);
    const pk = info.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    return { name, cols, pk: pk.length ? pk : ["rowid"] };
  });
}

function insertLocal(raw: ReturnType<typeof sqliteD1>["raw"], table: string, cols: string[], rows: Row[]) {
  if (!rows.length) return;
  const use = cols.filter((c) => c in rows[0]);
  const stmt = raw.prepare(`INSERT OR REPLACE INTO "${table}" (${use.map((c) => `"${c}"`).join(", ")}) VALUES (${use.map(() => "?").join(", ")})`);
  raw.exec("BEGIN");
  try {
    for (const r of rows) stmt.run(...(use.map((c) => (r[c] ?? null) as any)));
    raw.exec("COMMIT");
  } catch (e) {
    raw.exec("ROLLBACK");
    throw e;
  }
}

export async function buildEdge(o: BuildEdgeOptions): Promise<BuildEdgeReport> {
  const now = o.now ?? (() => Date.now());
  const log = o.log ?? ((l: string) => console.log(l));
  const rest = o.rest;
  const dryRun = !!o.dryRun;
  const migrationsApplied = await applyMigrations(rest, o.migrationsDir ?? join(ROOT, "migrations"), dryRun);
  if (migrationsApplied.length) log(`D1: applied ${migrationsApplied.join(", ")}`);

  rmSync(o.workDir, { recursive: true, force: true });
  mkdirSync(o.workDir, { recursive: true });
  const dbPath = join(o.workDir, "edge.sqlite");
  let local = sqliteD1(dbPath);
  const tables = localTables(local.raw).filter((t) => t.name !== "_migrations" && !LIVE_TABLES.has(t.name));

  // 2. D1 -> local. `before` is what D1 holds now, for the diff in step 6.
  const before = new Map<string, Row[]>();
  let rowsRead = 0;
  for (const t of tables) {
    const rows = await dumpTable(rest, t.name, t.name === "raw_pulls" ? 20 : 2000);
    rowsRead += rows.length;
    before.set(t.name, rows);
    insertLocal(local.raw, t.name, t.cols, rows);
  }
  const fareCount = (local.raw.prepare("SELECT COUNT(*) AS n FROM fares").get() as { n: number }).n;
  let seeded = false;
  if (fareCount === 0) {
    const seed = o.seedPath ?? join(ROOT, "data", "antipode.sqlite");
    log(`D1 has no fares yet: seeding from ${seed}`);
    const src = sqliteD1(seed);
    try {
      for (const t of tables) {
        if (EDGE_TABLES.has(t.name)) continue;
        insertLocal(local.raw, t.name, t.cols, src.raw.prepare(`SELECT * FROM "${t.name}"`).all() as Row[]);
      }
    } finally {
      src.raw.close();
    }
    seeded = true;
  }

  // 3. File the Worker's answers.
  const raws = (before.get("raw_pulls") ?? []) as unknown as RawPull[];
  const geo = createGeo();
  const ing = await ingestRawPulls(local, geo, raws);
  log(`ingest: ${ing.pulls} answers, ${ing.ok} ok, ${ing.calls} calls, ${ing.fares} fares${ing.truncated ? `, ${ing.truncated} full pages` : ""}${ing.errors.length ? `, ${ing.errors.length} errors` : ""}`);
  for (const e of ing.errors.slice(0, 5)) log(`  error: ${e}`);
  // 3b. Live answers become fares (Audit 4 C36): asked of D1 itself, never copied (C56). They also say, for free,
  // whether Google's calendar for all of DC counts BWI (3.4): kept in edge_state as metro_has_bwi.
  let metroHasBwi: "yes" | "no" | null = null;
  try {
    const answers = await rest.query<LiveAnswerRow>(LIVE_ANSWERS_SQL, [liveSince(now())]);
    const live = liveFares(answers, geo, now());
    if (live.length) await upsertFares(local, live);
    metroHasBwi = bwiProof(answers);
    log(`live answers: ${answers.length} kept, ${live.length} fares filed${metroHasBwi ? `, metro_has_bwi ${metroHasBwi}` : ""}`);
  } catch (e) {
    log(`live answers skipped: ${(e as Error).message.slice(0, 120)}`);
  }
  local.raw.close();

  // 4. Export (prunes, vacuums and closes its own connection).
  // A failed export still plans the next pulls (Audit 1, 2.4). Failing first would leave the Worker nothing to fetch, for good.
  let exp: Awaited<ReturnType<typeof runExport>> | null = null;
  let exportError: unknown = null;
  try {
    exp = await runExport({ dbPath, outDir: o.outDir, maxCalls: 0, pull: false, now, log });
  } catch (e) {
    exportError = e;
    log(`export failed, planning the next pulls anyway: ${(e as Error).message}`);
  }
  const env = o.env ?? process.env;
  // The nightly's alert steps: errors are logged, never fail the build (continue-on-error in the workflow).
  let alerts: BuildEdgeReport["alerts"];
  try {
    const a = await runAlerts({ dbPath, env, dryRun, now, fetchImpl: o.fetchImpl, log });
    alerts = { delivery: a.delivery, newTonight: a.newTonight, candidates: a.candidates, pinged: a.sent };
  } catch (e) {
    alerts = { error: (e as Error).message.slice(0, 200) };
    log(`alerts failed: ${alerts.error}`);
  }
  let trips: BuildEdgeReport["trips"];
  try {
    const w = await runTripWatch({ dbPath, outDir: o.outDir, tripsDir: o.tripsDir ?? join(ROOT, "trips"), env, dryRun, now, fetchImpl: o.fetchImpl, log, modules: o.tripModules });
    trips = { state: w.state, delivery: w.delivery, trips: w.trips, priced: w.priced, alerts: w.alerts, sent: w.sent, files: w.files };
  } catch (e) {
    trips = { error: (e as Error).message.slice(0, 200) };
    log(`trip watches failed: ${trips.error}`);
  }

  // 5. Plan the rest of today.
  local = sqliteD1(dbPath);
  const t = now();
  const day = utcDay(t);
  const claimedRows = (before.get("pull_queue") ?? []).filter((r) => r.day === day && r.claimed_at);
  const claimed = new Set(claimedRows.map((r) => String(r.job_key)));
  for (const r of raws) if (String(r.pulled_at).slice(0, 10) === day) claimed.add(r.job_key);
  const spent: Partial<Record<EdgePhase, number>> = {};
  for (const r of claimedRows) {
    try {
      const p = jobPhase(JSON.parse(String(r.job_json)) as EdgeJob);
      spent[p] = (spent[p] ?? 0) + 1;
    } catch {
      /* a row this build can't read counts in the day's total (edge_calls) only */
    }
  }
  const plan = await planEdgeQueue(local, geo, t, claimed, { log, spent, refresh: env.DATES_REFRESH === "true", ...o.plan });
  const b = plan.byType;
  log(`plan ${plan.day}: ${plan.used} calls used, ${plan.rows.length} queued (${b.refresh} re-checks, ${b.routes} planner routes, ${b.nondc} non-DC, ${b.hops} hops, ${b.dates} dates, ${b.returns} return legs, ${b.fill} fill)`);

  // 6. Write back.
  const written = { upserts: 0, deletes: 0, statements: 0 };
  const statements: string[] = [];
  for (const tb of localTables(local.raw)) {
    if (EDGE_TABLES.has(tb.name) || LIVE_TABLES.has(tb.name)) continue;
    const after = local.raw.prepare(`SELECT * FROM "${tb.name}"`).all() as Row[];
    const diff = diffTable(tb.name, tb.cols, tb.pk, before.get(tb.name) ?? [], after);
    written.upserts += diff.upserts;
    written.deletes += diff.deletes;
    statements.push(...diff.statements);
  }
  local.raw.close();
  if (ing.maxId) statements.push(`DELETE FROM raw_pulls WHERE id <= ${sqlLiteral(ing.maxId)}`);
  statements.push(`DELETE FROM pull_queue WHERE claimed_at IS NULL OR day < ${sqlLiteral(day)}`);
  statements.push(...insertStatements("pull_queue", ["day", "seq", "job_key", "url", "job_json"], plan.rows as unknown as Row[]));
  statements.push(`INSERT OR REPLACE INTO edge_state (key, value) VALUES ('last_build_at', ${sqlLiteral(String(t))})`);
  // last_build_at moves on a failed export too, because the Worker's hook rule needs it. This one moves only after a good one.
  if (exp) statements.push(`INSERT OR REPLACE INTO edge_state (key, value) VALUES ('last_good_at', ${sqlLiteral(String(t))})`);
  if (metroHasBwi) statements.push(`INSERT OR REPLACE INTO edge_state (key, value) VALUES ('metro_has_bwi', ${sqlLiteral(metroHasBwi)})`);
  written.statements = statements.length;
  if (dryRun) log(`dry run: ${statements.length} statements not sent (${written.upserts} rows to write, ${written.deletes} to delete)`);
  else {
    for (const s of statements) await rest.query(s);
    log(`D1: wrote ${written.upserts} rows, deleted ${written.deletes}, ${statements.length} statements`);
  }

  if (!exp) throw exportError; // Vercel keeps the last good site
  return {
    migrationsApplied,
    seeded,
    rowsRead,
    ingest: { pulls: ing.pulls, ok: ing.ok, calls: ing.calls, fares: ing.fares, truncated: ing.truncated, errors: ing.errors.length },
    export: { files: exp.files, countriesWithFare: exp.stats.countriesWithFare },
    alerts,
    trips,
    plan: { day: plan.day, used: plan.used, budget: plan.budget, queued: plan.rows.length, ...plan.byType },
    written,
    d1Statements: rest.count,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const get = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  (async () => {
    const rest = d1Rest({
      accountId: process.env.CF_ACCOUNT_ID ?? "",
      databaseId: process.env.CF_D1_DATABASE_ID ?? "",
      token: process.env.CF_API_TOKEN ?? "",
    });
    const report = await buildEdge({
      rest,
      outDir: resolve(ROOT, get("--out") ?? "public/api"),
      workDir: resolve(ROOT, ".edge"),
      dryRun: argv.includes("--dry-run"),
    });
    console.log(JSON.stringify({ ok: true, ...report }, null, 2));
  })().catch((e) => {
    console.error(`BUILD-EDGE FAILED: ${(e as Error).message}`);
    process.exit(1);
  });
}
