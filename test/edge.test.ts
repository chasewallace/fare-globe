// Edge pulls (docs/edge-pulls.md): the Worker's batch and rebuild rules, the build's ingest and plan, the D1 REST
// writer, and two builds end to end against a fake D1 (node:sqlite behind a fake Cloudflare API). No network.
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { buildEdge } from "../scripts/build-edge";
import { d1Rest, deleteStatements, diffTable, insertStatements, MAX_SQL, splitStatements, sqlLiteral } from "../scripts/lib/d1-rest";
import { BUDGET, EDGE } from "../src/config";
import { getLedger, loadRoutes } from "../src/db";
import { ingestRawPulls, type RawPull } from "../src/edge/ingest";
import { jobUrl, type EdgeJob } from "../src/edge/jobs";
import { nonDcNeedsToday, planEdgeQueue } from "../src/edge/plan";
import { loadNonDcCells, nonDcKey } from "../src/nondc";
import { callsThisRun, edgeCalls, getState, hookDecision, maybeRebuild, runEdgeBatch, safeUrl, setState } from "../src/edge/pull";
import { createGeo } from "../src/geo";
import { loadCells } from "../src/search";
import type { RouteState } from "../src/types";
import { onCron, BACKSTOP_CRON } from "../src/worker";
import { sqliteD1 } from "./helpers/sqlite-d1";

