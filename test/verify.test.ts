// Verify live (api/verify.ts) against sample SerpApi responses (test/fixtures/serpapi). Never calls SerpApi.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CACHE_MS, cheapestMatch, MONTHLY_STOP, parseTrip, runVerify, sameSecret, searchParams, type SerpFlightsResponse, type VerifyDeps } from "../api/verify";

const FIX = join(__dirname, "fixtures", "serpapi");
const fx = (name: string) => JSON.parse(readFileSync(join(FIX, name), "utf8"));
const NOW = Date.parse("2026-12-13T19:00:00Z");
const ENV = { SERPAPI_KEY: "FAKE_serpapi_key_not_real", VERIFY_PASSCODE: "sample-pass" };
const RT = { kind: "rt", legs: [{ from: "IAD", to: "LIS", date: "2027-02-03" }], ret: "2027-02-12" };
const OW2 = { kind: "ow2", legs: [{ from: "IAD", to: "LIS", date: "2027-02-03" }, { from: "LIS", to: "DCA", date: "2027-02-12" }] };

/** A fake SerpApi: the account answer plus search answers by "from-to" key; records every URL. */
function fakeSerp(opts: { account?: unknown; searches?: Record<string, { status?: number; body: unknown }> } = {}) {
  const urls: URL[] = [];
  const fetch = async (raw: string) => {
    const u = new URL(raw);
    urls.push(u);
    if (u.pathname === "/account.json") return new Response(JSON.stringify(opts.account ?? fx("account.json")), { status: 200 });
    const k = `${u.searchParams.get("departure_id")}-${u.searchParams.get("arrival_id")}`;
    const s = opts.searches?.[k];
    if (!s) return new Response(JSON.stringify(fx("no-results.json")), { status: 200 });
    return new Response(JSON.stringify(s.body), { status: s.status ?? 200 });
  };
  const deps = (now = NOW): VerifyDeps => ({ fetch, now: () => now, cache });
  const cache: VerifyDeps["cache"] = new Map();
  return { urls, deps, searches: () => urls.filter((u) => u.pathname === "/search.json") };
}

describe("parseTrip", () => {
  it("takes a round trip or two connected one-ways with real, upcoming, ordered dates", () => {
    expect(parseTrip(RT, NOW)).toEqual(RT);
    expect(parseTrip(OW2, NOW)).toEqual(OW2);
    expect(parseTrip({ ...RT, ret: "2027-02-01" }, NOW)).toBeNull(); // home before out
    expect(parseTrip({ ...RT, legs: [{ from: "IAD", to: "LIS", date: "2026-12-01" }] }, NOW)).toBeNull(); // past
    expect(parseTrip({ ...RT, legs: [{ from: "iad", to: "LIS", date: "2027-02-03" }] }, NOW)).toBeNull();
    expect(parseTrip({ ...RT, legs: [{ from: "IAD", to: "LIS", date: "2027-02-30" }] }, NOW)).toBeNull(); // not a day
    expect(parseTrip({ ...OW2, legs: [OW2.legs[0], { from: "OPO", to: "DCA", date: "2027-02-12" }] }, NOW)).toBeNull(); // not connected
    expect(parseTrip({ kind: "rt", legs: [] }, NOW)).toBeNull();
    expect(parseTrip(null, NOW)).toBeNull();
  });
});

describe("searchParams", () => {
  it("one Google Flights search per leg: round trip type 1 with its return day, one-way type 2, USD", () => {
    expect(searchParams(RT.legs[0], "2027-02-12")).toMatchObject({ engine: "google_flights", departure_id: "IAD", arrival_id: "LIS", outbound_date: "2027-02-03", return_date: "2027-02-12", type: "1", currency: "USD" });
    const ow = searchParams(OW2.legs[1], null);
    expect(ow).toMatchObject({ departure_id: "LIS", arrival_id: "DCA", outbound_date: "2027-02-12", type: "2" });
    expect("return_date" in ow).toBe(false);
  });
});

describe("cheapestMatch", () => {
  it("keeps only itineraries from the same airport on the same day to the same airport", () => {
    // $300 leaves DCA, $310 a day later, $320 lands in Porto: none of them is this trip
    expect(cheapestMatch(fx("rt-iad-lis.json"), RT.legs[0], "2027-02-12")).toMatchObject({ price: 571, stops: 1, airline: "United" });
  });

  it("needs the search to have been for the same dates, as a round trip when it is one", () => {
    const r = fx("rt-iad-lis.json") as SerpFlightsResponse;
    expect(cheapestMatch(r, RT.legs[0], "2027-02-13")).toBeNull();
    expect(cheapestMatch(r, RT.legs[0], null)).toBeNull(); // a round-trip answer never prices a one-way
    expect(cheapestMatch(fx("ow-iad-lis.json"), RT.legs[0], "2027-02-12")).toBeNull();
    expect(cheapestMatch({ ...r, search_parameters: undefined }, RT.legs[0], "2027-02-12")).toBeNull();
    expect(cheapestMatch(fx("no-results.json"), RT.legs[0], "2027-02-12")).toBeNull();
  });

  it("a connection's last flight must land at the trip's airport", () => {
    expect(cheapestMatch(fx("ow-lis-dca.json"), OW2.legs[1], null)).toMatchObject({ price: 333, stops: 1 });
    expect(cheapestMatch(fx("ow-lis-dca.json"), { ...OW2.legs[1], to: "IAD" }, null)).toBeNull();
  });
});

