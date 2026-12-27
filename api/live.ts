// Live checks (Audit 4, 3.3; Audit 2, 4.9; Audit 3, 4.3). POST /api/live: one Google Flights search through
// SerpApi when Chase taps `Check live`, behind five layers (C148, in Audit 3's order): Vercel's login, one
// firewall rule (20 a minute per address), a passcode of 20 characters or more in the `x-antipode-pass` header,
// answers kept in D1 (`live_answers`, reused until `expires_at`), and a slot taken in the `live_spend` ledger
// BEFORE every search, in one SQL statement (RESERVE below), so no race can pass the budget.
//
// Self-contained on purpose (no imports): Vercel compiles each file in api/ on its own. The build imports the
// budget functions from here, so there is one copy. The body matches ui/src/live/contract.ts (test/live.test.ts
// checks it). Keys come from the environment only: SERPAPI_KEY, VERIFY_PASSCODE, CF_ACCOUNT_ID,
// CF_D1_DATABASE_ID, CF_API_TOKEN. SerpApi takes its key in the address and nowhere else, so no address and no
// error's text is ever logged or answered. Every answer is JSON (C47): a 401 that isn't JSON is Vercel's.

export const LIVE_CAPS = { tap: [20, 240], build: [5, 75], rail: [3, 20] } as const; // searches in any 24 hours, in any 31 days
export type Who = keyof typeof LIVE_CAPS;
/** One row back = go. Every number is CAST: Cloudflare's HTTP API lists `params` as strings, and SQLite calls 300 <= '20' true. */
export const RESERVE = `WITH s AS (SELECT at, who, key, n FROM live_spend WHERE at > CAST(?2 AS INTEGER) - 2678400000 AND id <> ?1)
INSERT INTO live_spend (id, at, who, key, n) SELECT ?1, CAST(?2 AS INTEGER), ?3, ?4, CAST(?5 AS INTEGER)
WHERE (SELECT COALESCE(SUM(n), 0) FROM s) + CAST(?5 AS INTEGER) <= 240
  AND (SELECT COALESCE(SUM(n), 0) FROM s WHERE who = ?3) + CAST(?5 AS INTEGER) <= CAST(?7 AS INTEGER)
  AND (SELECT COALESCE(SUM(n), 0) FROM s WHERE who = ?3 AND at > CAST(?2 AS INTEGER) - 86400000) + CAST(?5 AS INTEGER) <= CAST(?6 AS INTEGER)
  AND NOT EXISTS (SELECT 1 FROM s WHERE key = ?4 AND at > CAST(?2 AS INTEGER) - 20000)
ON CONFLICT (id) DO UPDATE SET at = at RETURNING id`;
export type D1 = (sql: string, params?: unknown[]) => Promise<Record<string, any>[]>; // throws on any failure

/** The slot's id, or null: no search. If D1 fails this throws, and there is no search either. */
export async function reserve(d1: D1, who: Who, key: string, n: number, now = Date.now()): Promise<string | null> {
  const id = crypto.randomUUID(); // made here for each request, never taken from the phone
  return (await d1(RESERVE, [id, now, who, key, n, ...LIVE_CAPS[who]])).length ? id : null;
}
/** Set the slot to what was really spent. An absolute number, so a repeated request does no harm. */
export const settle = (d1: D1, id: string, spent: number) =>
  spent > 0 ? d1("UPDATE live_spend SET n = CAST(?2 AS INTEGER) WHERE id = ?1", [id, spent]) : d1("DELETE FROM live_spend WHERE id = ?1", [id]);

type Slot = { at: number; who: string; n: number };
const DAY = 86_400_000, MONTH = 31 * DAY, sum = (r: Slot[]) => r.reduce((t, x) => t + x.n, 0);
export const slots = (d1: D1, now = Date.now()) => d1("SELECT at, who, n FROM live_spend WHERE at > CAST(?1 AS INTEGER)", [now - MONTH]) as unknown as Promise<Slot[]>;
/** How many searches would go through right now. The only "left" number the app shows. */
export function left(rows: Slot[], who: Who, now: number): number {
  const all = rows.filter((r) => r.at > now - MONTH), mine = all.filter((r) => r.who === who);
  return Math.max(0, Math.min(240 - sum(all), LIVE_CAPS[who][1] - sum(mine), LIVE_CAPS[who][0] - sum(mine.filter((r) => r.at > now - DAY))));
}
/** The first moment `n` more fit: "No live checks left until 9:14 PM", or "until January 14". */
export const nextAt = (rows: Slot[], who: Who, n: number, now: number) =>
  [now, ...rows.flatMap((r) => [r.at + DAY, r.at + MONTH])].filter((t) => t >= now).sort((a, b) => a - b).find((t) => left(rows, who, t) >= n) ?? null;

