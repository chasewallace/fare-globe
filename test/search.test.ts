import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runExport } from "../scripts/export-snapshot";
import { createClient } from "../scripts/lib/tp";
import { BUDGET, SEARCH } from "../src/config";
import type { CountryStatus } from "../src/coverage";
import { pullRoute } from "../src/fetchers";
import { createGeo } from "../src/geo";
import { DAY_MS } from "../src/planner";
import { cellKey, fillTargets, isEligible, planFill, planReturns, rankCities, returnCities, returnTargets, type Cell } from "../src/search";
import type { Fare } from "../src/types";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { syntheticApi } from "./helpers/synthetic-api";

const geo = createGeo();
const NOW = Date.parse("2026-12-13T09:00:00Z");
const TOKEN = "FAKE_test_token_not_real_zzz";

const fare = (dest: string, price: number, ret: string | null = null): Fare => ({
  originCity: "WAS", destCity: dest, departDate: "2027-02-01", returnDate: ret, airline: "AA", stops: 1, market: "us", priceUsd: price,
  foundAt: "2026-12-12T00:00:00Z", pulledAt: "2026-12-12T00:00:00Z", source: "out_seed",
});
const best = (f: Fare, weak = false) => ({ fare: f, itineraries: 1, searchDays: 1, historyDays: 1, single: true, neighborMedian: null, weak });

describe("fill targets", () => {
  it("tier 0 = no fare, tier 1 = weak, tier 2 = missing one trip type; least recently checked first", () => {
    const status = new Map<string, CountryStatus>([
      ["PT", { ow: best(fare("LIS", 300)) }], // missing RT -> tier 2
      ["KE", { rt: best(fare("NBO", 2097, "2027-02-10"), true), ow: best(fare("NBO", 900)) }], // weak RT -> tier 1
      ["JP", { rt: best(fare("TYO", 900, "2027-02-10")), ow: best(fare("TYO", 550)) }], // complete -> no target
    ]);
    const last = new Map<string, number | null>([["MN", NOW - DAY_MS], ["TD", null]]);
    const t = fillTargets(status, ["PT", "KE", "JP", "MN", "TD"], last);
    expect(t.map((x) => `${x.cc}:${x.trip}:${x.tier}`)).toEqual(["TD:rt:0", "TD:ow:0", "MN:rt:0", "MN:ow:0", "KE:rt:1", "PT:rt:2"]);
  });
});

describe("planFill", () => {
  const targets = fillTargets(new Map(), ["MN", "TD"], new Map());
  const cities = (cc: string) => (cc === "MN" ? ["ULN", "XXA"] : ["NDJ"]);

  it("round-robins over targets and stops at the budget", () => {
    const plan = planFill(targets, cities, new Map(), NOW, 5);
    expect(plan.length).toBe(5);
    // round 1: one cell per target (MN rt, MN ow, TD rt, TD ow), round 2 starts with MN rt
    expect(plan.slice(0, 4).map((c) => `${c.country}:${c.trip}`)).toEqual(["MN:rt", "MN:ow", "TD:rt", "TD:ow"]);
    expect(plan[0]).toMatchObject({ origin: "WAS", dest: "ULN", kind: "fill" });
    // every WAS city before any BWI city: MN's second cell is WAS->XXA, not BWI->ULN
    expect(plan[4]).toMatchObject({ country: "MN", trip: "rt", origin: "WAS", dest: "XXA" });
    const all = planFill(targets, cities, new Map(), NOW, 1000);
    expect(all.length).toBe(2 * 2 * 2 + 1 * 2 * 2); // MN: 2 cities x 2 origins x 2 trips; TD: 1 x 2 x 2
    expect(new Set(all.map((c) => c.key)).size).toBe(all.length);
  });

  it("rotation: recently checked cells wait (3 days with rows, 10 when empty); never-checked go first", () => {
    const cell = (over: Partial<Cell>): Cell => ({
      key: cellKey("fill", "WAS", "ULN", "", "rt"), kind: "fill", origin: "WAS", dest: "ULN", country: "MN", month: "", trip: "rt",
      lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0, ...over,
    });
    expect(isEligible(undefined, NOW)).toBe(true);
    expect(isEligible(cell({ lastChecked: NOW - 2 * DAY_MS, rows: 4 }), NOW)).toBe(false);
    expect(isEligible(cell({ lastChecked: NOW - SEARCH.recheckDays * DAY_MS, rows: 4 }), NOW)).toBe(true);
    expect(isEligible(cell({ lastChecked: NOW - 5 * DAY_MS, rows: 0 }), NOW)).toBe(false);
    expect(isEligible(cell({ lastChecked: NOW - SEARCH.recheckEmptyDays * DAY_MS, rows: 0 }), NOW)).toBe(true);
    const old = cell({ lastChecked: NOW - 20 * DAY_MS });
    const plan = planFill(targets.filter((t) => t.cc === "MN" && t.trip === "rt"), cities, new Map([[old.key, old]]), NOW, 10);
    expect(plan.map((c) => `${c.origin}:${c.dest}`)).toEqual(["WAS:XXA", "BWI:ULN", "BWI:XXA", "WAS:ULN"]); // WAS cities, then BWI cities; the checked cell goes last
  });

  it("ranks hub and seen cities first", () => {
    const r = rankCities("PT", new Map([["OPO", 3]]), geo);
    expect(r[0]).toBe("LIS"); // hub
    expect(r[1]).toBe("OPO"); // seen in fare data
  });
});

