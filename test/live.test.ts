// POST /api/live (Audit 4, 3.3; Audit 3, 4.3's eight results; C39 to C51). SerpApi is a fake: nothing here
// reaches the network. The secrets are built from pieces at run time and look like nothing real.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { answerKey, flightsOf, LIVE_OPS, parseRequest, POST, runLive, type D1, type LiveAnswer as ApiAnswer, type LiveDeps, type LiveEnv, type LiveRequest as ApiRequest, type SerpResponse } from "../api/live";
import { fakeD1 } from "../scripts/lib/fake-d1";
import type { LiveAnswer, LiveRequest } from "../ui/src/live/contract";

const now = Date.UTC(2026, 11, 27, 19, 14);
const KEY = ["not", "a", "real", "serp", "key", "x".repeat(8)].join("-");
const PASS = ["five", "random", "words", "go", "here"].join("-"); // 24 characters
const env: LiveEnv = { SERPAPI_KEY: KEY, VERIFY_PASSCODE: PASS };
const sample = JSON.parse(readFileSync("test/fixtures/serpapi/rt-iad-lis.json", "utf8")) as SerpResponse;
const account = readFileSync("test/fixtures/serpapi/account.json", "utf8");
const trip = (o: Partial<ApiRequest> = {}) => JSON.stringify({ op: "list", from: ["BWI", "DCA", "IAD"], to: ["LIS"], out: "2027-05-08", back: "2027-05-16", adults: 1, ...o });

/** A ledger on Cloudflare's local D1 stand-in, and a SerpApi that answers from the sample file. */
function world(o: { serp?: (u: URL) => Response | Promise<Response>; used?: [number, number?]; d1Down?: boolean } = {}) {
  const cf = fakeD1(join(mkdtempSync(join(tmpdir(), "live-")), "d1.sqlite"));
  cf.db.exec(readFileSync("migrations/0008_live.sql", "utf8"));
  if (o.used) cf.db.prepare("INSERT INTO live_spend VALUES ('seed', ?, 'tap', 'seed', ?)").run(now - (o.used[1] ?? 5 * 86_400_000), o.used[0]);
  let dbCalls = 0;
  const d1: D1 = async (sql, params = []) => {
    dbCalls++;
    if (o.d1Down) throw new Error("D1 is down");
    return cf.rest.query(sql, params.map(String)); // as Cloudflare documents them: strings
  };
  const searches: URL[] = [];
  const deps: LiveDeps = {
    d1, now: () => now,
    fetch: async (url) => {
      const u = new URL(url);
      if (u.pathname === "/account.json") return new Response(account, { status: 200 });
      searches.push(u);
      return o.serp ? o.serp(u) : new Response(JSON.stringify(sample), { status: 200 });
    },
  };
  return { cf, deps, searches, get dbCalls() { return dbCalls; }, spent: () => (cf.db.prepare("SELECT COALESCE(SUM(n), 0) n FROM live_spend").get() as { n: number }).n };
}