const geo = createGeo();
const TOKEN = "FAKE_edge_token_not_real_zzz";
const HOOK = "https://api.vercel.com/v1/integrations/deploy/prj_fake/abc";
const NOW = Date.parse("2026-12-14T03:00:00Z");
const DAY = "2026-12-14";
const tmp = mkdtempSync(join(tmpdir(), "edge-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A Travelpayouts-shaped answer for any URL: two fares on the asked route (LIS when no destination is given). */
function tpBody(url: string) {
  const u = new URL(url);
  const q = (k: string) => u.searchParams.get(k);
  const origin = q("origin") ?? "LIS";
  const dest = q("destination") ?? "LIS";
  const rt = q("one_way") === "false";
  if (u.pathname.includes("prices_for_dates")) {
    return {
      success: true, currency: "usd",
      data: [480, 520].map((price, i) => ({
        origin, destination: dest, origin_airport: origin, destination_airport: dest, price, airline: "TP", transfers: 1,
        departure_at: `2027-02-1${i}T10:00:00-05:00`, return_at: rt ? `2027-02-2${i}T10:00:00+00:00` : undefined, duration_to: 480,
        link: "/search/WAS1002LIS1?t=x&search_date=13122026",
      })),
    };
  }
  return {
    success: true, currency: "usd",
    data: [{ origin, destination: dest, value: 455, depart_date: "2027-02-12", return_date: rt ? "2027-02-22" : undefined, number_of_changes: 1, found_at: "2026-12-13T20:00:00Z" }],
  };
}

function fakeTp(opts: { status?: (url: string, n: number) => number } = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const status = opts.status?.(url, calls.length) ?? 200;
    if (url.startsWith("https://api.vercel.com/")) return new Response("{}", { status: 201 });
    return new Response(status === 200 ? JSON.stringify(tpBody(url)) : "{}", { status });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const route = (over: Partial<RouteState> = {}): RouteState => ({
  key: "out_seed:WAS:2027-02:ow", kind: "out_seed", origin: "WAS", month: "2027-02", oneWay: true, market: "us",
  value: 1, lastPulled: null, emptyStreak: 0, nextDue: null, volatility: 1, lastMinPrice: null, pulls: 0, ...over,
});

async function queue(d: ReturnType<typeof sqliteD1>, jobs: EdgeJob[], day = DAY) {
  let seq = 0;
  for (const j of jobs) {
    const key = j.type === "route" ? j.route.key : j.cell.key;
    await d.prepare("INSERT INTO pull_queue (day, seq, job_key, url, job_json) VALUES (?,?,?,?,?)").bind(day, seq++, key, jobUrl(j), JSON.stringify(j)).run();
  }
}
const routeJobs = (n: number): EdgeJob[] =>
  Array.from({ length: n }, (_, i) => ({ type: "route", route: route({ key: `in_route:C${i}:WAS`, kind: "in_route", origin: ["LON", "PAR", "ROM", "MAD", "BER"][i % 5], destination: "WAS", month: undefined }) }));

describe("edge pulls: the Worker's share of the day", () => {
  it("spreads what is left of the budget over the runs left today, capped per run", () => {
    expect(callsThisRun(Date.parse(`${DAY}T00:00:00Z`), 0)).toBe(Math.ceil(BUDGET.dailyScheduled / 144)); // 6
    expect(callsThisRun(Date.parse(`${DAY}T23:55:00Z`), 400)).toBe(EDGE.perInvocation); // last run: as many as the cap allows
    expect(callsThisRun(NOW, BUDGET.dailyScheduled)).toBe(0);
    expect(callsThisRun(Date.parse(`${DAY}T23:55:00Z`), BUDGET.dailyScheduled - 3)).toBe(3);
  });

  it("only ever sends Travelpayouts URLs, never one with a token in it", () => {
    expect(safeUrl("https://api.travelpayouts.com/v2/prices/latest?currency=usd", TOKEN)).toBe(true);
    expect(safeUrl("https://evil.example/https://api.travelpayouts.com/", TOKEN)).toBe(false);
    expect(safeUrl("https://api.travelpayouts.com/v2/prices/latest?token=x", TOKEN)).toBe(false);
    expect(safeUrl(`https://api.travelpayouts.com/v2/x?a=${TOKEN}`, TOKEN)).toBe(false);
  });
});

describe("edge pulls: runEdgeBatch", () => {
  it("claims the next queued calls in order, stores each answer as text and counts the calls", async () => {
    const d = sqliteD1();
    await queue(d, routeJobs(20));
    const tp = fakeTp();
    const r = await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW, tp.fetchImpl);
    const n = callsThisRun(NOW, 0);
    expect(r).toMatchObject({ day: DAY, calls: n, stored: n, errors: [] });
    expect(tp.calls.map((c) => c.headers["X-Access-Token"])).toEqual(Array(n).fill(TOKEN));
    for (const c of tp.calls) expect(c.url).not.toContain(TOKEN);
    const raws = d.raw.prepare("SELECT job_key, status, body FROM raw_pulls ORDER BY id").all() as any[];
    expect(raws.map((x) => x.job_key)).toEqual(routeJobs(n).map((j: any) => j.route.key));
    expect(JSON.parse(raws[0].body).data).toHaveLength(2);
    expect(await edgeCalls(d, DAY)).toBe(n);
    const claimed = d.raw.prepare("SELECT COUNT(*) AS n FROM pull_queue WHERE claimed_at IS NOT NULL").get() as any;
    expect(claimed.n).toBe(n);
    // the next run takes the next ones
    await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW + 600_000, tp.fetchImpl);
    const keys = (d.raw.prepare("SELECT job_key FROM raw_pulls ORDER BY id").all() as any[]).map((x) => x.job_key);
    expect(keys).toEqual(routeJobs(2 * n).map((j: any) => j.route.key));
  });

  it("stops at a 429: hands the rest back to the queue and sends nothing for 30 minutes", async () => {
    const d = sqliteD1();
    await queue(d, routeJobs(10));
    const tp = fakeTp({ status: (_u, n) => (n === 2 ? 429 : 200) });
    const r = await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW, tp.fetchImpl);
    expect(r.backedOff).toBe(true);
    expect(r.calls).toBe(2);
    expect(r.stored).toBe(1);
    expect((d.raw.prepare("SELECT COUNT(*) AS n FROM pull_queue WHERE claimed_at IS NOT NULL").get() as any).n).toBe(1);
    expect(Number(await getState(d, "backoff_until"))).toBe(NOW + EDGE.backoffMinutes * 60_000);
    expect((await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW + 10 * 60_000, tp.fetchImpl)).skipped).toBe("backoff");
    expect((await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW + 31 * 60_000, tp.fetchImpl)).stored).toBeGreaterThan(0);
  });

  it("keeps other errors as answers for the build to log, and refuses a URL that is not Travelpayouts", async () => {
    const d = sqliteD1();
    await queue(d, routeJobs(2));
    await d.prepare("INSERT INTO pull_queue (day, seq, job_key, url, job_json) VALUES (?, 0, 'bad', 'https://evil.example/x', '{}')").bind(DAY).run();
    const tp = fakeTp({ status: (u) => (u.includes("origin=PAR") ? 500 : 200) });
    const r = await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW, tp.fetchImpl);
    expect(r.errors).toEqual(["bad: refused URL", "in_route:C1:WAS: HTTP 500"]);
    expect(tp.calls.every((c) => c.url.startsWith("https://api.travelpayouts.com/"))).toBe(true);
    expect((d.raw.prepare("SELECT status FROM raw_pulls ORDER BY id").all() as any[]).map((x) => x.status)).toEqual([200, 500]);
  });

  it("sends nothing without a token, past the day's budget, or with an empty queue", async () => {
    const d = sqliteD1();
    const tp = fakeTp();
    expect((await runEdgeBatch(d, {}, NOW, tp.fetchImpl)).skipped).toBe("no-token");
    expect((await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW, tp.fetchImpl)).skipped).toBe("empty");
    await queue(d, routeJobs(3));
    await d.prepare("INSERT INTO edge_calls (day, calls) VALUES (?, ?)").bind(DAY, BUDGET.dailyScheduled).run();
    expect((await runEdgeBatch(d, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW, tp.fetchImpl)).skipped).toBe("budget");
    expect(tp.calls).toHaveLength(0);
    // yesterday's leftovers are never pulled today
    const d2 = sqliteD1();
    await queue(d2, routeJobs(3), "2026-12-13");
    expect((await runEdgeBatch(d2, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW, tp.fetchImpl)).skipped).toBe("empty");
  });
});