// ---- The contract (ui/src/live/contract.ts), repeated here because this file imports nothing ----------------

export type LiveOp = "list" | "returns" | "sellers" | "calendar" | "sweep" | "rail";
export type LiveStatus = "live" | "none" | "busy" | "limit" | "off" | "denied" | "bad" | "error";
export interface LiveRequest {
  op: LiveOp; from: string[]; to: string[]; adults: number;
  out: string; back?: string;
  nights?: number; stops?: 2; noBasic?: true;
  next?: string;
}
export interface LiveLeg { from: string; to: string; departs: string; arrives: string; minutes: number; airline: string; number: string; layover: number | null }
export interface LiveFlight { price: number; next: string | null; legs: LiveLeg[] }
export interface LiveAnswer {
  status: LiveStatus; checkedAt?: string;
  left?: number; nextAt?: number | null;
  usual?: [number, number]; google?: string;
  flights?: LiveFlight[];
  days?: { out: string; back: string | null; price: number; from: string | null }[];
}

// ---- Step 2: the body -----------------------------------------------------------------------------------------

export const MAX_BODY = 1000;
export const MIN_PASS = 20;
/** Release 2 runs these two. The rest of the contract waits for P1 (calendar, sellers, sweep) or decision 6 (rail). */
export const LIVE_OPS: readonly LiveOp[] = ["list", "returns"];
/** 1 hour for list, returns, sellers and rail; 24 for calendar and sweep (C44). */
export const KEEP_MS: Record<LiveOp, number> = { list: 3_600_000, returns: 3_600_000, sellers: 3_600_000, rail: 3_600_000, calendar: DAY, sweep: DAY };
/** Below this many searches left at SerpApi after this one, nothing is spent (the Account API is free). */
export const ACCOUNT_FLOOR = 10;
export const SEARCH_TIMEOUT_MS = 20_000;

const IATA = /^[A-Z]{3}$/;
const TOKEN = /^[A-Za-z0-9_=+/-]{1,700}$/;
function isDay(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}
/** C51: any day from today in Hawaii onward (UTC-10, the last US clock to change day). */
export const firstDay = (now: number) => new Date(now - 10 * 3_600_000).toISOString().slice(0, 10);
const airports = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length >= 1 && v.length <= 7 && v.every((c) => typeof c === "string" && IATA.test(c)) ? [...new Set(v as string[])].sort() : null;

/** The request from the body's text, every field checked and unknown fields dropped. null = `bad`. */
export function parseRequest(text: string, now: number): LiveRequest | null {
  if (text.length > MAX_BODY) return null;
  let b: unknown;
  try {
    b = JSON.parse(text);
  } catch {
    return null;
  }
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const x = b as Record<string, unknown>;
  if (typeof x.op !== "string" || !LIVE_OPS.includes(x.op as LiveOp)) return null;
  const op = x.op as LiveOp;
  const from = airports(x.from), to = airports(x.to);
  if (!from || !to || from.some((c) => to.includes(c))) return null;
  if (typeof x.adults !== "number" || !Number.isInteger(x.adults) || x.adults < 1 || x.adults > 9) return null;
  if (!isDay(x.out) || x.out < firstDay(now)) return null;
  if (x.back !== undefined && (!isDay(x.back) || x.back < x.out)) return null;
  if (x.nights !== undefined && (typeof x.nights !== "number" || !Number.isInteger(x.nights) || x.nights < 1 || x.nights > 60)) return null;
  if (x.stops !== undefined && x.stops !== 2) return null;
  if (x.noBasic !== undefined && x.noBasic !== true) return null;
  if (x.next !== undefined && (typeof x.next !== "string" || !TOKEN.test(x.next))) return null;
  if (op === "returns" && (x.next === undefined || x.back === undefined)) return null; // the flights home of one flight out
  const req: LiveRequest = { op, from, to, adults: x.adults, out: x.out };
  if (x.back !== undefined) req.back = x.back as string;
  if (x.nights !== undefined) req.nights = x.nights as number;
  if (x.stops !== undefined) req.stops = 2;
  if (x.noBasic !== undefined) req.noBasic = true;
  if (op === "returns") req.next = x.next as string;
  return req;
}

