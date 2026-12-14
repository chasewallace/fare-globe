// Edge dry run: the whole free-path pipeline (docs/edge-pulls.md) end to end, with no keys and no network.
//
//   npm run edge:dry-run                    one simulated UTC day, dates pull on, daytime re-checks on
//   npm run edge:dry-run -- --hours 6       a shorter run
//   npm run edge:dry-run -- --no-dates --no-refresh --no-alerts --no-wishlist
//
// What runs is the real code: the Worker's cron handler (src/worker.ts onCron) every 10 minutes plus the
// 00:20 backstop, and the Vercel build (scripts/build-edge.ts) whenever the Worker fires the deploy hook.
// What is fake: D1 (a SQLite file behind a fake Cloudflare API, scripts/lib/fake-d1.ts), Travelpayouts (each URL
// is answered from the real fares in data/antipode.sqlite, scripts/lib/tp-replay.ts), the deploy hook and ntfy
// (captured, never sent). Clock time is simulated, so a day takes a minute or two.
//
// It checks the rules that keep the free path safe and exits 1 if any breaks: no more than 850 calls a UTC day
// (900 hard cap), at most 6 hook builds a day plus the backstop, the token never in a URL, nothing sent anywhere
// but Travelpayouts, the hook and ntfy, each phase under its own daily cap, and the site files written.
// The report goes to stdout and to .edge-dry-run/report.json.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildEdge, type BuildEdgeReport } from "./build-edge";
import { fakeD1 } from "./lib/fake-d1";
import { sqliteD1 } from "./lib/sqlite-d1";
import { loadReplayFares, replayAnswer } from "./lib/tp-replay";
import { BUDGET, DATES_PULL, EDGE, NONDC, TRIPS } from "../src/config";
import { jobPhase, type EdgeJob, type EdgePhase } from "../src/edge/jobs";
import { edgeCalls } from "../src/edge/pull";
import { BACKSTOP_CRON, onCron } from "../src/worker";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const TOKEN = "DRYRUN_fake_travelpayouts_token";
const HOOK = "https://api.vercel.com/v1/integrations/deploy/prj_dryrun/fake";
const TICK = 10 * 60_000;

export interface DryRunOptions {
  hours?: number;
  /** simulated start (ms); default 00:05 UTC on the day after the seed's newest pull */
  start?: number;
  dates?: boolean;
  refresh?: boolean;
  alerts?: boolean;
  /** pull the wishlist hop pairs of data/extra-pairs.json as if they were switched on (default true) */
  wishlist?: boolean;
  seedPath?: string;
  workDir?: string;
  log?: (l: string) => void;
}

export interface DayStats {
  day: string;
  calls: number;
  byPhase: Partial<Record<EdgePhase, number>>;
  hookBuilds: number;
  backstopBuilds: number;
}

export interface DryRunReport {
  ok: boolean;
  failures: string[];
  start: string;
  hours: number;
  settings: { dates: boolean; refresh: boolean; alerts: boolean; wishlist: boolean };
  replayFares: number;
  workerRuns: number;
  tpCalls: number;
  tpUnanswered: number;
  builds: number;
  days: DayStats[];
  lastBuild: Pick<BuildEdgeReport, "ingest" | "export" | "alerts" | "trips" | "plan">;
  ntfyMessages: number;
  /** the most wishlist and saved-trip calls any one build queued */
  plannedNonDc: number;
  siteFiles: number;
  tripFiles: number;
}

