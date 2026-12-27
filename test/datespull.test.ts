import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseArgs, runExport } from "../scripts/export-snapshot";
import { DATES_PULL } from "../src/config";
import { datesTargets, isDatesDue, planDates, targetCells, type DatesTarget } from "../src/datespull";
import { requestFor } from "../src/fetchers";
import { createGeo } from "../src/geo";
import { DAY_MS } from "../src/planner";
import type { Cell } from "../src/search";
import type { Fare } from "../src/types";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { syntheticApi } from "./helpers/synthetic-api";

const geo = createGeo();
const NOW = Date.parse("2026-12-13T09:00:00Z");
const HOUR = 3_600_000;
const TOKEN = "FAKE_test_token_not_real_zzz";

const fare = (o: string, d: string, price: number, ret: string | null = null): Fare => ({
  originCity: o, destCity: d, departDate: "2027-02-01", returnDate: ret, airline: "AA", stops: 1, market: "us", priceUsd: price,
  foundAt: "2026-12-12T00:00:00Z", pulledAt: "2026-12-12T00:00:00Z", source: "out_seed",
});

describe("datesTargets", () => {
  it("ranks countries by their cheapest DC fare (round trip, else twice the one-way out) and keeps their busiest cities", () => {
    const t = datesTargets([
      fare("WAS", "LIS", 600, "2027-02-10"),
      fare("WAS", "OPO", 280), // 2 x 280 = 560 < 600: Portugal ranks on the one-way
      fare("WAS", "OPO", 300),
      fare("OPO", "WAS", 310), // inbound counts for the city, not for the rank
      fare("BWI", "TYO", 900, "2027-02-10"),
      fare("WAS", "TYO", 950, "2027-02-11"),
      fare("WAS", "OSA", 990, "2027-02-11"),
      fare("WAS", "NYC", 90, "2027-02-03"), // domestic: never a target
      fare("LON", "LIS", 80), // not DC: ignored
    ], geo, 2);
    expect(t.map((x) => x.cc)).toEqual(["PT", "JP"]);
    expect(t[0]).toMatchObject({ cc: "PT", rank: 560, cities: ["OPO", "LIS"] });
    expect(t[1].cities).toEqual(["TYO", "OSA"]);
    expect([...t[1].bwi]).toEqual(["TYO"]);
  });

  it("caps the cities per country", () => {
    const t = datesTargets([fare("WAS", "TYO", 900, "2027-02-10"), fare("WAS", "OSA", 950, "2027-02-10")], geo, 1);
    // one fare each: ties break by city code
    expect(t[0].cities).toEqual(["OSA"]);
  });
});

describe("targetCells", () => {
  it("asks the round trip, the one-way home, the one-way out, and BWI only where a BWI fare was seen", () => {
    const t: DatesTarget = { cc: "JP", rank: 900, cities: ["TYO", "OSA"], bwi: new Set(["TYO"]) };
    expect(targetCells(t).map((c) => `${c.origin}>${c.dest}:${c.trip}`)).toEqual([
      "WAS>TYO:rt", "TYO>WAS:ow", "WAS>TYO:ow", "BWI>TYO:rt",
      "WAS>OSA:rt", "OSA>WAS:ow", "WAS>OSA:ow",
    ]);
    const keys = targetCells(t).map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(targetCells(t).every((c) => c.kind === "dates" && c.country === "JP" && c.month === "")).toBe(true);
  });
});

