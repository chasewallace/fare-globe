// Verify live (api/verify.ts) against sample SerpApi and Ignav responses (test/fixtures/serpapi, test/fixtures/ignav).
// Never calls SerpApi or Ignav.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CACHE_MS, cheapestMatch, ignavBody, ignavMatch, MONTHLY_STOP, parseTrip, runVerify, sameSecret, searchParams, sourcesFor, type IgnavResponse, type SerpFlightsResponse, type VerifyDeps } from "../api/verify";

const FIX = join(__dirname, "fixtures", "serpapi");
const fx = (name: string) => JSON.parse(readFileSync(join(FIX, name), "utf8"));
const ifx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "ignav", name), "utf8"));
const IERR = ifx("errors.json") as Record<string, unknown>;
const NOW = Date.parse("2026-12-13T19:00:00Z");
const ENV = { SERPAPI_KEY: "FAKE_serpapi_key_not_real", VERIFY_PASSCODE: "sample-pass" };
const RT = { kind: "rt", legs: [{ from: "IAD", to: "LIS", date: "2027-02-03" }], ret: "2027-02-12" };
const OW2 = { kind: "ow2", legs: [{ from: "IAD", to: "LIS", date: "2027-02-03" }, { from: "LIS", to: "DCA", date: "2027-02-12" }] };

