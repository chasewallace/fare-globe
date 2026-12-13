import { describe, it, expect } from "vitest";
import { buildUrl, createClient, assertNotRub, RequestCapError } from "../scripts/lib/tp";

const FAKE_TOKEN = "FAKE_test_token_not_real_zzz"; // deliberately not hex so the secret scan stays clean

function mockFetch(responder: (url: string, init: RequestInit) => { status?: number; body: unknown }) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    const r = responder(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), get t() { return t; } };
}

describe("buildUrl", () => {
  it("always includes currency=usd, and market=us when none is given", () => {
    const u = new URL(buildUrl("/aviasales/v3/prices_for_dates", { origin: "WAS" }));
    expect(u.searchParams.get("currency")).toBe("usd");
    expect(u.searchParams.get("market")).toBe("us");
  });
  it("keeps an explicit non-ru market (inbound legs) and still forces currency=usd", () => {
    for (const m of ["gb", "cl", "ar", "mx", "US"]) {
      const u = new URL(buildUrl("/x", { market: m, destination: "WAS" }));
      expect(u.searchParams.get("market")).toBe(m.toLowerCase());
      expect(u.searchParams.get("currency")).toBe("usd");
    }
  });
  it("market param is present on every URL (never omitted)", () => {
    for (const p of [{}, { market: undefined }, { market: "gb" }]) {
      expect(new URL(buildUrl("/x", p)).searchParams.has("market")).toBe(true);
    }
  });
  it("rejects a conflicting currency, market ru, or a malformed market", () => {
    expect(() => buildUrl("/x", { currency: "rub" })).toThrow();
    expect(() => buildUrl("/x", { currency: "eur" })).toThrow();
    expect(() => buildUrl("/x", { market: "ru" })).toThrow();
    expect(() => buildUrl("/x", { market: "RU" })).toThrow();
    expect(() => buildUrl("/x", { market: "" })).toThrow();
    expect(() => buildUrl("/x", { market: "usa" })).toThrow();
  });
  it("refuses a token query param", () => {
    expect(() => buildUrl("/x", { token: "t" })).toThrow();
  });
});

describe("client", () => {
  it("every outbound request has currency=usd, market=us, and token only in the header", async () => {
    const clock = fakeClock();
    const m = mockFetch(() => ({ body: { success: true, data: [], currency: "usd" } }));
    const logs: string[] = [];
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: (l) => logs.push(l), ...clock });
    await c.get("/v2/prices/latest", { origin: "WAS" });
    await c.paginate("/aviasales/v3/prices_for_dates", { origin: "WAS", limit: 1000 }, 3);
    expect(m.calls.length).toBe(2);
    for (const call of m.calls) {
      const u = new URL(call.url);
      expect(u.searchParams.get("currency")).toBe("usd");
      expect(u.searchParams.get("market")).toBe("us");
      expect(call.url).not.toContain(FAKE_TOKEN);
      expect(call.headers["X-Access-Token"]).toBe(FAKE_TOKEN);
    }
    expect(c.count).toBe(2);
  });

  it("token never appears in logged URLs, log lines, or error messages", async () => {
    const clock = fakeClock();
    // Server echoes the token back in an error body: must be redacted.
    const m = mockFetch(() => ({ status: 500, body: { error: `bad token ${FAKE_TOKEN}` } }));
    const logs: string[] = [];
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: (l) => logs.push(l), ...clock });
    let msg = "";
    try {
      await c.get("/v2/prices/latest", { origin: "WAS" });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("HTTP 500");
    expect(msg).not.toContain(FAKE_TOKEN);
    for (const l of [...logs, ...c.loggedUrls]) expect(l).not.toContain(FAKE_TOKEN);
  });

  it("retries 429 with exponential backoff", async () => {
    const clock = fakeClock();
    let n = 0;
    const m = mockFetch(() => (++n <= 2 ? { status: 429, body: {} } : { body: { data: [] } }));
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: () => {}, baseBackoffMs: 1000, ...clock });
    await c.get("/x", {});
    expect(m.calls.length).toBe(3);
    expect(c.count).toBe(3);
    expect(clock.t).toBeGreaterThanOrEqual(1000 + 2000);
  });

  it("throttles to at most 5 requests per second", async () => {
    const clock = fakeClock();
    const startTimes: number[] = [];
    const m = mockFetch(() => {
      startTimes.push(clock.now());
      return { body: { data: [] } };
    });
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: () => {}, ...clock });
    for (let i = 0; i < 12; i++) await c.get("/x", {});
    for (let i = 5; i < startTimes.length; i++) {
      expect(startTimes[i] - startTimes[i - 5]).toBeGreaterThanOrEqual(1000);
    }
  });

  it("caps pages per paginated query", async () => {
    const clock = fakeClock();
    const m = mockFetch(() => ({ body: { data: [{ price: 1 }] } }));
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: () => {}, ...clock });
    const r = await c.paginate("/x", {}, 4);
    expect(m.calls.length).toBe(4);
    expect(r.hitCap).toBe(true);
  });

  it("aborts hard before reaching the request cap", async () => {
    const clock = fakeClock();
    const m = mockFetch(() => ({ body: { data: [] } }));
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: () => {}, maxRequests: 10, ...clock });
    await expect(async () => {
      for (let i = 0; i < 20; i++) await c.get("/x", {});
    }).rejects.toThrow(RequestCapError);
    expect(m.calls.length).toBe(9);
  });

  it("throws if a response is in RUB or market ru", async () => {
    const clock = fakeClock();
    const m = mockFetch(() => ({ body: { success: true, data: [], currency: "rub" } }));
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: () => {}, ...clock });
    await expect(c.get("/x", {})).rejects.toThrow(/RUB/);
    expect(() => assertNotRub({ data: [{ market: "ru" }] })).toThrow();
    expect(() => assertNotRub({ data: { "2027-01-01": { currency: "RUB" } } })).toThrow();
    expect(() => assertNotRub({ currency: "usd", data: [{ price: 1 }] })).not.toThrow();
    // GraphQL shape: data -> alias -> rows
    expect(() => assertNotRub({ data: { a1: [{ currency: "rub" }] } })).toThrow();
    expect(() => assertNotRub({ data: { a1: [{ value: 1 }] } })).not.toThrow();
  });

  it("market=ru response from a gb-market request still throws", async () => {
    const clock = fakeClock();
    const m = mockFetch(() => ({ body: { success: true, data: [{ price: 5, market: "ru" }] } }));
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: () => {}, ...clock });
    await expect(c.get("/x", { market: "gb" })).rejects.toThrow(/market ru/);
  });

  it("every call (GET and POST, any market) carries currency=usd and an explicit market", async () => {
    const clock = fakeClock();
    const m = mockFetch(() => ({ body: { data: [] } }));
    const c = createClient({ token: FAKE_TOKEN, fetchImpl: m.fn, log: () => {}, ...clock });
    await c.get("/v2/prices/latest", { destination: "WAS", market: "gb" });
    await c.get("/v2/prices/latest", { destination: "WAS" });
    await c.post("/graphql/v1/query", { market: "cl" }, { query: "{ x }" });
    expect(m.calls.map((x) => new URL(x.url).searchParams.get("market"))).toEqual(["gb", "us", "cl"]);
    for (const call of m.calls) expect(new URL(call.url).searchParams.get("currency")).toBe("usd");
    await expect(c.get("/x", { market: "ru" })).rejects.toThrow();
    expect(m.calls.length).toBe(3); // the ru call was never sent
  });
});
