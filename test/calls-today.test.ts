// The nightly's per-day call count kept outside git (scripts/calls-today.ts): a rerun after a failed push
// must never spend the day's budget again, and the 900 hard cap must hold whatever the sources say.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { budgetFor, callsToday, ledgerToday, readCarried } from "../scripts/calls-today";
import { BUDGET } from "../src/config";
import { addToLedger } from "../src/db";
import { sqliteD1 } from "../scripts/lib/sqlite-d1";

describe("calls today", () => {
  it("takes the larger of the SQLite ledger and the carried count", () => {
    expect(callsToday(0, 850)).toBe(850); // run 1 pulled, its push failed; run 2 checked out the old SQLite
    expect(callsToday(300, 120)).toBe(300);
    expect(callsToday(Number.NaN, 40)).toBe(40);
  });

  it("budget is 850 minus what today spent, and 0 at or past the cap", () => {
    expect(BUDGET.dailyScheduled).toBe(850);
    expect(BUDGET.hardCap).toBe(900);
    expect(budgetFor(0)).toBe(850);
    expect(budgetFor(300)).toBe(550);
    expect(budgetFor(850)).toBe(0);
    expect(budgetFor(899)).toBe(0);
    expect(budgetFor(5000)).toBe(0);
    // Even a misconfigured daily figure can't go past the hard cap.
    expect(budgetFor(880, { dailyScheduled: 2000, hardCap: 900 })).toBe(20);
  });

  it("a carried count only counts on the UTC day it was written", () => {
    expect(readCarried("2026-12-14 850\n", "2026-12-14")).toBe(850);
    expect(readCarried("2026-12-13 850\n", "2026-12-14")).toBe(0);
    expect(readCarried("garbage", "2026-12-14")).toBe(0);
    expect(readCarried(null, "2026-12-14")).toBe(0);
  });

  it("reads today's ledger from a SQLite file, and 0 when there is none", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "antipode-calls-")), "antipode.sqlite");
    expect(await ledgerToday(path, "2026-12-14")).toBe(0);
    const d = sqliteD1(path);
    await addToLedger(d, "2026-12-14", 412, 0, "2026-12-14T09:10:00Z");
    d.raw.close();
    expect(await ledgerToday(path, "2026-12-14")).toBe(412);
    expect(await ledgerToday(path, "2026-12-15")).toBe(0);
  });
});