describe("edge pulls: when to ask Vercel for a rebuild", () => {
  async function withRaw(n: number, queued = 5) {
    const d = sqliteD1();
    await queue(d, routeJobs(queued));
    for (let i = 0; i < n; i++) {
      await d.prepare("INSERT INTO raw_pulls (job_key, job_json, url, status, body, pulled_at) VALUES ('k','{}','u',200,'{}',?)").bind(new Date(NOW).toISOString()).run();
    }
    return d;
  }
  it("rebuilds once enough answers wait and 3 hours have passed, at most 6 times a UTC day", async () => {
    expect((await hookDecision(await withRaw(0), NOW)).fire).toBe(false);
    expect((await hookDecision(await withRaw(5), NOW)).fire).toBe(false); // only 5 waiting, queue not done
    const d = await withRaw(EDGE.hook.minPulls);
    expect(await hookDecision(d, NOW)).toEqual({ fire: true, why: `${EDGE.hook.minPulls} answers waiting` });
    await setState(d, "last_hook_at", String(NOW - 2 * 3_600_000));
    expect((await hookDecision(d, NOW)).fire).toBe(false);
    await setState(d, "last_hook_at", String(NOW - 3 * 3_600_000));
    expect((await hookDecision(d, NOW)).fire).toBe(true);
    await setState(d, `hooks:${DAY}`, String(EDGE.hook.maxPerDay));
    expect((await hookDecision(d, NOW)).fire).toBe(false);
  });

  it("rebuilds when the queue is done even with few answers, and the daily backstop plans a new day", async () => {
    const d = await withRaw(3, 2);
    await d.prepare("UPDATE pull_queue SET claimed_at = 'x'").run();
    expect((await hookDecision(d, NOW)).fire).toBe(true);
    const fresh = sqliteD1();
    expect(await hookDecision(fresh, NOW, true)).toEqual({ fire: true, why: "no plan for today yet" });
    expect((await hookDecision(fresh, NOW, false)).fire).toBe(false);
  });

  it("POSTs only a Vercel deploy hook, once, and records it", async () => {
    const d = await withRaw(EDGE.hook.minPulls);
    const tp = fakeTp();
    expect((await maybeRebuild(d, {}, NOW, tp.fetchImpl)).why).toBe("no deploy hook set");
    expect((await maybeRebuild(d, { DEPLOY_HOOK_URL: "https://evil.example/hook" }, NOW, tp.fetchImpl)).sent).toBe(false);
    const r = await maybeRebuild(d, { DEPLOY_HOOK_URL: HOOK }, NOW, tp.fetchImpl);
    expect(r.sent).toBe(true);
    expect(tp.calls.map((c) => c.url)).toEqual([HOOK]);
    expect(await getState(d, `hooks:${DAY}`)).toBe("1");
    expect((await maybeRebuild(d, { DEPLOY_HOOK_URL: HOOK }, NOW + 60_000, tp.fetchImpl)).sent).toBe(false);
  });

  it("the Worker does nothing at all unless EDGE_ENABLED is true", async () => {
    const d = sqliteD1();
    await queue(d, routeJobs(3));
    const tp = fakeTp();
    const env = { DB: d as any, TRAVELPAYOUTS_TOKEN: TOKEN, DEPLOY_HOOK_URL: HOOK };
    expect(await onCron("*/10 * * * *", env, NOW, tp.fetchImpl)).toEqual({ off: true });
    expect(tp.calls).toHaveLength(0);
    const on = (await onCron("*/10 * * * *", { ...env, EDGE_ENABLED: "true" }, NOW, tp.fetchImpl)) as any;
    expect(on.batch.stored).toBe(3);
    const back = (await onCron(BACKSTOP_CRON, { ...env, EDGE_ENABLED: "true" }, NOW, tp.fetchImpl)) as any;
    expect(back.hook).toMatchObject({ fire: true, sent: true });
  });
});