/** Step 3: the same search always makes the same key: op, airports in alphabetical order, dates, nights, adults, stops. */
export const answerKey = (r: LiveRequest) =>
  [r.op, r.from.join(","), r.to.join(","), r.out, r.back ?? "", r.nights ?? "", r.adults, r.stops ?? "", r.noBasic ? "nobasic" : "", r.next ?? ""].join("|");

// ---- Step 7: the search -------------------------------------------------------------------------------------

/** SerpApi's google_flights query for a request (no key: added only when the address is made). */
export function serpParams(r: LiveRequest, deep: boolean): Record<string, string> {
  const p: Record<string, string> = {
    engine: "google_flights", departure_id: r.from.join(","), arrival_id: r.to.join(","), outbound_date: r.out,
    type: r.back ? "1" : "2", adults: String(r.adults), currency: "USD", hl: "en", gl: "us",
  };
  if (r.back) p.return_date = r.back;
  if (r.stops === 2) p.stops = "2"; // SerpApi: 2 = one stop or fewer
  if (r.noBasic) p.exclude_basic = "true"; // C53: the phone sends it only when both ends are in the US
  if (r.op === "returns" && r.next) p.departure_token = r.next;
  if (deep) p.deep_search = "true";
  return p;
}

interface SerpSegment { departure_airport?: { id?: string; time?: string }; arrival_airport?: { id?: string; time?: string }; duration?: number; airline?: string; flight_number?: string }
interface SerpItinerary { flights?: SerpSegment[]; layovers?: { duration?: number }[]; price?: number; departure_token?: string; booking_token?: string }
export interface SerpResponse {
  search_metadata?: { processed_at?: string; google_flights_url?: string; status?: string };
  best_flights?: SerpItinerary[];
  other_flights?: SerpItinerary[];
  price_insights?: { typical_price_range?: number[] };
  error?: string;
}

const clock = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.slice(0, 16).replace(" ", "T") : null);
const code = (num: string | undefined, name: string | undefined) => (num && /^[A-Z0-9]{2} ?\d/.test(num) ? num.slice(0, 2) : name ?? "");

/**
 * Every flight in the answer, not only the cheapest (C43), each with its own legs. A flight whose legs can't be
 * read whole is left out: a live price and its flights always come from the same answer, and nothing is guessed.
 */
export function flightsOf(r: SerpResponse, op: LiveOp): LiveFlight[] {
  const out: LiveFlight[] = [];
  for (const it of [...(r.best_flights ?? []), ...(r.other_flights ?? [])]) {
    const segs = it.flights ?? [];
    if (!segs.length || typeof it.price !== "number" || !(it.price > 0)) continue;
    const legs: LiveLeg[] = [];
    for (const [i, s] of segs.entries()) {
      const from = s.departure_airport?.id, to = s.arrival_airport?.id, departs = clock(s.departure_airport?.time), arrives = clock(s.arrival_airport?.time);
      if (!from || !to || !IATA.test(from) || !IATA.test(to) || !departs || !arrives || typeof s.duration !== "number") break;
      const lay = it.layovers?.[i]?.duration;
      legs.push({ from, to, departs, arrives, minutes: s.duration, airline: code(s.flight_number, s.airline), number: s.flight_number ?? "", layover: i < segs.length - 1 && typeof lay === "number" ? lay : null });
    }
    if (legs.length !== segs.length) continue;
    const next = op === "list" ? it.departure_token ?? it.booking_token ?? null : it.booking_token ?? null;
    out.push({ price: Math.round(it.price), next, legs });
  }
  return out;
}

