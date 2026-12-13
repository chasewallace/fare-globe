import { describe, it, expect } from "vitest";
import { applyResult, cityRoutes, DAY_MS, isDue, mergeRoutes, monthsFrom, nextBatch, planDay, priority, reserveRemaining, scheduledRemaining, seedRoutes } from "../src/planner";
import { BUDGET } from "../src/config";
import type { RouteState } from "../src/types";

const NOW = Date.UTC(2026, 11, 13, 9);
const manyRoutes = (n: number) => cityRoutes(Array.from({ length: n }, (_, i) => `C${String(i).padStart(4, "0")}`), []);

describe("seeds", () => {
  it("12 months x (2 outbound + 1 inbound) x {WAS, BWI} + 6 catch-alls; all market us", () => {
    const s = seedRoutes(monthsFrom(NOW, 12));
    expect(s.length).toBe(12 * 3 * 2 + 6);
    // catch-alls: outbound one-way + round trip, inbound one-way, for WAS and BWI
    const catchAlls = s.filter((r) => r.kind.endsWith("catchall")).map((r) => `${r.key}:${r.oneWay}`).sort();
    expect(catchAlls).toEqual([
      "in_catchall:BWI:true", "in_catchall:WAS:true", "out_catchall:BWI:rt:false", "out_catchall:BWI:true", "out_catchall:WAS:rt:false", "out_catchall:WAS:true",
    ]);
    expect(new Set(s.map((r) => r.origin ?? r.destination))).toEqual(new Set(["WAS", "BWI"]));
    expect(s.every((r) => r.market === "us")).toBe(true);
    expect(monthsFrom(NOW, 2)).toEqual(["2026-12", "2027-01"]);
  });
});

describe("budget + batching", () => {
  it("planDay never queues more than the 850 scheduled budget", () => {
    const routes = [...seedRoutes(monthsFrom(NOW, 12)), ...manyRoutes(2000)];
    expect(planDay(routes, NOW, { scheduled: 0, reserve: 0 }).length).toBe(BUDGET.dailyScheduled);
    expect(planDay(routes, NOW, { scheduled: 800, reserve: 0 }).length).toBe(50);
    expect(planDay(routes, NOW, { scheduled: 850, reserve: 0 }).length).toBe(0);
    expect(planDay(routes, NOW, { scheduled: 2000, reserve: 0 }).length).toBe(0);
  });

  it("reserve is separate: scheduled planning ignores reserve use; reserve caps at 50", () => {
    const routes = manyRoutes(1000);
    expect(planDay(routes, NOW, { scheduled: 0, reserve: 50 }).length).toBe(850);
    expect(reserveRemaining({ scheduled: 0, reserve: 49 })).toBe(1);
    expect(reserveRemaining({ scheduled: 850, reserve: 50 })).toBe(0);
  });

  it("batches are <= 40, walk the queue once via the cursor, and stop at the budget", () => {
    const queue = planDay(manyRoutes(1000), NOW, { scheduled: 0, reserve: 0 });
    const ledger = { scheduled: 0, reserve: 0 };
    let cursor = 0;
    const seen: string[] = [];
    let invocations = 0;
    for (;;) {
      const b = nextBatch(queue, cursor, ledger);
      expect(b.keys.length).toBeLessThanOrEqual(40);
      seen.push(...b.keys);
      ledger.scheduled += b.keys.length; // each key = 1 request
      cursor = b.cursor;
      invocations++;
      if (b.done || b.keys.length === 0) break;
    }
    expect(seen.length).toBe(850);
    expect(new Set(seen).size).toBe(850);
    expect(ledger.scheduled).toBe(850);
    expect(invocations).toBe(Math.ceil(850 / 40));
    expect(scheduledRemaining(ledger)).toBe(0);
    // a later invocation the same day sends nothing
    expect(nextBatch(queue, cursor, ledger).keys).toEqual([]);
  });

  it("a partly spent ledger shrinks the batch (retries counted elsewhere still respected)", () => {
    const queue = planDay(manyRoutes(100), NOW, { scheduled: 0, reserve: 0 });
    expect(nextBatch(queue, 0, { scheduled: 840, reserve: 0 }).keys.length).toBe(10);
    expect(nextBatch(queue, 0, { scheduled: 840, reserve: 0 }).done).toBe(true);
  });
});

describe("priority", () => {
  it("seeds before routes; never-pulled before fresh; volatile before calm; not-due excluded", () => {
    const [seed] = seedRoutes(["2026-12"]);
    const [fresh, stale, calm, jumpy, later] = manyRoutes(5);
    const routes: RouteState[] = [
      { ...fresh, lastPulled: NOW - 0.5 * DAY_MS },
      { ...stale },
      { ...calm, lastPulled: NOW - 3 * DAY_MS, volatility: 0.5 },
      { ...jumpy, lastPulled: NOW - 3 * DAY_MS, volatility: 3 },
      { ...later, nextDue: NOW + DAY_MS },
      seed,
    ];
    const q = planDay(routes, NOW, { scheduled: 0, reserve: 0 });
    expect(q[0]).toBe(seed.key);
    expect(q[1]).toBe(stale.key);
    expect(q.indexOf(jumpy.key)).toBeLessThan(q.indexOf(calm.key));
    expect(q.indexOf(calm.key)).toBeLessThan(q.indexOf(fresh.key));
    expect(q).not.toContain(later.key);
    expect(priority(routes[3], NOW)).toBeCloseTo(1 * 1 * 3);
  });
});

describe("backoff", () => {
  it("empty results back off 7, 14, 28, 28 days; a non-empty result resets", () => {
    let [r] = manyRoutes(1);
    const gaps: number[] = [];
    let t = NOW;
    for (let i = 0; i < 4; i++) {
      r = applyResult(r, { rows: 0, minPrice: null }, t);
      gaps.push((r.nextDue! - t) / DAY_MS);
      expect(isDue(r, t + 1)).toBe(false);
      t = r.nextDue!;
    }
    expect(gaps).toEqual([7, 14, 28, 28]);
    expect(r.emptyStreak).toBe(4);
    r = applyResult(r, { rows: 5, minPrice: 400 }, t);
    expect(r.emptyStreak).toBe(0);
    expect((r.nextDue! - t) / DAY_MS).toBeLessThanOrEqual(7);
    expect(r.pulls).toBe(5);
  });

  it("volatility rises with price swings and shortens the interval", () => {
    let [r] = manyRoutes(1);
    r = applyResult(r, { rows: 5, minPrice: 400 }, NOW);
    const calm = applyResult(r, { rows: 5, minPrice: 400 }, NOW + DAY_MS);
    const jumpy = applyResult(r, { rows: 5, minPrice: 250 }, NOW + DAY_MS);
    expect(jumpy.volatility).toBeGreaterThan(calm.volatility);
    expect(jumpy.nextDue! - (NOW + DAY_MS)).toBeLessThan(calm.nextDue! - (NOW + DAY_MS));
  });
});

describe("mergeRoutes", () => {
  it("keeps stored state, adds new routes, drops routes no longer desired (e.g. past-month seeds)", () => {
    const old = seedRoutes(["2026-11", "2026-12"]).map((r) => ({ ...r, pulls: 3 }));
    const merged = mergeRoutes(old, seedRoutes(["2026-12", "2027-01"]));
    expect(merged.some((r) => r.month === "2026-11")).toBe(false);
    expect(merged.filter((r) => r.month === "2026-12").every((r) => r.pulls === 3)).toBe(true);
    expect(merged.filter((r) => r.month === "2027-01").every((r) => r.pulls === 0)).toBe(true);
  });
});