describe("runVerify", () => {
  it("is off without the key or the passcode in Vercel, and spends nothing", async () => {
    const s = fakeSerp();
    expect(await runVerify({ passcode: "sample-pass", trip: RT }, {}, s.deps())).toEqual({ status: 503, result: { status: "off" } });
    expect(await runVerify({ passcode: "sample-pass", trip: RT }, { SERPAPI_KEY: "k" }, s.deps())).toMatchObject({ result: { status: "off" } });
    expect(s.urls.length).toBe(0);
  });

  it("refuses a wrong or missing passcode before anything else", async () => {
    const s = fakeSerp();
    expect(await runVerify({ passcode: "nope", trip: RT }, ENV, s.deps())).toEqual({ status: 401, result: { status: "denied" } });
    expect(await runVerify({ trip: RT }, ENV, s.deps())).toMatchObject({ status: 401 });
    expect(await runVerify({ passcode: "sample-pass", ping: true }, ENV, s.deps())).toEqual({ status: 200, result: { status: "ready" } });
    expect(s.urls.length).toBe(0);
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abc", "abd")).toBe(false);
    expect(sameSecret("abc", "abcd")).toBe(false);
  });

  it("a round trip: one search, the matching price and the time it was checked; cached for the hour", async () => {
    const s = fakeSerp({ searches: { "IAD-LIS": { body: fx("rt-iad-lis.json") } } });
    const r = await runVerify({ passcode: "sample-pass", trip: RT }, ENV, s.deps());
    expect(r.status).toBe(200);
    expect(r.result).toMatchObject({ status: "live", price: 571, checkedAt: new Date(NOW).toISOString(), cached: false });
    expect(s.searches().length).toBe(1);
    const q = s.searches()[0].searchParams;
    expect(q.get("return_date")).toBe("2027-02-12");
    expect(q.get("api_key")).toBe(ENV.SERPAPI_KEY); // only ever sent to serpapi.com
    expect(s.searches()[0].host).toBe("serpapi.com");

    const again = await runVerify({ passcode: "sample-pass", trip: RT }, ENV, s.deps(NOW + CACHE_MS - 1));
    expect(again.result).toMatchObject({ status: "live", price: 571, cached: true });
    expect(s.searches().length).toBe(1);
    await runVerify({ passcode: "sample-pass", trip: RT }, ENV, s.deps(NOW + CACHE_MS));
    expect(s.searches().length).toBe(2);
  });

  it("2 tickets: two one-way searches, the sum of both real prices", async () => {
    const s = fakeSerp({ searches: { "IAD-LIS": { body: fx("ow-iad-lis.json") }, "LIS-DCA": { body: fx("ow-lis-dca.json") } } });
    const r = await runVerify({ passcode: "sample-pass", trip: OW2 }, ENV, s.deps());
    expect(r.result).toMatchObject({ status: "live", price: 289 + 333 });
    expect(s.searches().map((u) => u.searchParams.get("type"))).toEqual(["2", "2"]);
  });

  it("gone when nothing matches the trip; the second ticket isn't searched when the first is gone", async () => {
    const s = fakeSerp();
    expect((await runVerify({ passcode: "sample-pass", trip: RT }, ENV, s.deps())).result).toMatchObject({ status: "gone" });
    const s2 = fakeSerp({ searches: { "LIS-DCA": { body: fx("ow-lis-dca.json") } } });
    expect((await runVerify({ passcode: "sample-pass", trip: OW2 }, ENV, s2.deps())).result).toMatchObject({ status: "gone" });
    expect(s2.searches().length).toBe(1);
    // SerpApi's "no results" can also come with an error status: still gone, not broken
    const s3 = fakeSerp({ searches: { "IAD-LIS": { status: 400, body: fx("no-results.json") } } });
    expect((await runVerify({ passcode: "sample-pass", trip: RT }, ENV, s3.deps())).result).toMatchObject({ status: "gone" });
  });

  it(`stops at ${MONTHLY_STOP} searches a month without searching`, async () => {
    const at = (used: number) => fakeSerp({ account: { ...fx("account.json"), this_month_usage: used, total_searches_left: 250 - used }, searches: { "IAD-LIS": { body: fx("ow-iad-lis.json") }, "LIS-DCA": { body: fx("ow-lis-dca.json") } } });
    const full = at(MONTHLY_STOP);
    expect(await runVerify({ passcode: "sample-pass", trip: RT }, ENV, full.deps())).toEqual({ status: 429, result: { status: "limit", used: MONTHLY_STOP } });
    expect(full.searches().length).toBe(0);
    // one search left before the stop: enough for a round trip, not for 2 tickets
    const near = at(MONTHLY_STOP - 1);
    expect((await runVerify({ passcode: "sample-pass", trip: OW2 }, ENV, near.deps())).result.status).toBe("limit");
    expect(near.searches().length).toBe(0);
    // an account answer without the usage counts as no room: never search blind
    const blind = fakeSerp({ account: {} });
    expect((await runVerify({ passcode: "sample-pass", trip: RT }, ENV, blind.deps())).result.status).toBe("limit");
  });

  it("errors are errors, not prices, and are not cached", async () => {
    const s = fakeSerp({ searches: { "IAD-LIS": { status: 500, body: { error: "Internal" } } } });
    expect(await runVerify({ passcode: "sample-pass", trip: RT }, ENV, s.deps())).toEqual({ status: 502, result: { status: "error" } });
    await runVerify({ passcode: "sample-pass", trip: RT }, ENV, s.deps());
    expect(s.searches().length).toBe(2);
    expect((await runVerify({ passcode: "sample-pass", trip: { kind: "rt" } }, ENV, s.deps())).result.status).toBe("bad");
  });
});
