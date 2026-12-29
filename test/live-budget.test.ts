// The search budget (Audit 4, 3.3). Every case runs twice: values bound as numbers, then as text, because
// Cloudflare's HTTP API documents `params` as strings.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { left, nextAt, reserve, settle, slots, type D1, type Who } from "../api/live";
import { fakeD1 } from "../scripts/lib/fake-d1";

const now = Date.UTC(2026, 11, 27, 19, 14), H = 3_600_000, DAY = 24 * H;
describe.each([["numbers", (x: unknown) => x], ["text", String]] as const)("values sent as %s", (_, as) => {
  function fresh() {
    const cf = fakeD1(join(mkdtempSync(join(tmpdir(), "budget-")), "d1.sqlite"));
    cf.db.exec(readFileSync("migrations/0008_live.sql", "utf8"));
    const d1: D1 = (sql, params = []) => cf.rest.query(sql, params.map(as));
    const used = (n: number, who: Who = "tap", ago = 5 * DAY) => cf.db.prepare("INSERT INTO live_spend VALUES (?, ?, ?, 'seed', ?)").run(`${who}${ago}`, now - ago, who, n);
    const go = async (k: number, who: Who = "tap", n = 1, key = (i: number) => `${who}${i}`) => (await Promise.all(Array.from({ length: k }, (_, i) => reserve(d1, who, key(i), n, now)))).filter(Boolean).length;
    const total = async () => (await slots(d1, now)).reduce((t, r) => t + r.n, 0);
    return { d1, used, go, total };
  }
  it("235 used, 40 different taps at once: 5 go, never past 240", async () => { const b = fresh(); b.used(235); expect([await b.go(40), await b.total()]).toEqual([5, 240]); });
  it("12 used today, 40 at once: 8 go", async () => { const b = fresh(); b.used(12, "tap", 2 * H); expect(await b.go(40)).toBe(8); });
  it("the same search 40 times at once: 1 goes", async () => expect(await fresh().go(40, "tap", 1, () => "same")).toBe(1));
  it("a 4-search grid goes whole or not at all", async () => { const b = fresh(); b.used(238); expect([await b.go(1, "tap", 4), await b.go(1, "tap", 2, () => "trip"), await b.total()]).toEqual([0, 1, 240]); });
  it("trains stop at 3 a day, the build at 5, and taps still go", async () => { const b = fresh(); expect([await b.go(10, "rail"), await b.go(10, "build"), await b.go(1)]).toEqual([3, 5, 1]); });
  it("searches from 31 days ago no longer count, and a minute less still does", async () => {
    const free = fresh(); free.used(240, "tap", 31 * DAY + 1000); const full = fresh(); full.used(240, "tap", 31 * DAY - 60_000);
    expect([await free.go(1), await full.go(1)]).toEqual([1, 0]);
  });
  it("a failed search gives its slot back, twice does no harm", async () => { const b = fresh(), id = (await reserve(b.d1, "tap", "two tickets", 2, now))!; await settle(b.d1, id, 1); await settle(b.d1, id, 1); expect(await b.total()).toBe(1); await settle(b.d1, id, 0); expect(await b.total()).toBe(0); });
  it("says how many are left and when the next one fits", async () => {
    const day = fresh(); day.used(20, "tap", 2 * H); const a = await slots(day.d1, now);
    expect([left(a, "tap", now), nextAt(a, "tap", 1, now)]).toEqual([0, now + 22 * H]);
    const month = fresh(); month.used(240, "tap", 13 * DAY); const m = await slots(month.d1, now);
    expect([left(m, "tap", now), new Date(nextAt(m, "tap", 1, now)!).toISOString().slice(0, 10)]).toEqual([0, "2027-01-14"]);
  });
});
it("no database, no search", async () => { await expect(reserve(async () => { throw new Error("D1 is down"); }, "tap", "k", 1)).rejects.toThrow(); });