describe("edge pulls: filing the answers (build side)", () => {
  const raw = (id: number, job: EdgeJob, over: Partial<RawPull> = {}): RawPull => ({
    id, job_key: job.type === "route" ? job.route.key : job.cell.key, job_json: JSON.stringify(job), url: jobUrl(job), status: 200,
    body: JSON.stringify(tpBody(jobUrl(job))), pulled_at: new Date(NOW).toISOString(), calls: 1, ...over,
  });

  it("turns a stored answer into fares, route state, history and the call ledger, like the nightly", async () => {
    const d = sqliteD1();
    const seed: EdgeJob = { type: "route", route: route() };
    const cell: EdgeJob = {
      type: "cell",
      cell: { key: "fill:WAS:LIS:-:rt", kind: "fill", origin: "WAS", dest: "LIS", country: "PT", month: "", trip: "rt", lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0 },
    };
    const r = await ingestRawPulls(d, geo, [raw(2, cell), raw(1, seed), raw(3, seed, { status: 500 })]);
    expect(r).toMatchObject({ pulls: 3, ok: 2, calls: 3, fares: 4, maxId: 3, errors: ["out_seed:WAS:2027-02:ow: HTTP 500"] });
    const fares = d.raw.prepare("SELECT origin_city, dest_city, return_date, price_usd, source FROM fares ORDER BY price_usd, return_date").all() as any[];
    expect(fares.map((f) => [f.source, f.price_usd, f.return_date !== ""])).toEqual([["out_seed", 480, false], ["route", 480, true], ["out_seed", 520, false], ["route", 520, true]]);
    const rs = (await loadRoutes(d)).find((x) => x.key === "out_seed:WAS:2027-02:ow")!;
    expect(rs).toMatchObject({ pulls: 1, lastPulled: NOW, lastMinPrice: 480, emptyStreak: 0 });
    expect((await loadCells(d, "fill")).get("fill:WAS:LIS:-:rt")).toMatchObject({ checks: 1, rows: 2, bestPrice: 480 });
    expect((await loadCells(d, "sweep")).get("sweep:WAS:-:2027-02:ow")).toMatchObject({ checks: 1, rows: 2 });
    expect((d.raw.prepare("SELECT checks FROM country_search WHERE country = 'PT'").get() as any).checks).toBe(1);
    expect((await getLedger(d, DAY)).scheduled).toBe(3);
    expect((d.raw.prepare("SELECT COUNT(*) AS n FROM price_history").get() as any).n).toBeGreaterThan(0);
  });

  it("refuses an answer priced in roubles and one that is not JSON", async () => {
    const d = sqliteD1();
    const job: EdgeJob = { type: "route", route: route() };
    const r = await ingestRawPulls(d, geo, [raw(1, job, { body: JSON.stringify({ currency: "rub", data: [] }) }), raw(2, job, { body: "<html>" })]);
    expect(r.ok).toBe(0);
    expect(r.errors).toHaveLength(2);
    expect((d.raw.prepare("SELECT COUNT(*) AS n FROM fares").get() as any).n).toBe(0);
  });
});

