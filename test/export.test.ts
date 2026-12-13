import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runExport, ExportError, parseArgs } from "../scripts/export-snapshot";
import { sqliteD1 } from "../scripts/lib/sqlite-d1";
import { syntheticApi } from "./helpers/synthetic-api";

const NOW = Date.parse("2026-12-13T09:00:00Z");
const TOKEN = "FAKE_test_token_not_real_zzz";

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), "antipode-export-"));
  return { dir, db: join(dir, "antipode.sqlite"), out: join(dir, "api") };
}
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));

describe("export-snapshot (synthetic API, no network)", () => {
  it("pulls within the budget in <=40-call invocations and writes every contract file with generatedAt", async () => {
    const t = tmp();
    const api = syntheticApi();
    const r = await runExport({ dbPath: t.db, outDir: t.out, maxCalls: 120, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} });
    expect(r.calls).toBe(api.urls.length);
    expect(r.calls).toBeLessThanOrEqual(120);
    expect(r.invocations).toBeGreaterThanOrEqual(Math.ceil((r.callsByPhase.sweep + r.callsByPhase.legs) / 40));
    expect(r.callsByPhase.sweep + r.callsByPhase.legs + r.callsByPhase.fill).toBe(r.calls);
    expect(r.rtSeeds.rows).toBeGreaterThan(0);
    for (const f of ["globe.json", "cheapest.json", "country/AR.json", "combos/AR.json", "combos/CL.json", "globe/2027-01.json"]) {
      const doc = read(join(t.out, f));
      expect(doc.generatedAt).toBe("2026-12-13T09:00:00.000Z");
      expect(typeof doc.asOf).toBe("string");
    }
    const globe = read(join(t.out, "globe.json"));
    // trip types kept apart; cheapest (back-compat) = the round trip when there is one, else the one-way
    expect(globe.countries.AR.cheapestRoundTrip).toMatchObject({ price: 760, oneWay: false, return: "2027-01-24" });
    expect(globe.countries.AR.cheapestOneWay).toMatchObject({ price: 420, oneWay: true, return: null });
    expect(globe.countries.AR.cheapest.price).toBe(760);
    expect(globe.countries.AR.cheapestOneWay.link).toMatch(/^\/search\//);
    expect(globe.countries.UY.cheapestOneWay).toBeNull(); // RT only
    expect(globe.countries.UY.cheapest.price).toBe(900);
    const cheapest = read(join(t.out, "cheapest.json"));
    expect(cheapest.roundTrip.every((f: any) => !f.oneWay)).toBe(true);
    expect(cheapest.oneWay.every((f: any) => f.oneWay)).toBe(true);
    expect(cheapest.fares.find((f: any) => f.countryCode === "AR").price).toBe(760);
    const arFile = read(join(t.out, "country/AR.json"));
    expect(arFile.cheapestRoundTrip.price).toBe(760);
    expect(arFile.cheapestOneWay.price).toBe(420);
    expect(arFile.fares.filter((f: any) => f.destCity === "BUE").map((f: any) => f.oneWay).sort()).toEqual([false, true]); // a row per trip type
    expect(read(join(t.out, "globe/2027-01.json")).countries.AR.cheapestOneWay.price).toBe(420);
    // date files: one per departure month, cheapest per departure week per trip type, specific dates kept
    const dates = read(join(t.out, "dates/2027-01.json"));
    expect(Object.keys(dates).sort()).toEqual(["countries", "generatedAt", "month", "names"]);
    expect(dates.month).toBe("2027-01");
    expect(dates.countries.AR).toEqual([
      expect.objectContaining({ origin: "IAD", dest: "EZE", depart: "2027-01-10", return: null, type: "ow", price: 420, seenAt: expect.any(String), deepLink: expect.stringMatching(/^https:\/\/www\.aviasales\.com\/search\//) }),
      expect.objectContaining({ depart: "2027-01-10", return: "2027-01-24", type: "rt", price: 760 }),
    ]);
    expect(dates.names.EZE).toBeTruthy();
    expect(existsSync(join(t.out, "dates/2027-12.json"))).toBe(false); // 12 months from Dec 2026: Dec..Nov
    expect(existsSync(join(t.out, "dates/2026-12.json"))).toBe(true);
    expect(globe.countries.MN.cheapest).toBeNull(); // every country present, null = no fare
    expect(globe.countries.US).toBeUndefined(); // international only
    expect(r.stats.countriesWithFare).toBe(3); // AR, CL, UY
    // coverage is measured against countries with a commercial airport, not all countries on the globe
    expect(Object.keys(globe.countries).length).toBe(242);
    expect(globe.coverage).toMatchObject({ countriesWithCommercialAirport: 226, withAnyFare: 3, withRoundTrip: 3, withOneWay: 2 });
    expect(globe.coverage.basis).toMatch(/commercial airport/);
    expect(r.coverage).toEqual(globe.coverage);
    const ar = read(join(t.out, "combos/AR.json"));
    const bueScl = ar.combos.find((c: any) => c.cityA === "BUE" && c.cityB === "SCL");
    expect(bueScl.headline).toMatchObject({ structure: "open-jaw-estimate", total: 790, estimate: true }); // ½·760 + ½·820
    const ow = bueScl.options.find((o: any) => o.structure === "two-one-ways");
    expect(ow).toMatchObject({ total: 420 + 390, deltaFromHeadline: 20 });
    expect(bueScl.headline.googleFlightsUrl).toMatch(/^https:\/\/www\.google\.com\/travel\/flights\?q=Multi-city/);
    // a second run the same day continues the queue and never re-plans past the budget
    const api2 = syntheticApi();
    const r2 = await runExport({ dbPath: t.db, outDir: t.out, maxCalls: 900, pull: true, token: TOKEN, fetchImpl: api2.fetchImpl, clientClock: api2.clientClock, now: () => NOW + 3600_000, log: () => {} });
    expect(r.calls + r2.calls).toBeLessThanOrEqual(900);
    const raw = sqliteD1(t.db).raw;
    const ledger = raw.prepare("SELECT scheduled FROM call_ledger WHERE day = '2026-12-13'").get() as any;
    expect(ledger.scheduled).toBe(r.calls + r2.calls);
    expect((raw.prepare("SELECT count(*) n FROM price_history").get() as any).n).toBeGreaterThan(0);
    raw.close();
  });

  it("fails loudly when one_way=false returns no RT rows, and writes nothing", async () => {
    const t = tmp();
    const api = syntheticApi({ noRt: true });
    await expect(
      runExport({ dbPath: t.db, outDir: t.out, maxCalls: 120, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} }),
    ).rejects.toThrow(/one_way=false returned no RT rows/);
    expect(existsSync(t.out)).toBe(false);
  });

  it("fails loudly when every pull errors", async () => {
    const t = tmp();
    const api = syntheticApi({ unauthorized: true });
    await expect(
      runExport({ dbPath: t.db, outDir: t.out, maxCalls: 20, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} }),
    ).rejects.toBeInstanceOf(ExportError);
  });

  it("fails loudly on zero countries (export-only run on an empty DB)", async () => {
    const t = tmp();
    await expect(runExport({ dbPath: t.db, outDir: t.out, maxCalls: 0, pull: false, now: () => NOW, log: () => {} })).rejects.toBeInstanceOf(ExportError);
    expect(existsSync(t.out)).toBe(false);
  });

  it("prunes fares and history older than 120 days", async () => {
    const t = tmp();
    const api = syntheticApi();
    await runExport({ dbPath: t.db, outDir: t.out, maxCalls: 100, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} });
    const raw = sqliteD1(t.db).raw;
    raw.prepare("INSERT INTO price_history (route_key, day, min_price) VALUES ('WAS-LIS-ow', '2026-07-01', 300)").run();
    raw.prepare(`INSERT INTO fares (origin_city, dest_city, depart_date, return_date, market, price_usd, found_at, pulled_at, source)
      VALUES ('WAS','LIS','2027-02-01','','us',300,'2026-07-01T00:00:00Z','2026-07-01T00:00:00Z','route')`).run();
    raw.close();
    await runExport({ dbPath: t.db, outDir: t.out, maxCalls: 0, pull: false, now: () => NOW, log: () => {} });
    const raw2 = sqliteD1(t.db).raw;
    expect((raw2.prepare("SELECT count(*) n FROM price_history WHERE day < '2026-08-15'").get() as any).n).toBe(0);
    expect((raw2.prepare("SELECT count(*) n FROM fares WHERE dest_city = 'LIS'").get() as any).n).toBe(0);
    raw2.close();
    expect(readdirSync(join(t.out, "combos")).length).toBeGreaterThan(0);
  });

  it("--max-calls 0 is offline: no token needed, no fetch, export from the existing DB only", async () => {
    const t = tmp();
    const api = syntheticApi();
    await runExport({ dbPath: t.db, outDir: t.out, maxCalls: 100, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} });
    let fetched = 0;
    const r = await runExport({
      dbPath: t.db, outDir: t.out, maxCalls: 0, pull: true, now: () => NOW, log: () => {},
      fetchImpl: (async () => { fetched++; throw new Error("network used"); }) as typeof fetch,
    });
    expect(fetched).toBe(0);
    expect(r.calls).toBe(0);
    expect(r.stats.countriesWithFare).toBeGreaterThan(0);
    expect(parseArgs(["--max-calls", "0"]).pull).toBe(false);
    expect(parseArgs(["--max-calls", "850"]).pull).toBe(true);
    expect(parseArgs(["--no-pull"]).pull).toBe(false);
  });
});