/** A fake SerpApi: the account answer plus search answers by "from-to" key; records every URL. */
function fakeSerp(opts: { account?: unknown; searches?: Record<string, { status?: number; body: unknown }>; ignav?: Record<string, { status?: number; body: unknown }> } = {}) {
  const urls: URL[] = [];
  const posts: { url: URL; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const post = async (raw: string, body: unknown, headers: Record<string, string>) => {
    const u = new URL(raw);
    const b = body as Record<string, unknown>;
    posts.push({ url: u, body: b, headers });
    const s = opts.ignav?.[`${b.origin}-${b.destination}`];
    if (!s) return new Response(JSON.stringify(IERR.route_not_found), { status: 404 });
    return new Response(JSON.stringify(s.body), { status: s.status ?? 200 });
  };
  const fetch = async (raw: string) => {
    const u = new URL(raw);
    urls.push(u);
    if (u.pathname === "/account.json") return new Response(JSON.stringify(opts.account ?? fx("account.json")), { status: 200 });
    const k = `${u.searchParams.get("departure_id")}-${u.searchParams.get("arrival_id")}`;
    const s = opts.searches?.[k];
    if (!s) return new Response(JSON.stringify(fx("no-results.json")), { status: 200 });
    return new Response(JSON.stringify(s.body), { status: s.status ?? 200 });
  };
  const deps = (now = NOW): VerifyDeps => ({ fetch, post, now: () => now, cache });
  const cache: VerifyDeps["cache"] = new Map();
  return { urls, posts, deps, searches: () => urls.filter((u) => u.pathname === "/search.json") };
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

const IENV = { IGNAV_KEY: "FAKE_ignav_key_not_real", VERIFY_PASSCODE: "sample-pass" };
const BOTH = { ...ENV, ...IENV };

describe("ignavMatch", () => {
  it("a round trip must match both directions, same airports and days, verified, in USD", () => {
    const m = ignavMatch(ifx("rt-iad-lis.json"), RT.legs[0], "2027-02-12");
    // $540 DCA, $545 next day, $550 Porto, $555 home to DCA, $560 home a day late, $565 estimated: all skipped
    expect(m.leg).toMatchObject({ price: 580, stops: 1, source: "ignav", returnMatched: true });
    expect(ignavMatch(ifx("rt-iad-lis.json"), RT.legs[0], "2027-02-13").leg).toBeNull();
    expect(ignavMatch(ifx("rt-iad-lis.json"), RT.legs[0], null).leg).toBeNull(); // a round-trip answer never prices a one-way
    const eur = ignavMatch(ifx("rt-iad-lis-eur.json"), RT.legs[0], "2027-02-12");
    expect(eur).toEqual({ leg: null, wrongCurrency: true });
  });

  it("a one-way's last flight must land at the trip's airport; codes may come as objects", () => {
    expect(ignavMatch(ifx("ow-lis-dca.json"), OW2.legs[1], null).leg).toMatchObject({ price: 342, stops: 1 });
    const r = ifx("ow-lis-dca.json") as IgnavResponse;
    const seg = r.itineraries![1].outbound!.segments!;
    seg[0].departure_airport = { iata: "LIS" };
    seg[1].arrival_airport = { code: "DCA" };
    expect(ignavMatch(r, OW2.legs[1], null).leg).toMatchObject({ price: 342 });
  });

  it("asks for the same trip, one adult; the key goes in a header, never the body", () => {
    expect(ignavBody(RT.legs[0], "2027-02-12")).toEqual({ origin: "IAD", destination: "LIS", departure_date: "2027-02-03", return_date: "2027-02-12", adults: 1 });
    expect(ignavBody(OW2.legs[1], null)).toEqual({ origin: "LIS", destination: "DCA", departure_date: "2027-02-12", adults: 1 });
  });
});

describe("live sources in order", () => {
  it("sources come from the keys set in Vercel, SerpApi first unless LIVE_ORDER says otherwise", () => {
    const d = fakeSerp().deps();
    expect(sourcesFor(BOTH, d).map((x) => x.name)).toEqual(["serpapi", "ignav"]);
    expect(sourcesFor({ ...BOTH, LIVE_ORDER: "ignav, serpapi" }, d).map((x) => x.name)).toEqual(["ignav", "serpapi"]);
    expect(sourcesFor({ ...BOTH, LIVE_ORDER: "nonsense" }, d).map((x) => x.name)).toEqual(["serpapi", "ignav"]);
    expect(sourcesFor(IENV, d).map((x) => x.name)).toEqual(["ignav"]);
    expect(sourcesFor({ VERIFY_PASSCODE: "x" }, d)).toEqual([]);
  });

  it("Ignav alone works: one POST to ignav.com with the key in X-Api-Key, return flight matched", async () => {
    const s = fakeSerp({ ignav: { "IAD-LIS": { body: ifx("rt-iad-lis.json") } } });
    const r = await runVerify({ passcode: "sample-pass", trip: RT }, IENV, s.deps());
    expect(r.result).toMatchObject({ status: "live", price: 580, sources: ["ignav"], returnMatched: true });
    expect(s.posts.length).toBe(1);
    expect(s.posts[0].url.href).toBe("https://ignav.com/api/fares/round-trip");
    expect(s.posts[0].headers["X-Api-Key"]).toBe(IENV.IGNAV_KEY);
    expect(JSON.stringify(s.posts[0].body)).not.toContain(IENV.IGNAV_KEY);
    expect(s.urls.length).toBe(0); // SerpApi isn't set up, so never called
  });

  it("SerpApi first; its round-trip price says the return flight wasn't matched", async () => {
    const s = fakeSerp({ searches: { "IAD-LIS": { body: fx("rt-iad-lis.json") } }, ignav: { "IAD-LIS": { body: ifx("rt-iad-lis.json") } } });
    const r = await runVerify({ passcode: "sample-pass", trip: RT }, BOTH, s.deps());
    expect(r.result).toMatchObject({ status: "live", price: 571, sources: ["serpapi"], returnMatched: false });
    expect(s.posts.length).toBe(0);
  });

  it("SerpApi at its monthly stop hands the trip to Ignav", async () => {
    const s = fakeSerp({ account: { ...fx("account.json"), this_month_usage: MONTHLY_STOP, total_searches_left: 10 }, ignav: { "IAD-LIS": { body: ifx("rt-iad-lis.json") } } });
    const r = await runVerify({ passcode: "sample-pass", trip: RT }, BOTH, s.deps());
    expect(r.result).toMatchObject({ status: "live", price: 580, sources: ["ignav"] });
    expect(s.searches().length).toBe(0);
  });

  it("SerpApi failing hands the trip to Ignav; both failing is an error, not a price", async () => {
    const s = fakeSerp({ searches: { "IAD-LIS": { status: 500, body: { error: "Internal" } } }, ignav: { "IAD-LIS": { body: ifx("rt-iad-lis.json") } } });
    expect((await runVerify({ passcode: "sample-pass", trip: RT }, BOTH, s.deps())).result).toMatchObject({ status: "live", sources: ["ignav"] });
    const s2 = fakeSerp({ searches: { "IAD-LIS": { status: 500, body: { error: "Internal" } } }, ignav: { "IAD-LIS": { status: 424, body: IERR.upstream } } });
    expect(await runVerify({ passcode: "sample-pass", trip: RT }, BOTH, s2.deps())).toEqual({ status: 502, result: { status: "error" } });
  });

  it("gone on SerpApi is asked again on Ignav, so one source's miss doesn't hide a trip", async () => {
    const s = fakeSerp({ ignav: { "IAD-LIS": { body: ifx("rt-iad-lis.json") } } }); // SerpApi: no results
    expect((await runVerify({ passcode: "sample-pass", trip: RT }, BOTH, s.deps())).result).toMatchObject({ status: "live", price: 580, sources: ["ignav"] });
    const s2 = fakeSerp(); // neither has it
    expect((await runVerify({ passcode: "sample-pass", trip: RT }, BOTH, s2.deps())).result).toMatchObject({ status: "gone" });
    expect(s2.searches().length).toBe(1);
    expect(s2.posts.length).toBe(1);
  });

  it("Ignav out of free requests or at Chase's spend limit is a limit, never a charge past it", async () => {
    for (const code of ["billing_required", "monthly_spend_limit_reached"]) {
      const s = fakeSerp({ ignav: { "IAD-LIS": { status: code === "billing_required" ? 402 : 429, body: IERR[code] } } });
      expect((await runVerify({ passcode: "sample-pass", trip: RT }, IENV, s.deps())).result.status).toBe("limit");
    }
  });

  it("an answer in another currency is an error, not a converted price", async () => {
    const s = fakeSerp({ ignav: { "IAD-LIS": { body: ifx("rt-iad-lis-eur.json") } } });
    expect((await runVerify({ passcode: "sample-pass", trip: RT }, IENV, s.deps())).result.status).toBe("error");
  });

  it("2 tickets can be priced by two sources when the first runs out halfway", async () => {
    // one SerpApi search left: it prices the first ticket, Ignav the second
    const s = fakeSerp({
      account: { ...fx("account.json"), this_month_usage: MONTHLY_STOP - 1, total_searches_left: 11 },
      searches: { "IAD-LIS": { body: fx("ow-iad-lis.json") }, "LIS-DCA": { body: fx("ow-lis-dca.json") } },
      ignav: { "LIS-DCA": { body: ifx("ow-lis-dca.json") } },
    });
    let used = MONTHLY_STOP - 1;
    const d = s.deps();
    const fetch0 = d.fetch;
    d.fetch = async (u) => {
      if (new URL(u).pathname === "/account.json") return new Response(JSON.stringify({ this_month_usage: used, total_searches_left: 250 - used }));
      used++;
      return fetch0(u);
    };
    const r = await runVerify({ passcode: "sample-pass", trip: OW2 }, BOTH, d);
    expect(r.result).toMatchObject({ status: "live", price: 289 + 342, sources: ["serpapi", "ignav"] });
    expect(s.searches().length).toBe(1);
    expect(s.posts.length).toBe(1);
  });
});
