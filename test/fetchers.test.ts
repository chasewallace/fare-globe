import { describe, it, expect } from "vitest";
import { createClient } from "../scripts/lib/tp";
import { pullRoute, requestFor } from "../src/fetchers";
import { fromLatest, fromPricesForDates, searchDateOf, foundAtIso } from "../src/normalize";
import { createGeo } from "../src/geo";
import type { RouteState, RouteKind } from "../src/types";
import { hasProbeFixtures, probeBody } from "./helpers/fixtures";

const geo = createGeo();
const ctx = { pulledAt: "2026-12-13T01:28:00.000Z", cityCode: geo.cityCode };
const route = (kind: RouteKind, over: Partial<RouteState> = {}): RouteState => ({
  key: kind, kind, market: "us", value: 1, lastPulled: null, emptyStreak: 0, nextDue: null, volatility: 1, lastMinPrice: null, pulls: 0, ...over,
});

describe("requestFor (endpoint + params per route kind)", () => {
  it("uses the probe-winning endpoints with explicit market", () => {
    const cases: [RouteState, string, Record<string, unknown>][] = [
      [route("out_seed", { origin: "BWI", month: "2027-03", oneWay: false }), "/aviasales/v3/prices_for_dates", { origin: "BWI", departure_at: "2027-03", unique: true, one_way: false }],
      [route("in_seed", { destination: "WAS", month: "2027-03" }), "/aviasales/v3/get_latest_prices", { destination: "WAS", group_by: "directions", period_type: "month", beginning_of_period: "2027-03-01" }],
      [route("in_catchall", { destination: "BWI" }), "/v2/prices/latest", { destination: "BWI", period_type: "year", show_to_affiliates: false }],
      [route("out_catchall", { origin: "WAS", oneWay: true }), "/v2/prices/latest", { origin: "WAS", period_type: "year", one_way: true }],
      [route("out_catchall", { origin: "BWI", oneWay: false }), "/v2/prices/latest", { origin: "BWI", period_type: "year", one_way: false }],
      [route("in_route", { origin: "LON", destination: "WAS", market: "gb" }), "/aviasales/v3/prices_for_dates", { origin: "LON", destination: "WAS", one_way: true, market: "gb" }],
    ];
    for (const [r, path, expected] of cases) {
      const req = requestFor(r);
      expect(req.path).toBe(path);
      expect(req.params).toMatchObject({ market: r.market, ...expected });
    }
    // route calendars must not pin a month: the whole cache comes back in one call
    expect(requestFor(route("out_route", { origin: "WAS", destination: "LIS" })).params.departure_at).toBeUndefined();
  });
});

describe("normalize", () => {
  it("search_date and found_at parsing", () => {
    expect(searchDateOf("/x?search_date=09122026&y=1")).toBe("2026-12-09T00:00:00.000Z");
    expect(foundAtIso("2026-12-10T12:47:15")).toBe("2026-12-10T12:47:15.000Z");
    expect(foundAtIso(1796989026)).toBe(new Date(1796989026000).toISOString());
  });
  it("drops rows without a positive price; maps airports to cities; tags market", () => {
    const f = fromPricesForDates(
      [{ origin: "LON", destination: "WAS", origin_airport: "STN", destination_airport: "BWI", departure_at: "2027-01-29T06:00:00Z", price: 389, airline: "FR", transfers: 2, duration_to: 775, link: "/s?search_date=10122026" }, { origin: "X", destination: "Y", price: 0, departure_at: "2027-01-01" }],
      { ...ctx, market: "gb", source: "route" },
    );
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ originCity: "LON", destCity: "WAS", market: "gb", returnDate: null, departDate: "2027-01-29", durationToMin: 775, foundAt: "2026-12-10T00:00:00.000Z" });
    const l = fromLatest([{ origin: "IAD", destination: "MAD", depart_date: "2027-02-02", return_date: "", value: 300, found_at: "2026-12-10T00:00:00", number_of_changes: 1 }], { ...ctx, market: "us", source: "out_catchall" });
    expect(l[0]).toMatchObject({ originCity: "WAS", destCity: "MAD", airline: "", stops: 1, returnDate: null });
  });
});

describe.skipIf(!hasProbeFixtures)("fetchers against probe fixtures (spike-output/probe)", () => {
  function fixtureClient(byPath: Record<string, any>) {
    const sent: URL[] = [];
    const fetchImpl = (async (url: string) => {
      const u = new URL(url);
      sent.push(u);
      return new Response(JSON.stringify(byPath[u.pathname] ?? { data: [] }));
    }) as unknown as typeof fetch;
    const clock = { t: 0 };
    const client = createClient({ token: "FAKE_test_token_not_real_zzz", fetchImpl, log: () => {}, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) });
    return { client, sent };
  }

  it("outbound seed (prices_for_dates unique=true) -> one-way fares from IAD/DCA mapped to WAS, airline kept", async () => {
    const { client, sent } = fixtureClient({ "/aviasales/v3/prices_for_dates": probeBody("b3") });
    const r = await pullRoute(client, route("out_seed", { origin: "WAS", month: "2027-01", oneWay: true }), ctx);
    expect(r.rows).toBe(97);
    expect(r.fares.length).toBe(97);
    expect(r.fares.every((f) => f.originCity === "WAS" && f.returnDate === null && f.market === "us" && f.source === "out_seed")).toBe(true);
    expect(r.fares.filter((f) => f.airline).length).toBeGreaterThan(90);
    expect(sent[0].searchParams.get("currency")).toBe("usd");
    expect(sent[0].searchParams.get("market")).toBe("us");
  });

  it("inbound seed (get_latest_prices directions) -> fares into WAS with found_at", async () => {
    const { client } = fixtureClient({ "/aviasales/v3/get_latest_prices": probeBody("c1") });
    const r = await pullRoute(client, route("in_seed", { destination: "WAS", month: "2027-01" }), ctx);
    expect(r.fares.length).toBe(111);
    expect(r.fares.every((f) => f.destCity === "WAS" && !isNaN(Date.parse(f.foundAt)))).toBe(true);
  });

  it("route calendar LON->WAS returns per-day fares incl. BWI arrivals", async () => {
    const { client } = fixtureClient({ "/aviasales/v3/prices_for_dates": probeBody("d2") });
    const r = await pullRoute(client, route("in_route", { origin: "LON", destination: "WAS", market: "gb" }), ctx);
    expect(r.fares.length).toBe(15);
    expect(r.fares.some((f) => f.destAirport === "BWI")).toBe(true);
    expect(new Set(r.fares.map((f) => f.departDate)).size).toBeGreaterThan(5);
    expect(r.fares.every((f) => f.market === "gb" && f.source === "route")).toBe(true);
  });
});