/** "No results" is an answer, not a failure (step 7). */
const noResults = (r: SerpResponse | null) => !!r && typeof r.error === "string" && /no results|hasn't returned any results/i.test(r.error);

// ---- The whole check ------------------------------------------------------------------------------------------

export interface LiveEnv {
  SERPAPI_KEY?: string;
  VERIFY_PASSCODE?: string;
  CF_ACCOUNT_ID?: string;
  CF_D1_DATABASE_ID?: string;
  CF_API_TOKEN?: string;
  /** "true" once the playground check in Audit 4 5.1 says deep_search answers in under 12 seconds */
  SERPAPI_DEEP_SEARCH?: string;
}
export interface LiveDeps {
  d1: D1;
  /** GET with a time limit; the address carries the key, so it is never logged */
  fetch: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
  now: () => number;
}

const SERPAPI = "https://serpapi.com";
const withKey = (path: string, params: Record<string, string>, key: string) => `${SERPAPI}${path}?${new URLSearchParams({ ...params, api_key: key })}`;

/** Constant time, and a short passcode counts as none (A3 4.3). */
export async function samePass(given: string | null | undefined, want: string | undefined): Promise<boolean> {
  if (!given || !want || want.length < MIN_PASS) return false;
  const [a, b] = await Promise.all([given, want].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))));
  return a.reduce((d, x, i) => d | (x ^ b[i]), 0) === 0;
}

type Out = { status: number; body: LiveAnswer };
const answer = (status: number, body: LiveAnswer): Out => ({ status, body });

/** How many searches are left for taps, from the ledger. null when D1 can't say (the answer still goes out). */
async function leftNow(d1: D1, now: number): Promise<{ left: number; nextAt: number | null } | null> {
  try {
    const rows = await slots(d1, now);
    const n = left(rows, "tap", now);
    return { left: n, nextAt: n > 0 ? null : nextAt(rows, "tap", 1, now) };
  } catch {
    return null;
  }
}