describe("return legs", () => {
  const st = (dest: string, ret: string | null) => ({ [ret ? "rt" : "ow"]: best({ ...fare(dest, 500, ret) }) }) as CountryStatus;
  const status = new Map<string, CountryStatus>([
    ["UY", st("PDP", "2027-02-10")], // outbound, no fare home -> target
    ["AR", st("BUE", null)], // outbound and a fare home -> not a target
    ["KE", st("NBO", "2027-02-10")], // outbound, no fare home, asked 2 days ago -> target, after UY
  ]);
  const retCell = (city: string, cc: string, over: Partial<Cell> = {}): Cell => ({
    key: cellKey("return", city, "WAS", "", "ow"), kind: "return", origin: city, dest: "WAS", country: cc, month: "", trip: "ow",
    lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0, ...over,
  });

  it("targets countries with an outbound fare and no fare home; never-asked first", () => {
    const cells = new Map([[retCell("NBO", "KE").key, retCell("NBO", "KE", { lastChecked: NOW - 2 * DAY_MS })]]);
    const t = returnTargets(status, new Set(["AR"]), ["AR", "KE", "UY", "TD"], cells);
    expect(t.map((x) => x.cc)).toEqual(["UY", "KE"]); // TD has no outbound fare: no way out, so no way home needed yet
  });

  it("flies home from the cities the outbound fares land in first", () => {
    expect(returnCities("UY", status.get("UY"), ["MVD", "PDP"])).toEqual(["PDP", "MVD"]);
  });

  it("plans city -> WAS one-way cells, round-robin, within the budget; waits 10 days after an empty answer", () => {
    const cities = (cc: string) => (cc === "UY" ? ["PDP", "MVD"] : ["NBO", "MBA"]);
    const targets = [{ cc: "UY", lastChecked: null }, { cc: "KE", lastChecked: null }];
    const plan = planReturns(targets, cities, new Map(), NOW, 3);
    expect(plan.map((c) => `${c.origin}->${c.dest}:${c.trip}:${c.kind}`)).toEqual(["PDP->WAS:ow:return", "NBO->WAS:ow:return", "MVD->WAS:ow:return"]);
    const empty = retCell("PDP", "UY", { lastChecked: NOW - 5 * DAY_MS, checks: 1, emptyStreak: 1 });
    const later = planReturns(targets.slice(0, 1), cities, new Map([[empty.key, empty]]), NOW, 10);
    expect(later.map((c) => c.origin)).toEqual(["MVD"]);
  });
});