describe("isDatesDue / planDates", () => {
  const base = targetCells({ cc: "JP", rank: 900, cities: ["TYO"], bwi: new Set() })[0];
  const asked = (over: Partial<Cell>): Cell => ({ ...base, lastChecked: NOW, checks: 1, ...over });

  it("re-asks a cell with rows after recheckHours (refreshHours on a refresh run), an empty one after recheckEmptyDays", () => {
    const night = { refresh: false };
    const day = { refresh: true };
    expect(isDatesDue(undefined, NOW, night)).toBe(true);
    expect(isDatesDue({ ...base }, NOW, night)).toBe(true);
    const full = asked({ rows: 4 });
    expect(isDatesDue(full, NOW + (DATES_PULL.recheckHours - 1) * HOUR, night)).toBe(false);
    expect(isDatesDue(full, NOW + DATES_PULL.recheckHours * HOUR, night)).toBe(true);
    expect(isDatesDue(full, NOW + (DATES_PULL.refreshHours - 1) * HOUR, day)).toBe(false);
    expect(isDatesDue(full, NOW + DATES_PULL.refreshHours * HOUR, day)).toBe(true);
    const empty = asked({ rows: 0 });
    expect(isDatesDue(empty, NOW + (DATES_PULL.recheckEmptyDays * DAY_MS) - HOUR, day)).toBe(false);
    expect(isDatesDue(empty, NOW + DATES_PULL.recheckEmptyDays * DAY_MS, night)).toBe(true);
  });

  const targets: DatesTarget[] = Array.from({ length: 40 }, (_, i) => ({
    cc: `C${String(i).padStart(2, "0")}`, rank: 100 + i, cities: [`A${String(i).padStart(2, "0")}`, `B${String(i).padStart(2, "0")}`], bwi: new Set<string>(),
  }));

  it("round-robins one cell per country per round, cheapest country first, within the budget", () => {
    const plan = planDates(targets, new Map(), NOW, 50, { refresh: false });
    expect(plan.length).toBe(50);
    // round 1: the first cell (round trip out) of each of the 40 countries, in price order
    expect(plan.slice(0, 40).map((c) => c.country)).toEqual(targets.map((t) => t.cc));
    expect(plan.slice(0, 40).every((c) => c.trip === "rt" && c.origin === "WAS")).toBe(true);
    // round 2 starts again at the cheapest country with its leg home
    expect(plan[40]).toMatchObject({ country: "C00", origin: "A00", dest: "WAS", trip: "ow" });
    expect(planDates(targets, new Map(), NOW, 10_000, { refresh: false }).length).toBe(40 * 2 * 3);
  });

  it("a refresh run only looks at the cheapest refreshTop countries and skips cells checked within refreshHours", () => {
    const all = planDates(targets, new Map(), NOW, 10_000, { refresh: true });
    expect(new Set(all.map((c) => c.country)).size).toBe(Math.min(DATES_PULL.refreshTop, targets.length));
    const stored = new Map(all.map((c) => [c.key, { ...c, lastChecked: NOW, checks: 1, rows: 3 }] as const));
    expect(planDates(targets, stored, NOW + HOUR, 10_000, { refresh: true }).length).toBe(0);
    expect(planDates(targets, stored, NOW + DATES_PULL.refreshHours * HOUR, 10_000, { refresh: true }).length).toBe(all.length);
  });
});

describe("dense sweep", () => {
  it("asks the outbound sweep for every cached date (unique=false) only when asked to", () => {
    const r = { kind: "out_seed", origin: "WAS", month: "2027-01", oneWay: false, market: "us" } as const;
    expect(requestFor(r as never, { dense: false }).params.unique).toBe(true);
    expect(requestFor(r as never, { dense: true }).params.unique).toBe(false);
    // default follows DATES_PULL (off by default)
    expect(requestFor(r as never).params.unique).toBe(!(DATES_PULL.enabled && DATES_PULL.denseSweep));
  });
});

describe("flags and arguments", () => {
  it("is off by default", () => {
    expect(DATES_PULL.enabled).toBe(false);
    const a = parseArgs([]);
    expect(a.dates).toBe(false);
    expect(a.refresh).toBe(false);
  });

  it("--dates and --refresh turn their parts on; --no-dates wins", () => {
    expect(parseArgs(["--dates"]).dates).toBe(true);
    expect(parseArgs(["--refresh"])).toMatchObject({ refresh: true, dates: true });
    expect(parseArgs(["--dates", "--no-dates"]).dates).toBe(false);
  });
});