const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function runDryRun(o: DryRunOptions = {}): Promise<DryRunReport> {
  const log = o.log ?? (() => {});
  const hours = o.hours ?? 24;
  const dates = o.dates ?? true;
  const refresh = o.refresh ?? true;
  const alerts = o.alerts ?? true;
  const wishlist = o.wishlist ?? true;
  const work = o.workDir ?? join(ROOT, ".edge-dry-run");
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const seed = join(work, "seed.sqlite");
  copyFileSync(o.seedPath ?? join(ROOT, "data", "antipode.sqlite"), seed);
  const replay = loadReplayFares(seed);
  // The wishlist pairs, switched on for the run only (the repo file stays as it is).
  let extraPairsPath = "";
  if (wishlist) {
    const pairs = JSON.parse(readFileSync(join(ROOT, "data", "extra-pairs.json"), "utf8"));
    extraPairsPath = join(work, "extra-pairs.json");
    writeFileSync(extraPairsPath, JSON.stringify({ ...pairs, enabled: true }));
  }
  const newestPull = replay.length ? Math.max(...replay.map((f) => Date.parse(f.found_at) || 0)) : Date.now();
  const start = o.start ?? Date.parse(`${dayOf(newestPull + 86_400_000)}T00:05:00Z`);

  const cf = fakeD1(join(work, "remote.sqlite"));
  const failures: string[] = [];
  const fail = (m: string) => {
    if (!failures.includes(m)) failures.push(m);
  };

  // What the builds may send: ntfy only (captured).
  let ntfyMessages = 0;
  const buildFetch = (async (url: string) => {
    const host = new URL(url).hostname;
    if (host === "ntfy.sh") {
      ntfyMessages++;
      return new Response("{}", { status: 200 });
    }
    fail(`a build tried to reach ${host}`);
    throw new Error(`dry run: no network (${host})`);
  }) as unknown as typeof fetch;
  const env = { DATES_REFRESH: refresh ? "true" : "false", ALERTS_ENABLED: alerts ? "true" : "false", NTFY_TOPIC: alerts ? "antipode-dry-run-not-real" : "" };

  const outDir = join(work, "api");
  let builds = 0;
  let last: BuildEdgeReport | null = null;
  let plannedNonDc = 0;
  const build = async (t: number, seedIt = false) => {
    builds++;
    last = await buildEdge({
      rest: cf.rest, outDir, workDir: join(work, "build"), seedPath: seedIt ? seed : undefined, now: () => t, log, env,
      fetchImpl: buildFetch, plan: { dates, extraPairsPath },
    });
    plannedNonDc = Math.max(plannedNonDc, last.plan.nondc);
    log(`build ${builds} at ${new Date(t).toISOString()}: filed ${last.ingest.fares} fares from ${last.ingest.pulls} answers, queued ${last.plan.queued}`);
    return last;
  };

  // What the Worker may send: Travelpayouts (replayed) and the deploy hook (captured).
  let tpCalls = 0;
  let tpUnanswered = 0;
  let hookFired = false;
  const workerFetch = (async (url: string, init?: RequestInit) => {
    if (url.includes(TOKEN)) fail("the Travelpayouts token appeared in a URL");
    if (url.startsWith(HOOK)) {
      hookFired = true;
      return new Response("{}", { status: 201 });
    }
    const host = new URL(url).hostname;
    if (host !== "api.travelpayouts.com") {
      fail(`the Worker tried to reach ${host}`);
      throw new Error(`dry run: no network (${host})`);
    }
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (headers["X-Access-Token"] !== TOKEN && headers["x-access-token"] !== TOKEN) fail("a Travelpayouts call went without the token header");
    tpCalls++;
    const body = replayAnswer(url, replay);
    if (!body) tpUnanswered++;
    return new Response(JSON.stringify(body ?? { success: false, error: "not replayable" }), { status: body ? 200 : 400 });
  }) as unknown as typeof fetch;

  const binding = sqliteD1(join(work, "remote.sqlite"));
  const workerEnv = { DB: binding as any, EDGE_ENABLED: "true", TRAVELPAYOUTS_TOKEN: TOKEN, DEPLOY_HOOK_URL: HOOK };
  const days = new Map<string, DayStats>();
  const stats = (t: number) => {
    const d = dayOf(t);
    if (!days.has(d)) days.set(d, { day: d, calls: 0, byPhase: {}, hookBuilds: 0, backstopBuilds: 0 });
    return days.get(d)!;
  };
  const countPhases = async (t: number) => {
    const s = stats(t);
    s.calls = await edgeCalls(binding, s.day);
    const rows = (cf.db.prepare("SELECT job_json FROM pull_queue WHERE day = ? AND claimed_at IS NOT NULL").all(s.day) as { job_json: string }[]);
    const by: Partial<Record<EdgePhase, number>> = {};
    for (const r of rows) {
      const p = jobPhase(JSON.parse(r.job_json) as EdgeJob);
      by[p] = (by[p] ?? 0) + 1;
    }
    for (const [k, v] of Object.entries(by)) s.byPhase[k as EdgePhase] = Math.max(s.byPhase[k as EdgePhase] ?? 0, v);
  };

  // Chase's first deploy: seeds D1 and plans the first queue.
  await build(start, true);
  let workerRuns = 0;
  const end = start + hours * 3_600_000;
  for (let t = Math.ceil(start / TICK) * TICK; t < end; t += TICK) {
    const hhmm = new Date(t).toISOString().slice(11, 16);
    for (const cron of hhmm === "00:20" ? ["*/10 * * * *", BACKSTOP_CRON] : ["*/10 * * * *"]) {
      hookFired = false;
      await onCron(cron, workerEnv, t, workerFetch);
      workerRuns++;
      await countPhases(t);
      if (hookFired) {
        const s = stats(t);
        if (cron === BACKSTOP_CRON) s.backstopBuilds++;
        else s.hookBuilds++;
        await build(t + 2 * 60_000); // Vercel starts the build a minute or two after the hook
      }
    }
  }

  // The rules.
  for (const s of days.values()) {
    if (s.calls > BUDGET.dailyScheduled) fail(`${s.day}: ${s.calls} calls, over the ${BUDGET.dailyScheduled} a day`);
    if (s.calls > BUDGET.hardCap) fail(`${s.day}: over the hard cap`);
    if (s.hookBuilds > EDGE.hook.maxPerDay) fail(`${s.day}: ${s.hookBuilds} hook builds, over ${EDGE.hook.maxPerDay}`);
    if ((s.byPhase.refresh ?? 0) > EDGE.refresh.maxPerDay) fail(`${s.day}: ${s.byPhase.refresh} re-checks, over ${EDGE.refresh.maxPerDay}`);
    if ((s.byPhase.dates ?? 0) > DATES_PULL.nightlyMax) fail(`${s.day}: ${s.byPhase.dates} dates calls, over ${DATES_PULL.nightlyMax}`);
    if ((s.byPhase.nondc ?? 0) > Math.max(NONDC.nightlyMax, TRIPS.nightlyMax)) fail(`${s.day}: too many non-DC calls`);
    if (!dates && s.byPhase.dates) fail(`${s.day}: dates calls with the dates pull off`);
    if (!refresh && s.byPhase.refresh) fail(`${s.day}: re-checks with DATES_REFRESH off`);
  }
  const wishlistPairs = plannedNonDc + Math.max(0, ...[...days.values()].map((s) => s.byPhase.nondc ?? 0));
  if (wishlist && !wishlistPairs) fail("the wishlist pairs were never queued");
  if (!tpCalls) fail("the Worker made no Travelpayouts calls");
  if (builds < 2) fail("no build after the first: the hook never fired");
  const lastBuild = last as BuildEdgeReport | null;
  if (lastBuild && "error" in lastBuild.alerts) fail(`alerts failed: ${lastBuild.alerts.error}`);
  if (lastBuild && "error" in lastBuild.trips) fail(`trip watches failed: ${lastBuild.trips.error}`);
  const siteFiles = existsSync(outDir) ? readdirSync(outDir, { recursive: true }).length : 0;
  if (!existsSync(join(outDir, "globe.json"))) fail("no globe.json written");
  const tripFiles = existsSync(join(outDir, "trips")) ? readdirSync(join(outDir, "trips")).length : 0;

  const report: DryRunReport = {
    ok: failures.length === 0,
    failures,
    start: new Date(start).toISOString(),
    hours,
    settings: { dates, refresh, alerts, wishlist },
    replayFares: replay.length,
    workerRuns,
    tpCalls,
    tpUnanswered,
    builds,
    days: [...days.values()],
    lastBuild: lastBuild
      ? { ingest: lastBuild.ingest, export: lastBuild.export, alerts: lastBuild.alerts, trips: lastBuild.trips, plan: lastBuild.plan }
      : ({} as DryRunReport["lastBuild"]),
    ntfyMessages,
    plannedNonDc,
    siteFiles,
    tripFiles,
  };
  writeFileSync(join(work, "report.json"), JSON.stringify(report, null, 2) + "\n");
  cf.db.close();
  return report;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const get = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const quiet = argv.includes("--quiet");
  runDryRun({
    hours: get("--hours") ? Number(get("--hours")) : undefined,
    dates: !argv.includes("--no-dates"),
    refresh: !argv.includes("--no-refresh"),
    alerts: !argv.includes("--no-alerts"),
    wishlist: !argv.includes("--no-wishlist"),
    log: quiet ? () => {} : (l) => console.error(l),
  })
    .then((r) => {
      console.log(JSON.stringify(r, null, 2));
      if (!r.ok) {
        console.error(`EDGE DRY RUN FAILED:\n- ${r.failures.join("\n- ")}`);
        process.exit(1);
      }
      console.error(`edge dry run OK: ${r.workerRuns} Worker runs, ${r.tpCalls} replayed calls, ${r.builds} builds, ${r.days.map((d) => `${d.day} ${d.calls} calls`).join(", ")}`);
    })
    .catch((e) => {
      console.error(`EDGE DRY RUN FAILED: ${(e as Error).message}`);
      process.exit(1);
    });
}