describe("paging", () => {
  it("asks for the next page when a response is capped at 1000 rows, each page one call", async () => {
    const pages: number[] = [];
    const fetchImpl = (async (url: string) => {
      const u = new URL(url);
      const page = Number(u.searchParams.get("page"));
      pages.push(page);
      const n = page === 1 ? 1000 : 7;
      const data = Array.from({ length: n }, (_, i) => ({ origin: "WAS", destination: "LIS", price: 300 + i, departure_at: "2027-02-01T10:00:00-05:00", link: "/x" }));
      return new Response(JSON.stringify({ data }));
    }) as unknown as typeof fetch;
    const client = createClient({ token: TOKEN, fetchImpl, maxRequests: 10, log: () => {}, now: () => 0, sleep: async () => {} });
    const r = await pullRoute(client, { key: "k", kind: "out_seed", origin: "WAS", month: "2027-02", oneWay: true, market: "us", value: 1, lastPulled: null, emptyStreak: 0, nextDue: null, volatility: 1, lastMinPrice: null, pulls: 0 }, { pulledAt: "2026-12-13T00:00:00Z", cityCode: geo.cityCode });
    expect(pages).toEqual([1, 2]);
    expect(client.count).toBe(2);
    expect(r.rows).toBe(1007);
    expect(r.truncated).toBe(false);
  });
});

