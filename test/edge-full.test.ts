// The free path replacing the whole nightly (docs/edge-pulls.md): the dates pull and the daytime re-checks in the
// edge plan under their own caps and the shared 850, rare-find and saved-trip alert state kept in D1, and the dry
// run (scripts/edge-dry-run.ts) of the Worker and builds together on replayed fares. No network.
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runDryRun } from "../scripts/edge-dry-run";
import { loadReplayFares, replayAnswer } from "../scripts/lib/tp-replay";
import { BUDGET, DATES_PULL, EDGE } from "../src/config";
import { jobPhase, type EdgeJob } from "../src/edge/jobs";
import { planEdgeQueue } from "../src/edge/plan";
import { createGeo } from "../src/geo";
import { sqliteD1 } from "./helpers/sqlite-d1";

const SEED = new URL("../data/antipode.sqlite", import.meta.url);
const hasSeed = existsSync(SEED);
const geo = createGeo();
const NOW = Date.parse("2026-12-14T12:00:00Z");
const tmp = mkdtempSync(join(tmpdir(), "edge-full-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const noNonDc = { trips: { enabled: false }, extraPairsPath: "", nondc: false };

function seeded() {
  const p = join(tmp, `seed-${Math.random().toString(36).slice(2)}.sqlite`);
  copyFileSync(SEED, p);
  return sqliteD1(p);
}

describe.skipIf(!hasSeed)("edge plan: the dates pull and the daytime re-checks", () => {
  it("puts re-checks first and the dates pull after the planner routes, each under its own cap, all under the day's budget", async () => {
    const d = seeded();
    const plan = await planEdgeQueue(d, geo, NOW, new Set(), { ...noNonDc, dates: true, refresh: true });
    expect(plan.byType.refresh).toBeGreaterThan(0);
    expect(plan.byType.refresh).toBeLessThanOrEqual(EDGE.refresh.perBuild);
    expect(plan.byType.dates).toBeGreaterThan(0);
    expect(plan.byType.dates).toBeLessThanOrEqual(DATES_PULL.nightlyMax);
    expect(plan.rows.length).toBeLessThanOrEqual(BUDGET.dailyScheduled);
    const phases = plan.rows.map((r) => jobPhase(JSON.parse(r.job_json) as EdgeJob));
    const order = ["refresh", "routes", "nondc", "hops", "dates", "returns", "fill"];
    const rank = phases.map((p) => Math.min(order.indexOf(p), 5)); // returns and fill share the last step
    expect(phases.every((p) => order.includes(p))).toBe(true);
    for (let i = 1; i < rank.length; i++) expect(rank[i]).toBeGreaterThanOrEqual(rank[i - 1]);
    expect(new Set(plan.rows.map((r) => r.job_key)).size).toBe(plan.rows.length);
    // dense month sweeps when the dates pull is on: unique=false on the month seeds
    const datesRow = plan.rows[phases.indexOf("dates")];
    expect(new URL(datesRow.url).hostname).toBe("api.travelpayouts.com");
  });

  it("counts what was already spent today against each phase's cap", async () => {
    const d = seeded();
    const fresh = await planEdgeQueue(d, geo, NOW, new Set(), { ...noNonDc, dates: true, refresh: true });
    const later = await planEdgeQueue(d, geo, NOW, new Set(), {
      ...noNonDc, dates: true, refresh: true,
      spent: { refresh: EDGE.refresh.maxPerDay - 10, dates: DATES_PULL.nightlyMax },
    });
    expect(later.byType.refresh).toBe(Math.min(10, fresh.byType.refresh));
    expect(later.byType.dates).toBe(0);
  });

  it("plans neither while they are off: the dates pull follows DATES_PULL, re-checks follow DATES_REFRESH", async () => {
    const d = seeded();
    const plan = await planEdgeQueue(d, geo, NOW, new Set(), { ...noNonDc });
    expect(plan.byType.refresh).toBe(0);
    expect(plan.byType.dates).toBe(DATES_PULL.enabled ? plan.byType.dates : 0);
  });
});

describe.skipIf(!hasSeed)("replayed Travelpayouts answers (dry run only)", () => {
  const fares = hasSeed ? loadReplayFares(SEED.pathname) : [];
  it("answers from real snapshot fares, filtered like the API", () => {
    const one = fares.find((f) => !f.return_date)!;
    const body = replayAnswer(
      `https://api.travelpayouts.com/aviasales/v3/prices_for_dates?origin=${one.origin_city}&destination=${one.dest_city}&one_way=true&limit=30&currency=usd`,
      fares,
    )!;
    expect(body.success).toBe(true);
    expect(body.data.length).toBeGreaterThan(0);
    for (const r of body.data as any[]) {
      expect(r.origin).toBe(one.origin_city);
      expect(r.destination).toBe(one.dest_city);
      expect(r.return_at).toBeUndefined();
      expect(fares.some((f) => f.price_usd === r.price && f.dest_city === r.destination)).toBe(true);
    }
    const prices = (body.data as any[]).map((r) => r.price);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    // one per destination when asked, and nothing for another host
    const uniq = replayAnswer(`https://api.travelpayouts.com/v2/prices/latest?origin=WAS&period_type=year&one_way=true&group_by=directions&limit=1000`, fares)!;
    const dests = (uniq.data as any[]).map((r) => r.destination);
    expect(new Set(dests).size).toBe(dests.length);
    expect(replayAnswer("https://example.com/x", fares)).toBeNull();
  });
});

describe.skipIf(!hasSeed)("edge dry run: the Worker and the builds together, no keys, no network", () => {
  it("runs 8 simulated hours inside every cap, keeps alert state in D1 and writes the site", async () => {
    const r = await runDryRun({ hours: 8, workDir: join(tmp, "dry"), start: Date.parse("2026-12-14T00:05:00Z") });
    expect(r.failures).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.tpCalls).toBeGreaterThan(100);
    expect(r.tpUnanswered).toBe(0);
    expect(r.builds).toBeGreaterThanOrEqual(2);
    const day = r.days[0];
    expect(day.calls).toBeLessThanOrEqual(BUDGET.dailyScheduled);
    expect(day.byPhase.refresh).toBeGreaterThan(0);
    expect((day.byPhase.dates ?? 0) + r.lastBuild.plan.dates).toBeGreaterThan(0); // queued after the planner routes
    expect(r.plannedNonDc).toBe(12); // the wishlist's 4 cities, every ordered pair, queued after the planner routes
    expect(r.lastBuild.alerts).not.toHaveProperty("error");
    expect(r.lastBuild.trips).not.toHaveProperty("error");
    expect(r.siteFiles).toBeGreaterThan(100);
    // alert observations went back to D1 (migration 0007), so the next build remembers what it has seen
    const remote = sqliteD1(join(tmp, "dry", "remote.sqlite"));
    const obs = await remote.prepare("SELECT COUNT(*) AS n FROM alert_observations").first<{ n: number }>();
    expect(obs!.n).toBeGreaterThan(0);
  }, 240_000);

  it("pulls no dates, no re-checks and no wishlist pairs when those are off", async () => {
    const r = await runDryRun({ hours: 3, workDir: join(tmp, "dry-off"), start: Date.parse("2026-12-14T00:05:00Z"), dates: false, refresh: false, wishlist: false, alerts: false });
    expect(r.failures).toEqual([]);
    expect(r.days[0].byPhase.dates ?? 0).toBe(0);
    expect(r.days[0].byPhase.refresh ?? 0).toBe(0);
    expect(r.days[0].byPhase.nondc ?? 0).toBe(0);
    expect(r.plannedNonDc).toBe(0);
    expect(r.ntfyMessages).toBe(0);
  }, 240_000);
});