describe("edge pulls: the plan (build side)", () => {
  const seedCopy = () => {
    const p = join(tmp, `seed-${Math.random().toString(36).slice(2)}.sqlite`);
    copyFileSync(new URL("../data/antipode.sqlite", import.meta.url), p);
    return p;
  };
  it.skipIf(!existsSync(new URL("../data/antipode.sqlite", import.meta.url)))("queues what is left of today's budget: planner routes, then return legs, then the fill", async () => {
    const d = sqliteD1(seedCopy());
    await d.prepare("INSERT INTO edge_calls (day, calls) VALUES (?, 100)").bind(DAY).run();
    const plan = await planEdgeQueue(d, geo, NOW);
    expect(plan.used).toBe(100);
    expect(plan.budget).toBe(BUDGET.dailyScheduled - 100);
    expect(plan.rows.length).toBeGreaterThan(0);
    expect(plan.rows.length).toBeLessThanOrEqual(plan.budget);
    expect(plan.rows.map((r) => r.seq)).toEqual(plan.rows.map((_, i) => i));
    const types = plan.rows.map((r) => JSON.parse(r.job_json).type);
    expect(types.indexOf("cell") === -1 || types.lastIndexOf("route") < types.indexOf("cell")).toBe(true);
    for (const r of plan.rows) {
      const u = new URL(r.url);
      expect(u.origin).toBe("https://api.travelpayouts.com");
      expect(u.searchParams.get("currency")).toBe("usd");
      expect(u.searchParams.get("market")).toBe("us");
      expect(r.url).not.toMatch(/token/i);
    }
    expect(new Set(plan.rows.map((r) => r.job_key)).size).toBe(plan.rows.length);
    const skip = new Set(plan.rows.slice(0, 3).map((r) => r.job_key));
    const again = await planEdgeQueue(d, geo, NOW, skip);
    for (const k of skip) expect(again.rows.some((r) => r.job_key === k)).toBe(false);
    console.log(`edge plan on the committed snapshot: ${plan.rows.length} calls (${plan.byType.routes} routes, ${plan.byType.returns} returns, ${plan.byType.fill} fill)`);
  });
});

