import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runExport, parseArgs } from "../scripts/export-snapshot";
import { createClient } from "../scripts/lib/tp";
import { NONDC } from "../src/config";
import { loadFares } from "../src/db";
import { buildSnapshot } from "../src/export";
import { createGeo } from "../src/geo";
import { DAY_MS } from "../src/planner";
import {
  desiredNonDcCells, isDueNonDc, loadNonDcCells, nonDcKey, nonDcRequest, planNonDc, runNonDc, type NonDcCell, type NonDcConfig,
} from "../src/nondc";
import type { Fare } from "../src/types";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { latest, pfd, syntheticApi } from "./helpers/synthetic-api";

const geo = createGeo();
const NOW = Date.parse("2026-12-13T09:00:00Z");
const TOKEN = "FAKE_test_token_not_real_zzz";
const CFG: NonDcConfig = {
  origins: [{ city: "HNL", mode: "sweep" }, { city: "OGG", mode: "catchall" }],
  routes: [{ from: "HNL", to: ["TYO", "SEL"] }],
  dueSlackHours: 3,
};

/** Fake Travelpayouts for non-DC origins: HNL has a catch-all row and January dates to Tokyo; HNL -> SEL per route. */
function nonDcApi() {
  const urls: URL[] = [];
  const fetchImpl = (async (url: string) => {
    const u = new URL(url);
    urls.push(u);
    const q = (k: string) => u.searchParams.get(k);
    let data: unknown[] = [];
    if (u.pathname === "/v2/prices/latest" && q("origin") === "HNL") {
      data = [latest("HNL", "TYO", "2027-01-20", 410, "2026-12-12T08:00:00Z"), latest("HNL", "WAS", "2027-01-30", 330, "2026-12-12T08:00:00Z")];
    } else if (u.pathname === "/aviasales/v3/prices_for_dates" && q("origin") === "HNL" && !q("destination") && q("departure_at") === "2027-01") {
      data = [pfd("HNL", "TYO", "2027-01-18", null, 389, { destination_airport: "NRT" }), pfd("HNL", "TYO", "2027-01-21", null, 402, { destination_airport: "HND" })];
    } else if (u.pathname === "/aviasales/v3/prices_for_dates" && q("origin") === "HNL" && q("destination") === "SEL") {
      data = [pfd("HNL", "SEL", "2027-02-02", null, 455, { destination_airport: "ICN" })];
    }
    return new Response(JSON.stringify({ success: true, currency: "usd", data }), { headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  let t = 0;
  const clock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
  const makeClient = (maxRequests: number) => createClient({ token: TOKEN, fetchImpl, maxRequests, log: () => {}, ...clock });
  return { urls, makeClient };
}

const freshDb = () => {
  const dir = mkdtempSync(join(tmpdir(), "antipode-nondc-"));
  return join(dir, "a.sqlite");
};

describe("non-DC plan", () => {
  it("asks catch-alls, then near-month sweeps, then routes, then far-month sweeps, within the budget", () => {
    const all = desiredNonDcCells(CFG, NOW);
    expect(all.length).toBe(2 + 12 + 2); // HNL + OGG catch-alls, 12 HNL months, 2 routes
    const plan = planNonDc(CFG, new Map(), NOW, 100);
    expect(plan.map((c) => c.mode)).toEqual(["catchall", "catchall", ...Array(6).fill("sweep"), "route", "route", ...Array(6).fill("sweep")]);
    expect(plan.slice(2, 8).map((c) => c.month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]);
    expect(planNonDc(CFG, new Map(), NOW, 5).length).toBe(5);
    expect(planNonDc(CFG, new Map(), NOW, 0)).toEqual([]);
  });

  it("extra needs (trip builder) add origin sweeps and routes, without duplicates", () => {
    const cells = desiredNonDcCells(CFG, NOW, [{ from: "LAX" }, { from: "HNL", to: "TYO" }, { from: "HNL", to: "MNL" }]);
    const keys = cells.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain(nonDcKey("catchall", "LAX"));
    expect(keys).toContain(nonDcKey("sweep", "LAX", "", "2027-06"));
    expect(keys).toContain(nonDcKey("route", "HNL", "MNL"));
    expect(keys.filter((k) => k === nonDcKey("route", "HNL", "TYO")).length).toBe(1);
  });

  it("re-asks catch-alls and near months daily, far months twice a week, routes after 3 days with rows or 10 empty", () => {
    const cell = (over: Partial<NonDcCell>): NonDcCell => ({
      key: "k", mode: "catchall", origin: "HNL", dest: "", month: "", lastChecked: NOW, rows: 3, bestPrice: 1, bestDepart: null, checks: 1, emptyStreak: 0, ...over,
    });
    const later = (h: number) => NOW + h * 3_600_000;
    expect(isDueNonDc(cell({}), later(1))).toBe(false);
    expect(isDueNonDc(cell({}), later(22))).toBe(true); // nightly start time drifts: 3 h slack
    expect(isDueNonDc(cell({ mode: "sweep", month: "2027-01" }), later(24))).toBe(true);
    expect(isDueNonDc(cell({ mode: "sweep", month: "2027-09" }), later(24))).toBe(false);
    expect(isDueNonDc(cell({ mode: "sweep", month: "2027-09" }), later(84))).toBe(true);
    expect(isDueNonDc(cell({ mode: "route", dest: "TYO" }), later(48))).toBe(false);
    expect(isDueNonDc(cell({ mode: "route", dest: "TYO" }), later(72))).toBe(true);
    expect(isDueNonDc(cell({ mode: "route", dest: "TYO", rows: 0 }), later(9 * 24))).toBe(false);
    expect(isDueNonDc(cell({ mode: "route", dest: "TYO", rows: 0 }), later(10 * 24))).toBe(true);
    expect(isDueNonDc(cell({ lastChecked: null }), NOW)).toBe(true);
  });

  it("requests: one-way only, explicit market, every cached date for a route, no destination for a sweep", () => {
    const [catchall, , sweep] = planNonDc(CFG, new Map(), NOW, 100);
    expect(nonDcRequest(catchall)).toMatchObject({ path: "/v2/prices/latest", params: { origin: "HNL", period_type: "year", one_way: true, market: "us" } });
    expect(nonDcRequest(sweep).params).toMatchObject({ origin: "HNL", departure_at: "2026-12", one_way: true, unique: false, market: "us" });
    expect(nonDcRequest(sweep).params.destination).toBeUndefined();
    const route = planNonDc(CFG, new Map(), NOW, 100).find((c) => c.mode === "route")!;
    expect(nonDcRequest(route).params).toMatchObject({ origin: "HNL", destination: "TYO", one_way: true, unique: false });
    expect(nonDcRequest(route).params.departure_at).toBeUndefined();
  });
});

describe("runNonDc (fake API)", () => {
  it("stores real one-way fares from HNL, records cells and the ledger, never passes the budget, and rotates", async () => {
    const dbPath = freshDb();
    const d = sqliteD1(dbPath);
    const api = nonDcApi();
    const r = await runNonDc(d, geo, NOW, 50, api.makeClient, () => {}, { cfg: CFG });
    expect(r.requests).toBe(api.urls.length);
    expect(r.requests).toBe(16); // every desired cell once
    expect(r.planned).toBe(16);
    expect(r.withRows).toBe(3); // HNL catch-all, HNL January sweep, HNL -> SEL
    expect(r.originsWithFares).toEqual(["HNL"]);
    for (const u of api.urls) {
      expect(u.searchParams.get("market")).toBe("us");
      expect(u.searchParams.get("currency")).toBe("usd");
      expect(u.toString()).not.toContain(TOKEN);
    }
    const rows = d.raw.prepare("SELECT origin_city, dest_city, depart_date, return_date, price_usd, source FROM fares ORDER BY dest_city, depart_date").all() as any[];
    expect(rows.every((x) => x.source === "nondc" && x.return_date === "" && x.origin_city === "HNL")).toBe(true);
    expect(rows.map((x) => `${x.dest_city}:${x.depart_date}:${x.price_usd}`)).toEqual([
      "SEL:2027-02-02:455", "TYO:2027-01-18:389", "TYO:2027-01-20:410", "TYO:2027-01-21:402", "WAS:2027-01-30:330",
    ]);
    const ledger = d.raw.prepare("SELECT scheduled FROM call_ledger WHERE day = '2026-12-13'").get() as any;
    expect(ledger.scheduled).toBe(16);
    const cells = await loadNonDcCells(d);
    expect(cells.size).toBe(16);
    expect(cells.get(nonDcKey("route", "HNL", "SEL"))).toMatchObject({ mode: "route", rows: 1, bestPrice: 455, checks: 1 });
    expect(cells.get(nonDcKey("route", "HNL", "TYO"))).toMatchObject({ rows: 0, emptyStreak: 1 });

    // Same night again: nothing is due, no calls.
    const again = await runNonDc(d, geo, NOW + 3_600_000, 50, nonDcApi().makeClient, () => {}, { cfg: CFG });
    expect(again.requests).toBe(0);

    // Next night: 2 catch-alls + 6 near months; far months (3.5 days) and routes (3 / 10 days) wait.
    const api3 = nonDcApi();
    const next = await runNonDc(d, geo, NOW + DAY_MS, 50, api3.makeClient, () => {}, { cfg: CFG });
    expect(next.requests).toBe(8);
    expect(api3.urls.some((u) => u.searchParams.get("destination"))).toBe(false);
    d.raw.close();
  });

  it("stops at the budget", async () => {
    const d = sqliteD1(freshDb());
    const api = nonDcApi();
    const r = await runNonDc(d, geo, NOW, 5, api.makeClient, () => {}, { cfg: CFG });
    expect(api.urls.length).toBe(5);
    expect(r.requests).toBe(5);
    d.raw.close();
  });
});

describe("[snapshot] non-DC fares never show on their own", () => {
  it("the globe, country, combo and date files are byte-identical with or without non-DC fares in the DB", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-nondc-snap-"));
    const copy = join(dir, "a.sqlite");
    copyFileSync(resolve(__dirname, "../data/antipode.sqlite"), copy);
    const d = sqliteD1(copy);
    const now = Date.parse("2026-12-13T12:00:00Z");
    // Real committed fares for the countries the non-DC fares touch (plus US domestic), to keep the test fast.
    const keep = new Set(["JP", "KR", "PH", "PT", "US"]);
    const far = (f: Fare) => geo.city(["WAS", "BWI"].includes(f.originCity) ? f.destCity : f.originCity)?.country ?? "";
    const fares = (await loadFares(d, "2026-12-13", "2026-08-01T00:00:00Z")).filter((f) => keep.has(far(f)));
    d.raw.close();
    expect(new Set(fares.map(far)).size).toBe(keep.size);
    const asOf = fares.reduce((m, f) => (f.pulledAt > m ? f.pulledAt : m), "");
    const nd = (o: string, dest: string, day: string, price: number, ret: string | null = null): Fare => ({
      originCity: o, destCity: dest, departDate: day, returnDate: ret, airline: "HA", stops: 0, market: "us", priceUsd: price,
      foundAt: asOf, pulledAt: asOf, source: "nondc",
    });
    const extra = [nd("HNL", "TYO", "2027-06-21", 389), nd("HNL", "SEL", "2027-06-22", 455), nd("LAX", "TYO", "2027-06-23", 520), nd("OGG", "MNL", "2027-07-01", 610), nd("LAX", "LIS", "2027-03-01", 300)];
    const a = buildSnapshot({ fares, geo, now });
    const b = buildSnapshot({ fares: [...fares, ...extra], geo, now });
    expect([...b.files.keys()].sort()).toEqual([...a.files.keys()].sort());
    for (const [k, doc] of a.files) expect(JSON.stringify(b.files.get(k)), k).toBe(JSON.stringify(doc));
    expect(a.stats.countriesWithFare).toBeGreaterThanOrEqual(4);
  }, 60_000);
});

describe("export with the non-DC phase (synthetic API)", () => {
  it("runs between phase 1 and the fill, inside 850 a night, and the fill gets what is left", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-nondc-export-"));
    const db = join(dir, "a.sqlite");
    const api = syntheticApi(); // non-DC origins all come back empty here
    const r = await runExport({ dbPath: db, outDir: join(dir, "api"), maxCalls: 850, pull: true, nondc: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {}, extraPairsPath: null });
    expect(r.nondc).toBeDefined();
    const nondcUrls = api.urls.filter((u) => !["WAS", "BWI"].includes(u.searchParams.get("origin") ?? "") && !["WAS", "BWI"].includes(u.searchParams.get("destination") ?? ""));
    expect(nondcUrls.length).toBe(r.nondc!.requests);
    expect(r.nondc!.requests).toBeLessThanOrEqual(NONDC.nightlyMax);
    expect(r.nondc!.requests).toBe(desiredNonDcCells(NONDC, NOW).length); // first night: every cell fits in the cap
    expect(r.calls).toBe(api.urls.length);
    expect(r.calls).toBe(850);
    // every phase (whatever phases the fill side has) + non-DC adds up to the night's calls
    const phases = Object.values(r.callsByPhase as Record<string, number>).reduce((x, y) => x + y, 0);
    expect(phases + r.nondc!.requests).toBe(r.calls);
    expect(r.callsByPhase.fill).toBeGreaterThan(0);
    const raw = sqliteD1(db).raw;
    expect((raw.prepare("SELECT scheduled FROM call_ledger WHERE day = '2026-12-13'").get() as any).scheduled).toBe(850);
    raw.close();
  });

  it("is off by default (feature flag), on with --nondc, and off for direct callers that do not ask for it", async () => {
    // Rule: every feature sits behind its own flag, off by default.
    expect(NONDC.enabled).toBe(false);
    expect(parseArgs([]).nondc).toBe(false);
    expect(parseArgs(["--max-calls", "850"]).nondc).toBe(false);
    expect(parseArgs(["--nondc"]).nondc).toBe(true);
    expect(parseArgs(["--nondc", "--no-nondc"]).nondc).toBe(false);
    expect(parseArgs(["--no-nondc"]).nondc).toBe(false);
    const dir = mkdtempSync(join(tmpdir(), "antipode-nondc-off-"));
    const api = syntheticApi();
    const r = await runExport({ dbPath: join(dir, "a.sqlite"), outDir: join(dir, "api"), maxCalls: 120, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {}, extraPairsPath: null });
    expect(r.nondc).toBeUndefined();
  });
});

describe("nondc-probe (no network)", async () => {
  const { probeCalls, flattenRows, summarize, PROBE_MAX } = await import("../scripts/nondc-probe");
  it("stays under its cap, never asks the ru market, and reads array and map-shaped responses", () => {
    const calls = probeCalls("2027-06");
    expect(calls.length).toBeLessThanOrEqual(PROBE_MAX);
    for (const c of calls) expect(String(c.params.market)).not.toBe("ru");
    const v1 = { data: { TYO: { "0": { price: 512, departure_at: "2027-06-20T10:00:00Z", origin: "HNL" } }, LAX: { "1": { price: 129 } } } };
    expect(summarize(flattenRows(v1))).toMatchObject({ rows: 2, destinations: 2, asia: ["TYO"] });
    const v3 = { data: [pfd("HNL", "SEL", "2027-06-02", null, 455)] };
    expect(summarize(flattenRows(v3)).cheapest).toBe("HNL->SEL 2027-06-02 $455");
  });
});