/** Steps 1 to 9 of Audit 4, 3.3. Pure apart from `deps`, so every case is a test. */
export async function runLive(pass: string | null, body: string | (() => Promise<string>), env: LiveEnv, deps: LiveDeps): Promise<Out> {
  // 1. The passcode, before anything that costs anything. No key yet: off.
  if (!(await samePass(pass, env.VERIFY_PASSCODE?.trim()))) return answer(401, { status: "denied" });
  const key = env.SERPAPI_KEY?.trim();
  if (!key) return answer(503, { status: "off" });
  const now = deps.now();
  // 2. The body, read only now.
  let text: string;
  try {
    text = typeof body === "string" ? body : await body();
  } catch {
    return answer(400, { status: "bad" });
  }
  const req = parseRequest(text, now);
  if (!req) return answer(400, { status: "bad" });
  // 3. The key.
  const k = answerKey(req);
  const { d1 } = deps;
  try {
    // 4. Kept and not expired: 0 searches.
    const kept = await d1("SELECT body FROM live_answers WHERE key = ?1 AND expires_at > ?2", [k, new Date(now).toISOString()]);
    if (kept.length) {
      const body = JSON.parse(String(kept[0].body)) as LiveAnswer;
      return answer(200, { ...body, ...((await leftNow(d1, now)) ?? {}) });
    }
    // 5. A slot first. None: the same search in the last 20 seconds is `busy` (ask again in 3 s), else `limit`.
    const n = 1; // list and returns are one search each; a tap that needs more reserves them together (step 8)
    const id = await reserve(d1, "tap", k, n, now);
    if (!id) {
      const same = await d1("SELECT 1 AS x FROM live_spend WHERE key = ?1 AND at > CAST(?2 AS INTEGER) - 20000", [k, now]);
      if (same.length) return answer(429, { status: "busy" });
      const rows = await slots(d1, now);
      return answer(429, { status: "limit", left: left(rows, "tap", now), nextAt: nextAt(rows, "tap", n, now) });
    }
    // 6. SerpApi's own count, a second belt (it sees the playground, the ledger can't). No answer: carry on.
    try {
      const acc = await deps.fetch(withKey("/account.json", {}, key), { signal: AbortSignal.timeout(5000) });
      if (acc.ok) {
        const a = (await acc.json()) as { total_searches_left?: number; plan_searches_left?: number };
        const leftThere = Number(a.total_searches_left ?? a.plan_searches_left ?? NaN);
        if (Number.isFinite(leftThere) && leftThere - n < ACCOUNT_FLOOR) {
          await settle(d1, id, 0);
          return answer(429, { status: "limit", left: 0, nextAt: null });
        }
      }
    } catch {
      // the ledger holds
    }
    // 7. The search, 20 seconds at most.
    let res: Response;
    try {
      res = await deps.fetch(withKey("/search.json", serpParams(req, env.SERPAPI_DEEP_SEARCH === "true"), key), { signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
    } catch {
      return answer(504, { status: "error" }); // no answer in time: the slot stays, because it may have counted
    }
    const data = (await res.json().catch(() => null)) as SerpResponse | null;
    if (!res.ok && !noResults(data)) {
      await settle(d1, id, 0); // not a 200: SerpApi doesn't count it, so neither do we
      return answer(502, { status: "error" });
    }
    // 8. What really ran.
    await settle(d1, id, n);
    const flights = data && !noResults(data) ? flightsOf(data, req.op) : [];
    const checkedAt = data?.search_metadata?.processed_at ? toIso(data.search_metadata.processed_at) ?? new Date(now).toISOString() : new Date(now).toISOString();
    const range = data?.price_insights?.typical_price_range;
    const body: LiveAnswer = { status: flights.length ? "live" : "none", checkedAt, flights };
    if (Array.isArray(range) && range.length === 2 && range.every((x) => typeof x === "number")) body.usual = [range[0], range[1]];
    const g = data?.search_metadata?.google_flights_url;
    if (typeof g === "string" && g.startsWith("https://www.google.com/travel/flights")) body.google = g;
    // 9. Save, then answer. The request goes in too, so the build can file a `list` answer as a fare (C36).
    const expires = new Date(now + KEEP_MS[req.op]).toISOString();
    await d1("INSERT OR REPLACE INTO live_answers (key, op, checked_at, expires_at, body) VALUES (?1, ?2, ?3, ?4, ?5)", [k, req.op, checkedAt, expires, JSON.stringify({ ...body, req })]);
    return answer(200, { ...body, ...((await leftNow(d1, now)) ?? {}) });
  } catch {
    return answer(500, { status: "error" }); // D1 failed: no search, and nothing about why
  }
}

/** SerpApi's processed_at ("2026-12-27 19:14:02 UTC") as ISO. */
export function toIso(s: string): string | null {
  const t = Date.parse(s.replace(" UTC", "Z").replace(" ", "T"));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

// ---- D1 over Cloudflare's HTTP API, and the Vercel handler -----------------------------------------------------

/** D1's query endpoint. The token goes in the Authorization header only; a failure throws with no detail. */
export function d1Http(env: LiveEnv, fetchImpl: typeof fetch = fetch): D1 {
  const { CF_ACCOUNT_ID: acc, CF_D1_DATABASE_ID: db, CF_API_TOKEN: token } = env;
  return async (sql, params = []) => {
    if (!acc || !db || !token) throw new Error("D1 is not set up");
    const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database/${db}/query`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sql, params }), signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json().catch(() => null)) as { success?: boolean; result?: { success?: boolean; results?: Record<string, any>[] }[] } | null;
    if (!res.ok || !json || json.success === false || json.result?.[0]?.success === false) throw new Error("D1 query failed");
    return json.result?.[0]?.results ?? [];
  };
}

const json = (o: Out) =>
  new Response(JSON.stringify(o.body), { status: o.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  try {
    const env = (globalThis as { process?: { env?: LiveEnv } }).process?.env ?? {};
    const size = Number(request.headers.get("content-length") ?? 0);
    const body = async () => {
      if (size > MAX_BODY) throw new Error("too long");
      return request.text();
    };
    return json(await runLive(request.headers.get("x-antipode-pass"), body, env, {
      d1: d1Http(env),
      fetch: (u, init) => fetch(u, init),
      now: () => Date.now(),
    }));
  } catch {
    return json(answer(500, { status: "error" }));
  }
}

export function GET(): Response {
  return json(answer(405, { status: "bad" }));
}