describe("edge pulls: D1 over REST", () => {
  it("writes values as safe SQLite literals", () => {
    expect(sqlLiteral("O'Hare")).toBe("'O''Hare'");
    expect(sqlLiteral("x'); DROP TABLE fares; --")).toBe("'x''); DROP TABLE fares; --'");
    expect(sqlLiteral(null)).toBe("NULL");
    expect(sqlLiteral(12.5)).toBe("12.5");
    expect(() => sqlLiteral(NaN)).toThrow();
    expect(() => sqlLiteral({})).toThrow();
    expect(() => insertStatements("fa res", ["a"], [{ a: 1 }])).toThrow();
  });

  it("splits writes under D1's statement size and round-trips them through SQLite", () => {
    const rows = Array.from({ length: 3000 }, (_, i) => ({ k: `key-${i}`, v: "x".repeat(60) + "'" }));
    const stmts = insertStatements("t", ["k", "v"], rows);
    expect(stmts.length).toBeGreaterThan(1);
    for (const s of stmts) expect(s.length).toBeLessThanOrEqual(MAX_SQL);
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE t (k TEXT PRIMARY KEY, v TEXT)");
    for (const s of stmts) db.exec(s);
    expect((db.prepare("SELECT COUNT(*) AS n FROM t").get() as any).n).toBe(3000);
    for (const s of deleteStatements("t", ["k"], rows.slice(0, 2000).map((r) => [r.k]))) db.exec(s);
    expect((db.prepare("SELECT COUNT(*) AS n FROM t").get() as any).n).toBe(1000);
  });

  it("diffs a table to just the changed, new and removed rows", () => {
    const before = [{ a: 1, b: "x", v: 1 }, { a: 1, b: "y", v: 2 }, { a: 2, b: "x", v: 3 }];
    const after = [{ a: 1, b: "x", v: 1 }, { a: 1, b: "y", v: 9 }, { a: 3, b: "z", v: 4 }];
    const d = diffTable("t", ["a", "b", "v"], ["a", "b"], before, after);
    expect(d).toMatchObject({ upserts: 2, deletes: 1 });
    expect(d.statements[0]).toBe(`DELETE FROM "t" WHERE ("a", "b") IN (VALUES (2, 'x'))`);
  });

  it("drops comment lines when splitting a migration", () => {
    expect(splitStatements("-- a; b\nCREATE TABLE x (a INT, -- one; two\n b TEXT DEFAULT 'x;--y');\n-- c\nCREATE INDEX i ON x (a);\n")).toEqual([
      "CREATE TABLE x (a INT, \n b TEXT DEFAULT 'x;--y')",
      "CREATE INDEX i ON x (a)",
    ]);
    // every migration in the repo splits into statements SQLite accepts, in order
    const db = new DatabaseSync(":memory:");
    for (const f of readdirSync(new URL("../migrations/", import.meta.url)).filter((x) => x.endsWith(".sql")).sort()) {
      for (const st of splitStatements(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"))) db.exec(st);
    }
  });

  it("sends the token only as a header, retries a 429, and cuts the token out of errors", async () => {
    const seen: any[] = [];
    let n = 0;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      n++;
      if (n === 1) return new Response("{}", { status: 429 });
      return new Response(JSON.stringify({ success: false, errors: [{ message: `bad token ${TOKEN}` }] }), { status: 400 });
    }) as unknown as typeof fetch;
    const rest = d1Rest({ accountId: "a".repeat(32), databaseId: "00000000-0000-0000-0000-000000000000", token: TOKEN, fetchImpl, sleep: async () => {} });
    await expect(rest.query("SELECT 1")).rejects.toThrow("bad token [REDACTED]");
    expect(n).toBe(2);
    expect(seen[0].url).toBe(`https://api.cloudflare.com/client/v4/accounts/${"a".repeat(32)}/d1/database/00000000-0000-0000-0000-000000000000/query`);
    expect(seen[0].url).not.toContain(TOKEN);
    expect(seen[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(() => d1Rest({ accountId: "nope", databaseId: "x", token: TOKEN })).toThrow();
  });
});

/** Fake Cloudflare D1 REST API over a SQLite file: runs each posted statement and answers like the real API. */
function fakeD1(path: string) {
  const db = new DatabaseSync(path);
  let statements = 0;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const { sql, params } = JSON.parse(String(init.body));
    statements++;
    try {
      const results = db.prepare(sql).all(...(params ?? []));
      return new Response(JSON.stringify({ success: true, errors: [], result: [{ success: true, results, meta: {} }] }));
    } catch (e) {
      return new Response(JSON.stringify({ success: false, errors: [{ code: 7500, message: (e as Error).message }], result: [] }), { status: 400 });
    }
  }) as unknown as typeof fetch;
  const rest = d1Rest({ accountId: "f".repeat(32), databaseId: "11111111-2222-3333-4444-555555555555", token: "FAKE_cf_token", fetchImpl, sleep: async () => {} });
  return { db, rest, get statements() { return statements; } };
}