describe("A3 4.3's eight results", () => {
  it("1. no passcode, four wrong ones, and a short one set as the real one: all refused, 0 searches, 0 database calls", async () => {
    const w = world();
    const tries: [string | null, LiveEnv][] = [[null, env], ["", env], ["five-random-words-go-her", env], [PASS + " ", env], [PASS.toUpperCase(), env], ["1234", { ...env, VERIFY_PASSCODE: "1234" }]];
    for (const [pass, e] of tries) expect(await runLive(pass, trip(), e, w.deps)).toEqual({ status: 401, body: { status: "denied" } });
    expect([w.searches.length, w.dbCalls]).toEqual([0, 0]);
  });
  it("2. 235 used, 40 different trips at once: 5 searches, and it stops at 240", async () => {
    const w = world({ used: [235] });
    const days = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2027, 4, 1 + i)).toISOString().slice(0, 10));
    const r = await Promise.all(days.map((d) => runLive(PASS, trip({ out: d, back: "2027-07-01" }), env, w.deps)));
    expect([r.filter((x) => x.body.status === "live").length, w.searches.length, w.spent()]).toEqual([5, 5, 240]);
    expect(r.filter((x) => x.body.status === "limit").every((x) => typeof x.body.nextAt === "number")).toBe(true);
  });
  it("3. 12 used in the last day, 40 at once: 8 searches, it stops at 20", async () => {
    const w = world({ used: [12, 2 * 3_600_000] });
    const days = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2027, 4, 1 + i)).toISOString().slice(0, 10));
    await Promise.all(days.map((d) => runLive(PASS, trip({ out: d, back: "2027-07-01" }), env, w.deps)));
    expect(w.searches.length).toBe(8);
  });
  it("4. the same trip 40 times at once: 1 search; the rest are busy, then read its answer", async () => {
    const w = world();
    const first = await Promise.all(Array.from({ length: 40 }, () => runLive(PASS, trip(), env, w.deps)));
    // Each one either reads the first one's answer or is told `busy` (the phone asks again every 3 seconds).
    expect(first.every((x) => x.body.status === "live" || x.body.status === "busy")).toBe(true);
    expect(w.searches.length).toBe(1);
    const again = await Promise.all(Array.from({ length: 39 }, () => runLive(PASS, trip(), env, w.deps)));
    expect(again.every((x) => x.body.status === "live" && x.body.flights?.length)).toBe(true);
    expect(w.searches.length).toBe(1);
  });
  it("5. the three DC airports in another order: the same answer, 0 searches", async () => {
    const w = world();
    const a = await runLive(PASS, trip(), env, w.deps);
    const b = await runLive(PASS, trip({ from: ["IAD", "BWI", "DCA"] }), env, w.deps);
    expect([b.body.flights, w.searches.length]).toEqual([a.body.flights, 1]);
  });
  it("6. D1 down: 0 searches, no ledger, no spending", async () => {
    const w = world({ d1Down: true });
    expect((await runLive(PASS, trip(), env, w.deps)).body).toEqual({ status: "error" });
    expect(w.searches.length).toBe(0);
  });
  it("7. 21 malformed requests: 21 refused, 0 searches", async () => {
    const w = world();
    const bad = [
      "", "{", "[]", "null", JSON.stringify({ ...JSON.parse(trip()), passcode: undefined }).replace("list", "fly"),
      trip({ from: [] }), trip({ from: ["WAS1"] }), trip({ from: ["rail:WAS"] as never }), trip({ to: ["IAD"] }), trip({ from: Array(8).fill("IAD") }),
      trip({ adults: 0 }), trip({ adults: 1.5 }), trip({ adults: 10 }), trip({ out: "2027-02-30" }), trip({ out: "2026-12-01" }),
      trip({ back: "2027-05-01" }), trip({ stops: 1 as never }), trip({ noBasic: false as never }), trip({ op: "returns" }), trip({ op: "calendar" }),
      trip({ pad: "x".repeat(1000) } as never),
    ];
    expect(bad).toHaveLength(21);
    for (const b of bad) expect((await runLive(PASS, b, env, w.deps)).body, b.slice(0, 60)).toEqual({ status: "bad" });
    expect(w.searches.length).toBe(0);
  });
  it("8. no answer, header or log line carries the key, a token or the passcode, even when the connection fails with the key in its message", async () => {
    const logs: string[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.join(" ")));
    const w = world({ serp: (u) => { throw new Error(`connect ECONNREFUSED ${u.href}`); } });
    const r = await runLive(PASS, trip(), env, w.deps);
    const all = JSON.stringify(r) + logs.join("\n");
    expect(r.body).toEqual({ status: "error" });
    for (const s of [KEY, PASS, "api_key"]) expect(all).not.toContain(s);
  });
  afterEach(() => vi.restoreAllMocks());
});