describe("export with fill (synthetic API)", () => {
  it("sweeps first, fills per-destination with the rest, persists cells, and rotates the next night", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-fill-"));
    const db = join(dir, "a.sqlite");
    const out = join(dir, "api");
    const api = syntheticApi();
    const r = await runExport({ dbPath: db, outDir: out, maxCalls: 850, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {}, extraPairsPath: null });
    expect(r.calls).toBe(api.urls.length);
    expect(r.calls).toBeLessThanOrEqual(850);
    expect(r.callsByPhase.sweep).toBe(48 + 24 + 6); // out seeds + in seeds + catch-alls (OW out, RT out, OW in) x {WAS, BWI}
    expect(r.callsByPhase.sweep + r.callsByPhase.legs).toBeLessThanOrEqual(SEARCH.plannedMax);
    expect(r.callsByPhase.returns).toBeGreaterThan(0);
    expect(r.callsByPhase.returns).toBeLessThanOrEqual(SEARCH.returnMax);
    expect(r.callsByPhase.fill).toBe(850 - r.callsByPhase.sweep - r.callsByPhase.legs - r.callsByPhase.returns);
    // the round-trip catch-all found Ghana, which no other call returns
    expect(api.urls.some((u) => u.pathname === "/v2/prices/latest" && u.searchParams.get("origin") === "WAS" && u.searchParams.get("one_way") === "false")).toBe(true);
    // return legs: per-route city -> WAS, one-way, every cached date; never city -> BWI (WAS routes include BWI arrivals)
    const homeCalls = api.urls.filter((u) => u.pathname === "/aviasales/v3/prices_for_dates" && u.searchParams.get("destination") === "WAS" && u.searchParams.get("origin") !== "WAS");
    expect(homeCalls.length).toBeGreaterThanOrEqual(r.callsByPhase.returns);
    expect(homeCalls.every((u) => u.searchParams.get("one_way") === "true" && !u.searchParams.get("departure_at"))).toBe(true);
    // Uruguay (outbound MVD round trip, no fare home): MVD was already asked home as a combo leg, so the return fill asks PDP
    expect(r.returns.targets).toBeGreaterThan(0);
    expect(api.urls.filter((u) => u.searchParams.get("origin") === "MVD" && u.searchParams.get("destination") === "WAS").length).toBe(1);
    // fill calls are per-destination, every cached date (no departure_at)
    const fills = api.urls.filter((u) => u.pathname === "/aviasales/v3/prices_for_dates" && u.searchParams.get("destination") && !u.searchParams.get("departure_at") && ["WAS", "BWI"].includes(u.searchParams.get("origin")!));
    expect(fills.length).toBeGreaterThanOrEqual(r.callsByPhase.fill);
    // tier 0 first: LIS (Portugal had no fare) was searched both ways and now has both
    expect(fills.some((u) => u.searchParams.get("destination") === "LIS" && u.searchParams.get("one_way") === "false")).toBe(true);
    const raw = sqliteD1(db).raw;
    const lis = raw.prepare("SELECT * FROM search_cells WHERE cell_key = 'fill:WAS:LIS:-:rt'").get() as any;
    expect(lis).toMatchObject({ country: "PT", rows: 2, best_price: 540, checks: 1, best_depart: "2027-02-03", best_return: "2027-02-12" });
    expect((raw.prepare("SELECT count(*) n FROM search_cells WHERE kind = 'sweep'").get() as any).n).toBe(48);
    const pt = raw.prepare("SELECT * FROM country_search WHERE country = 'PT'").get() as any;
    expect(pt.last_checked).toBe(new Date(NOW).toISOString());
    expect(pt.best_rt).toBe(540);
    expect(pt.best_ow).toBe(310);
    const ledger = raw.prepare("SELECT scheduled FROM call_ledger WHERE day = '2026-12-13'").get() as any;
    expect(ledger.scheduled).toBe(r.calls);
    const pdp = raw.prepare("SELECT * FROM search_cells WHERE cell_key = 'return:PDP:WAS:-:ow'").get() as any;
    expect(pdp).toMatchObject({ kind: "return", country: "UY", rows: 1, best_price: 640, checks: 1 });
    // return cells do not move the outbound fill's country rotation
    expect((raw.prepare("SELECT count(*) n FROM fares WHERE origin_city = 'PDP' AND dest_city = 'WAS'").get() as any).n).toBe(1);
    const globe = JSON.parse(readFileSync(join(out, "globe.json"), "utf8"));
    expect(globe.countries.GH.cheapestTrip).toMatchObject({ price: 1150, oneWay: false, trip: { kind: "round-trip" } }); // complete trip (PR #24)
    raw.close();

    // Next night: PT is complete, so it is not a target; cells checked yesterday are not repeated.
    const api2 = syntheticApi();
    const r2 = await runExport({ dbPath: db, outDir: out, maxCalls: 850, pull: true, token: TOKEN, fetchImpl: api2.fetchImpl, clientClock: api2.clientClock, now: () => NOW + DAY_MS, log: () => {}, extraPairsPath: null });
    expect(r2.calls).toBeLessThanOrEqual(850);
    expect(r2.callsByPhase.fill).toBeGreaterThan(0);
    const raw2 = sqliteD1(db).raw;
    // no fill cell was asked twice (recheck waits 3 days with rows, 10 when empty), and PT's cells were left alone
    expect((raw2.prepare("SELECT count(*) n FROM search_cells WHERE kind = 'fill' AND checks > 1").get() as any).n).toBe(0);
    expect((raw2.prepare("SELECT checks FROM search_cells WHERE cell_key = 'fill:WAS:LIS:-:rt'").get() as any).checks).toBe(1);
    expect((raw2.prepare("SELECT last_checked FROM country_search WHERE country = 'PT'").get() as any).last_checked).toBe(new Date(NOW).toISOString());
    // night 2 moved on to cells never checked before
    expect((raw2.prepare("SELECT count(*) n FROM search_cells WHERE kind = 'fill' AND last_checked = ?").get(new Date(NOW + DAY_MS).toISOString()) as any).n).toBe(r2.fill.cells);
    raw2.close();
  });

  it("never plans past the daily budget, including calls already in today's ledger", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-fill-"));
    const db = join(dir, "a.sqlite");
    const raw = sqliteD1(db).raw;
    raw.prepare("INSERT INTO call_ledger (day, scheduled, reserve) VALUES ('2026-12-13', 800, 0)").run();
    raw.close();
    const api = syntheticApi();
    const r = await runExport({ dbPath: db, outDir: join(dir, "api"), maxCalls: 2000, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {}, extraPairsPath: null }).catch((e) => e);
    // 50 calls left today: whatever happens, no more than that are sent
    expect(api.urls.length).toBeLessThanOrEqual(BUDGET.dailyScheduled - 800);
    expect(r).toBeDefined();
  });
});