describe.skipIf(!existsSync(new URL("../data/antipode.sqlite", import.meta.url)))("edge pulls: two builds and a day of Worker runs, end to end", () => {
  it("seeds D1, plans, the Worker pulls, the next build files the answers and replans", async () => {
    const remotePath = join(tmp, "remote.sqlite");
    const seed = join(tmp, "seed.sqlite");
    copyFileSync(new URL("../data/antipode.sqlite", import.meta.url), seed);
    const cf = fakeD1(remotePath);
    const out1 = join(tmp, "api1");
    const logs: string[] = [];
    const b1 = await buildEdge({ rest: cf.rest, outDir: out1, workDir: join(tmp, "work"), seedPath: seed, now: () => NOW, log: (l) => logs.push(l) });
    expect(b1.seeded).toBe(true);
    expect(b1.migrationsApplied).toContain("0006_edge.sql");
    expect(b1.export.countriesWithFare).toBeGreaterThan(50);
    expect(existsSync(join(out1, "globe.json"))).toBe(true);
    expect(b1.plan.queued).toBeGreaterThan(0);
    const remoteFares = (cf.db.prepare("SELECT COUNT(*) AS n FROM fares").get() as any).n;
    expect(remoteFares).toBeGreaterThan(1000);
    expect((cf.db.prepare("SELECT COUNT(*) AS n FROM pull_queue WHERE day = ?").get(DAY) as any).n).toBe(b1.plan.queued);

    // A rerun with nothing new writes (almost) nothing: only the queue and the build time.
    const again = await buildEdge({ rest: cf.rest, outDir: join(tmp, "api1b"), workDir: join(tmp, "work"), now: () => NOW, log: () => {} });
    expect(again.seeded).toBe(false);
    expect(again.written.upserts).toBeLessThan(50);

    // The Worker, on the same database through the D1 binding, runs every 10 minutes for 3 hours.
    const binding = sqliteD1(remotePath);
    const tp = fakeTp();
    let stored = 0;
    for (let i = 0; i < 18; i++) stored += (await runEdgeBatch(binding, { TRAVELPAYOUTS_TOKEN: TOKEN }, NOW + i * 600_000, tp.fetchImpl)).stored;
    expect(stored).toBeGreaterThan(50);
    expect(tp.calls.length).toBe(stored);
    expect(await edgeCalls(binding, DAY)).toBe(stored);

    const t2 = NOW + 3 * 3_600_000;
    const b2 = await buildEdge({ rest: cf.rest, outDir: join(tmp, "api2"), workDir: join(tmp, "work"), now: () => t2, log: () => {} });
    expect(b2.ingest.pulls).toBe(stored);
    expect(b2.ingest.ok).toBe(stored);
    expect(b2.plan.used).toBe(stored);
    expect((cf.db.prepare("SELECT COUNT(*) AS n FROM raw_pulls").get() as any).n).toBe(0);
    expect((cf.db.prepare("SELECT scheduled FROM call_ledger WHERE day = ?").get(DAY) as any).scheduled).toBe(stored);
    // nothing pulled today is queued again today
    const pulledKeys = new Set((cf.db.prepare("SELECT job_key FROM pull_queue WHERE claimed_at IS NOT NULL").all() as any[]).map((r) => r.job_key));
    const queued = cf.db.prepare("SELECT job_key FROM pull_queue WHERE claimed_at IS NULL").all() as any[];
    for (const q of queued) expect(pulledKeys.has(q.job_key)).toBe(false);
    expect(queued.length + stored).toBeLessThanOrEqual(BUDGET.dailyScheduled);
    // the new answers are in D1 (the fake answers price everything at 455-520, departing Feb 2027)
    expect((cf.db.prepare("SELECT COUNT(*) AS n FROM fares WHERE pulled_at = ?").get(new Date(NOW).toISOString()) as any).n).toBeGreaterThan(0);

    // A dry run reads and builds but writes nothing.
    const snapshot = () => JSON.stringify(cf.db.prepare("SELECT (SELECT COUNT(*) FROM fares) f, (SELECT COUNT(*) FROM pull_queue) q, (SELECT value FROM edge_state WHERE key = 'last_build_at') b").get());
    const was = snapshot();
    await buildEdge({ rest: cf.rest, outDir: join(tmp, "api3"), workDir: join(tmp, "work"), now: () => t2 + 3_600_000, dryRun: true, log: () => {} });
    expect(snapshot()).toBe(was);
    expect(JSON.parse(was).b).toBe(String(t2));
    expect(readFileSync(join(tmp, "api3", "globe.json"), "utf8").length).toBeGreaterThan(100);
    console.log(`edge e2e: build 1 wrote ${b1.written.upserts} rows in ${b1.written.statements} statements; Worker stored ${stored} answers in 3 hours; build 2 filed ${b2.ingest.fares} fares and queued ${b2.plan.queued}`);
  }, 120_000);
});