describe("the rest of 3.3", () => {
  it("no key yet: off, and nothing else ran", async () => {
    const w = world();
    expect(await runLive(PASS, trip(), { VERIFY_PASSCODE: PASS }, w.deps)).toEqual({ status: 503, body: { status: "off" } });
    expect([w.searches.length, w.dbCalls]).toEqual([0, 0]);
  });
  it("a live answer: every flight with its legs, Google's range and link, the real check time, and what's left", async () => {
    const w = world({ serp: () => new Response(JSON.stringify({ ...sample, search_metadata: { status: "Success", processed_at: "2026-12-27 19:10:02 UTC", google_flights_url: "https://www.google.com/travel/flights?tfs=x" }, price_insights: { typical_price_range: [520, 760] } })) });
    const r = await runLive(PASS, trip(), env, w.deps);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "live", checkedAt: "2026-12-27T19:10:02.000Z", usual: [520, 760], google: "https://www.google.com/travel/flights?tfs=x", left: 19, nextAt: null });
    expect(r.body.flights!.length).toBeGreaterThan(2);
    expect(r.body.flights![1].legs).toEqual([
      { from: "IAD", to: "EWR", departs: "2027-02-03T17:10", arrives: "2027-02-03T18:25", minutes: 75, airline: "UA", number: "UA 1", layover: 155 },
      { from: "EWR", to: "LIS", departs: "2027-02-03T21:00", arrives: "2027-02-04T09:00", minutes: 420, airline: "UA", number: "UA 2", layover: null },
    ]);
    const kept = w.cf.db.prepare("SELECT op, checked_at, expires_at FROM live_answers").get() as Record<string, string>;
    expect(kept).toEqual({ op: "list", checked_at: "2026-12-27T19:10:02.000Z", expires_at: new Date(now + 3_600_000).toISOString() });
  });
  it("asks SerpApi with every DC airport in one search, and the flights home with the departure token", async () => {
    const w = world();
    await runLive(PASS, trip({ stops: 2, noBasic: true }), env, w.deps);
    await runLive(PASS, trip({ op: "returns", next: "TOKEN_abc-1=" }), env, w.deps);
    const [list, back] = w.searches.map((u) => Object.fromEntries(u.searchParams));
    expect(list).toMatchObject({ engine: "google_flights", departure_id: "BWI,DCA,IAD", arrival_id: "LIS", outbound_date: "2027-05-08", return_date: "2027-05-16", type: "1", adults: "1", stops: "2", exclude_basic: "true", currency: "USD" });
    expect(list.departure_token).toBeUndefined();
    expect(back).toMatchObject({ departure_token: "TOKEN_abc-1=" });
  });
  it("the same search already running: busy, with no second search", async () => {
    const w = world();
    const k = answerKey(parseRequest(trip(), now)!);
    w.cf.db.prepare("INSERT INTO live_spend VALUES ('inflight', ?, 'tap', ?, 1)").run(now - 5000, k);
    expect(await runLive(PASS, trip(), env, w.deps)).toEqual({ status: 429, body: { status: "busy" } });
    expect(w.searches.length).toBe(0);
  });
  it("no results is an answer: none, kept for an hour, and it counted", async () => {
    const w = world({ serp: () => new Response(readFileSync("test/fixtures/serpapi/no-results.json", "utf8"), { status: 400 }) });
    expect((await runLive(PASS, trip(), env, w.deps)).body).toMatchObject({ status: "none", flights: [] });
    expect(await runLive(PASS, trip(), env, w.deps)).toMatchObject({ body: { status: "none" } });
    expect([w.searches.length, w.spent()]).toEqual([1, 1]);
  });
  it("a failed search gives its slot back; one that ran out of time keeps it", async () => {
    const failed = world({ serp: () => new Response("{}", { status: 500 }) });
    expect((await runLive(PASS, trip(), env, failed.deps)).body).toEqual({ status: "error" });
    expect(failed.spent()).toBe(0);
    const slow = world({ serp: () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); } });
    expect((await runLive(PASS, trip(), env, slow.deps)).body).toEqual({ status: "error" });
    expect(slow.spent()).toBe(1);
  });
  it("SerpApi says fewer than 10 would be left: the slot goes back, limit", async () => {
    const w = world();
    w.deps.fetch = async (url) => (new URL(url).pathname === "/account.json" ? new Response(JSON.stringify({ total_searches_left: 10 })) : (w.searches.push(new URL(url)), new Response("{}")));
    expect((await runLive(PASS, trip(), env, w.deps)).body).toMatchObject({ status: "limit" });
    expect([w.searches.length, w.spent()]).toEqual([0, 0]);
  });
  it("any day from today in Hawaii onward (C51)", () => {
    const late = Date.UTC(2026, 11, 28, 5); // 7 PM in Hawaii on December 27, already the 28th in UTC
    expect(parseRequest(trip({ out: "2026-12-27", back: undefined }), late)).not.toBeNull();
    expect(parseRequest(trip({ out: "2026-12-26", back: undefined }), late)).toBeNull();
  });
  it("one key per search: airports sorted, unknown fields dropped", () => {
    const a = parseRequest(trip({ extra: 1 } as never), now)!, b = parseRequest(trip({ from: ["IAD", "DCA", "BWI"] }), now)!;
    expect([answerKey(a) === answerKey(b), "extra" in a, LIVE_OPS]).toEqual([true, false, ["list", "returns"]]);
  });
  it("a flight whose legs can't be read whole is left out, never guessed", () => {
    const f = flightsOf({ best_flights: [{ price: 500, flights: [{ departure_airport: { id: "IAD", time: "2027-05-08 22:15" }, arrival_airport: { id: "LIS" }, duration: 425 }] }] }, "list");
    expect(f).toEqual([]);
  });
  it("the handler always answers JSON, and never answers a GET", async () => {
    const r = await POST(new Request("https://x/api/live", { method: "POST", body: trip() }));
    expect([r.status, r.headers.get("content-type"), await r.json()]).toEqual([401, "application/json; charset=utf-8", { status: "denied" }]);
  });
  it("matches ui/src/live/contract.ts", () => {
    const req: LiveRequest = {} as ApiRequest, ans: LiveAnswer = {} as ApiAnswer;
    const back: ApiRequest = {} as LiveRequest, ans2: ApiAnswer = {} as LiveAnswer;
    expect([req, ans, back, ans2]).toHaveLength(4);
  });
});
