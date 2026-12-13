import { describe, it, expect } from "vitest";
import { createClient } from "../scripts/lib/tp";
import { runPullInvocation, runNightly } from "../src/pipeline";
import { createGeo } from "../src/geo";
import { getLedger } from "../src/db";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { hasProbeFixtures, probeBody } from "./helpers/fixtures";

const geo = createGeo();
const NOW = Date.parse("2026-12-13T06:00:00Z");

/** Mock Travelpayouts: serves probe fixtures by endpoint/params; everything else is an empty result. */
function fixtureApi() {
  const urls: URL[] = [];
  const fetchImpl = (async (url: string) => {
    const u = new URL(url);
    urls.push(u);
    const q = (k: string) => u.searchParams.get(k);
    let body: any = { data: [], success: true, currency: "usd" };
    if (u.pathname === "/aviasales/v3/prices_for_dates") {
      if (!q("destination") && q("departure_at") === "2027-01" && q("origin") === "WAS") body = probeBody(q("one_way") === "true" ? "b3" : "b4");
      if (q("origin") === "LON" && q("destination") === "WAS") body = probeBody("d1");
    } else if (u.pathname === "/aviasales/v3/get_latest_prices" && q("destination") === "WAS" && q("beginning_of_period") === "2027-01-01") {
      body = probeBody("c1");
    } else if (u.pathname === "/v2/prices/latest" && q("destination") === "WAS") {
      body = probeBody("a1");
    }
    return new Response(JSON.stringify(body));
  }) as unknown as typeof fetch;
  let t = 0;
  const makeClient = (maxRequests: number) =>
    createClient({ token: "FAKE_test_token_not_real_zzz", fetchImpl, maxRequests, log: () => {}, now: () => t, sleep: async (ms) => void (t += ms) });
  return { urls, makeClient };
}

describe.skipIf(!hasProbeFixtures)("pipeline end to end on probe fixtures (no network)", () => {
  it("day 1: plans, drains the queue in <=40-request invocations, stores fares, respects the daily cap", async () => {
    const d = sqliteD1();
    const api = fixtureApi();
    const perInvocation: number[] = [];
    for (let i = 0; i < 40; i++) {
      const r = await runPullInvocation(d, geo, NOW + i * 20 * 60_000, api.makeClient);
      perInvocation.push(r.requests);
      expect(r.requests).toBeLessThanOrEqual(40);
      if (r.done) break;
    }
    const ledger = await getLedger(d, "2026-12-13");
    const total = perInvocation.reduce((a, b) => a + b, 0);
    expect(ledger.scheduled).toBe(total);
    expect(total).toBe(api.urls.length);
    expect(total).toBeLessThanOrEqual(900);
    // Day 1 = 72 seeds + 4 catch-alls + inbound routes for every paired candidate city (no combos yet -> no outbound routes)
    expect(total).toBeGreaterThan(76);
    for (const u of api.urls) {
      expect(u.searchParams.get("currency")).toBe("usd");
      expect(u.searchParams.get("market")).toBe("us");
    }
    // BWI seeds are pulled alongside WAS
    expect(api.urls.some((u) => u.searchParams.get("origin") === "BWI")).toBe(true);
    expect(api.urls.some((u) => u.searchParams.get("destination") === "BWI")).toBe(true);
    // Fares stored with their market; route state updated; empty routes backed off 7 days
    const fares = d.raw.prepare("SELECT market, count(*) n FROM fares GROUP BY market").all() as any[];
    expect(fares).toEqual([{ market: "us", n: expect.any(Number) }]);
    expect(fares[0].n).toBeGreaterThan(300);
    const scl = d.raw.prepare("SELECT empty_streak, next_due FROM route_state WHERE route_key = 'in_route:SCL:WAS'").get() as any;
    expect(scl.empty_streak).toBe(1);
    expect(Date.parse(scl.next_due) - NOW).toBeGreaterThanOrEqual(7 * 86_400_000); // pulled at/after NOW, due 7 days later
    // a further invocation today sends nothing
    const again = await runPullInvocation(d, geo, NOW + 17 * 3_600_000, api.makeClient); // 23:00 UTC, same day
    expect(again.requests).toBe(0);
    // the next UTC day gets a fresh plan and budget
    const nextDay = await runPullInvocation(d, geo, NOW + 19 * 3_600_000, api.makeClient);
    expect(nextDay.day).toBe("2026-12-14");
    expect(nextDay.requests).toBeGreaterThan(0);
    expect(nextDay.requests).toBeLessThanOrEqual(40);

    // Nightly join (0 API calls)
    const before = api.urls.length;
    const n = await runNightly(d, geo, NOW + 6 * 3_600_000);
    expect(api.urls.length).toBe(before);
    expect(n.combos.real).toBeGreaterThan(0);
    expect(n.countries).toBeGreaterThan(30);
    const combos = d.raw.prepare("SELECT kind, count(*) n FROM combos GROUP BY kind").all() as any[];
    expect(combos.some((c) => c.kind === "none")).toBe(false);
    console.log(`pipeline fixture run: ${total} requests over ${perInvocation.length} invocations; nightly`, JSON.stringify(n));
  });

  it("an invocation never exceeds the remaining daily budget even mid-queue", async () => {
    const d = sqliteD1();
    const api = fixtureApi();
    d.raw.prepare("INSERT INTO call_ledger (day, scheduled, reserve) VALUES ('2026-12-13', 890, 0)").run();
    const r = await runPullInvocation(d, geo, NOW, api.makeClient);
    expect(r.requests).toBe(10);
    expect((await getLedger(d, "2026-12-13")).scheduled).toBe(900);
    expect((await runPullInvocation(d, geo, NOW + 60_000, api.makeClient)).requests).toBe(0);
  });
});