describe("edge pulls: saved-trip needs and wishlist hops (non-DC)", () => {
  const pairsFile = (enabled: boolean) => {
    const p = join(tmp, `pairs-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(p, JSON.stringify({ enabled, groups: [{ label: "test", cities: ["MAD", "RAK", "WDH"] }] }));
    return p;
  };
  const noTrips = { enabled: false };

  it("gathers the wishlist pairs the nightly would, and nothing when the file is off", async () => {
    const d = sqliteD1();
    const on = await nonDcNeedsToday(d, NOW, { trips: noTrips, extraPairsPath: pairsFile(true), nondc: false });
    expect(on.needs).toHaveLength(6);
    expect(on.needs).toContainEqual({ from: "MAD", to: "RAK" });
    expect(on.cfg.origins).toHaveLength(0);
    const off = await nonDcNeedsToday(d, NOW, { trips: noTrips, extraPairsPath: pairsFile(false), nondc: false });
    expect(off.needs).toHaveLength(0);
  });

  it("queues the pairs after the planner routes and before return legs and fill, under the day's cap", async () => {
    const d = sqliteD1();
    const opts = { trips: noTrips, extraPairsPath: pairsFile(true), nondc: false };
    const plan = await planEdgeQueue(d, geo, NOW, new Set(), opts);
    expect(plan.byType.nondc).toBe(6);
    const jobs = plan.rows.map((r) => JSON.parse(r.job_json) as EdgeJob);
    const nd = plan.rows.filter((_, i) => jobs[i].type === "nondc");
    const first = jobs.findIndex((j) => j.type === "nondc");
    expect(jobs.slice(0, first).every((j) => j.type === "route")).toBe(true);
    expect(jobs.slice(first + 6).every((j) => j.type === "cell")).toBe(true);
    const u = new URL(nd.find((r) => r.job_key === nonDcKey("route", "MAD", "RAK"))!.url);
    expect(u.pathname).toContain("prices_for_dates");
    expect([u.searchParams.get("origin"), u.searchParams.get("destination"), u.searchParams.get("one_way")]).toEqual(["MAD", "RAK", "true"]);
    expect(u.searchParams.get("currency")).toBe("usd");

    // Two already claimed today: not queued again, and counted against the day's non-DC cap.
    const skip = new Set(nd.slice(0, 2).map((r) => r.job_key));
    const again = await planEdgeQueue(d, geo, NOW, skip, opts);
    expect(again.byType.nondc).toBe(4);
    for (const k of skip) expect(again.rows.some((r) => r.job_key === k)).toBe(false);

    const off = await planEdgeQueue(d, geo, NOW, new Set(), { ...opts, extraPairsPath: "" });
    expect(off.byType.nondc).toBe(0);
  });

  it("files a non-DC answer as one-way fares and marks its cell checked, so the next plan skips it", async () => {
    const d = sqliteD1();
    const opts = { trips: noTrips, extraPairsPath: pairsFile(true), nondc: false };
    const plan = await planEdgeQueue(d, geo, NOW, new Set(), opts);
    const row = plan.rows.find((r) => r.job_key === nonDcKey("route", "MAD", "RAK"))!;
    const r = await ingestRawPulls(d, geo, [{
      id: 1, job_key: row.job_key, job_json: row.job_json, url: row.url, status: 200,
      body: JSON.stringify(tpBody(row.url)), pulled_at: new Date(NOW).toISOString(), calls: 1,
    }]);
    expect(r).toMatchObject({ pulls: 1, ok: 1, fares: 2, errors: [] });
    const fares = d.raw.prepare("SELECT origin_city, dest_city, return_date, source FROM fares").all() as any[];
    expect(fares.every((f) => f.source === "nondc" && f.return_date === "")).toBe(true);
    expect((await loadNonDcCells(d)).get(row.job_key)).toMatchObject({ checks: 1, rows: 2, bestPrice: 480 });
    expect((await getLedger(d, DAY)).scheduled).toBe(1);
    const next = await planEdgeQueue(d, geo, NOW + 60_000, new Set(), opts);
    expect(next.rows.some((x) => x.job_key === row.job_key)).toBe(false);
    expect(next.byType.nondc).toBe(5);
  });
});