describe("runExport with the dates phase", () => {
  it("nightly: dense sweep, then per-route calendars for countries with fares, inside the call cap", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-dates-"));
    const db = join(dir, "a.sqlite");
    const out = join(dir, "api");
    const api = syntheticApi();
    const r = await runExport({ dbPath: db, outDir: out, maxCalls: 850, pull: true, dates: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} });
    expect(r.calls).toBe(api.urls.length);
    expect(r.calls).toBeLessThanOrEqual(850);
    expect(r.dates).toBeDefined();
    expect(r.dates!.refresh).toBe(false);
    expect(r.dates!.requests).toBeGreaterThan(0);
    expect(r.dates!.requests).toBeLessThanOrEqual(DATES_PULL.nightlyMax);
    // the outbound sweep asked for every cached date
    const sweeps = api.urls.filter((u) => u.pathname === "/aviasales/v3/prices_for_dates" && !u.searchParams.get("destination") && u.searchParams.get("departure_at"));
    expect(sweeps.length).toBeGreaterThan(0);
    expect(sweeps.every((u) => u.searchParams.get("unique") === "false")).toBe(true);
    // Argentina (BUE) had fares after the sweep, so its calendar was asked
    expect(api.urls.some((u) => u.searchParams.get("origin") === "WAS" && u.searchParams.get("destination") === "BUE" && !u.searchParams.get("departure_at"))).toBe(true);
    const raw = sqliteD1(db).raw;
    expect((raw.prepare("SELECT count(*) n FROM search_cells WHERE kind = 'dates'").get() as any).n).toBe(r.dates!.cells);
    expect(raw.prepare("SELECT country, checks FROM search_cells WHERE cell_key = 'dates:WAS:BUE:-:rt'").get()).toMatchObject({ country: "AR", checks: 1 });
    expect((raw.prepare("SELECT scheduled FROM call_ledger WHERE day = '2026-12-13'").get() as any).scheduled).toBe(r.calls);
    raw.close();
  });

  it("refresh: only the dates phase, at most refreshMax calls, sharing the day's ledger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-dates-"));
    const db = join(dir, "a.sqlite");
    const out = join(dir, "api");
    const api = syntheticApi();
    const night = await runExport({ dbPath: db, outDir: out, maxCalls: 400, pull: true, dates: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} });
    // an hour later nothing is due yet (rows: refreshHours; empty: recheckEmptyDays)
    const api2 = syntheticApi();
    const soon = await runExport({ dbPath: db, outDir: out, maxCalls: 60, pull: true, refresh: true, token: TOKEN, fetchImpl: api2.fetchImpl, clientClock: api2.clientClock, now: () => NOW + HOUR, log: () => {} });
    expect(soon.callsByPhase).toMatchObject({ sweep: 0, legs: 0, returns: 0, fill: 0 });
    expect(soon.calls).toBe(api2.urls.length);
    const asked = api2.urls.length;
    // a week on, the cells are due again: still only per-route calendars, within refreshMax. Every fare from the
    // night is now over 7 days old and these cells bring back too little for a trip, so that build fails and the
    // last good site stays up (Audit 4 C16, C27); the pull itself still ran and was logged.
    const api3 = syntheticApi({ searchedOn: new Date(NOW + (DATES_PULL.recheckEmptyDays - 1) * DAY_MS).toISOString().slice(0, 10) });
    const lines: string[] = [];
    await expect(runExport({ dbPath: db, outDir: out, maxCalls: 60, pull: true, refresh: true, token: TOKEN, fetchImpl: api3.fetchImpl, clientClock: api3.clientClock, now: () => NOW + DATES_PULL.recheckEmptyDays * DAY_MS, log: (l) => lines.push(l) })).rejects.toThrow(/zero countries/);
    expect(api3.urls.length).toBeGreaterThan(0);
    expect(api3.urls.length).toBeLessThanOrEqual(DATES_PULL.refreshMax);
    expect(lines.some((l) => l.startsWith("dates (refresh):"))).toBe(true);
    expect(api3.urls.every((u) => u.pathname === "/aviasales/v3/prices_for_dates" && u.searchParams.get("destination") && !u.searchParams.get("departure_at"))).toBe(true);
    expect(night.calls + asked).toBeLessThanOrEqual(850);
    expect(readFileSync(join(out, "globe.json"), "utf8").length).toBeGreaterThan(0);
  });
});

describe("freshness (src/freshness.ts, Audit 4 C16, C21, C27)", () => {
  it("builds trips only from fares found in the last 7 days, says so, and fails when nothing is left", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-fresh-"));
    const db = join(dir, "a.sqlite");
    const api = syntheticApi();
    await runExport({ dbPath: db, outDir: join(dir, "api"), maxCalls: 850, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} });
    const lines: string[] = [];
    const soon = await runExport({ dbPath: db, outDir: join(dir, "soon"), maxCalls: 0, pull: false, maxAgeDays: 30, now: () => NOW + DAY_MS, log: (l) => lines.push(l) });
    expect(lines.some((l) => l.startsWith("freshness: trips built only from fares found in the last 7 days"))).toBe(true);
    expect(soon.files).toBeGreaterThan(0);
    // Every fare is now over 7 days old: the build fails and the last good site stays up (C27).
    await expect(runExport({ dbPath: db, outDir: join(dir, "late"), maxCalls: 0, pull: false, now: () => NOW + 8 * DAY_MS, log: () => {} })).rejects.toThrow();
  });
});
