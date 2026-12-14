// Verify live (docs/verify-live.md): one live check of one trip when Chase taps "Verify live" on a card.
//
// A Vercel serverless function (POST /api/verify). It holds Chase's free SerpApi key in the Vercel environment
// variable SERPAPI_KEY and only answers a device that sends the passcode in VERIFY_PASSCODE. Both are set by
// Chase in Vercel; neither is ever in the repo. Without both, it answers { status: "off" } and the card shows
// only "Check live" (the Google Flights hand-off).
//
// One round trip = one Google Flights search (type=1); a "2 tickets" trip = two one-way searches (type=2).
// Before searching it asks SerpApi's Account API (free, not counted) how many searches this month has used,
// and stops at MONTHLY_STOP (240 of the free 250). A result is kept for an hour per trip (here, while the
// function instance is warm, and in the browser), and SerpApi itself serves an identical query from its own
// one-hour cache at no cost.
//
// No estimates: a live price counts only when the itinerary it comes from starts at the same airport on the
// same day and ends at the same airport (and, for a round trip, the search was for the same return day).
// Otherwise the answer is "gone": no price is shown that the search didn't return for exactly this trip.
//
// Two live sources, tried in order per ticket (docs/live-sources.md): SerpApi first (free 250 a month, stopped
// at 240), then Ignav (IGNAV_KEY: 1,000 free requests once, then $2 per 1,000 up to the spend limit Chase sets in
// Ignav). A source that is out of searches or fails hands the ticket to the next one; when the first says "gone"
// and a second is set up, the second is asked too, so one source's miss never hides a real trip. Each answer says
// which source priced it, and whether the return flight itself was matched (Ignav: yes; SerpApi's round-trip
// price is Google's round-trip figure for the outbound shown, with the return flight not yet picked).
//
// Self-contained on purpose (no imports from src/): Vercel compiles each file in api/ on its own.

export const MONTHLY_STOP = 240;
export const CACHE_MS = 60 * 60 * 1000;
const SERPAPI = "https://serpapi.com";
const IGNAV = "https://ignav.com/api";

export interface VerifyEnv {
  SERPAPI_KEY?: string;
  IGNAV_KEY?: string;
  /** optional order, e.g. "ignav,serpapi"; default "serpapi,ignav" */
  LIVE_ORDER?: string;
  VERIFY_PASSCODE?: string;
}

export type SourceName = "serpapi" | "ignav";

export interface Leg {
  from: string; // IATA airport, e.g. IAD
  to: string;
  date: string; // YYYY-MM-DD
}

/** rt = one round-trip ticket (legs[0] out, `ret` the day home); ow2 = "2 tickets", two real one-ways. */
export type TripQuery = { kind: "rt"; legs: [Leg]; ret: string } | { kind: "ow2"; legs: [Leg, Leg] };

export interface LiveLeg extends Leg {
  price: number;
  airline: string;
  stops: number;
  /** which live source priced this ticket */
  source?: SourceName;
  /** round trip only: true when the return flight itself was matched (same airports, same day) */
  returnMatched?: boolean;
}

export type VerifyResult =
  | { status: "live"; price: number; checkedAt: string; legs: LiveLeg[]; cached: boolean; sources?: SourceName[]; returnMatched?: boolean }
  | { status: "gone"; checkedAt: string; cached: boolean }
  | { status: "ready" } // passcode accepted, nothing searched
  | { status: "off" } // key or passcode not set in Vercel
  | { status: "denied" } // wrong passcode
  | { status: "limit"; used: number } // this month's searches reached MONTHLY_STOP
  | { status: "bad" } // the trip didn't validate
  | { status: "error" }; // SerpApi didn't answer

const IATA = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: unknown): s is string => typeof s === "string" && DAY.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

function parseLeg(x: unknown, today: string): Leg | null {
  if (!x || typeof x !== "object") return null;
  const { from, to, date } = x as Record<string, unknown>;
  if (typeof from !== "string" || typeof to !== "string" || !IATA.test(from) || !IATA.test(to) || from === to) return null;
  if (!isDay(date) || date < today) return null;
  return { from, to, date };
}

/** The trip from the request body, or null. Dates must be real days from today on, in order. */
export function parseTrip(x: unknown, now: number): TripQuery | null {
  if (!x || typeof x !== "object") return null;
  const t = x as Record<string, unknown>;
  const today = new Date(now).toISOString().slice(0, 10);
  const legs = Array.isArray(t.legs) ? t.legs.map((l) => parseLeg(l, today)) : [];
  if (legs.some((l) => !l)) return null;
  if (t.kind === "rt" && legs.length === 1 && isDay(t.ret) && (t.ret as string) >= legs[0]!.date) {
    return { kind: "rt", legs: [legs[0]!], ret: t.ret as string };
  }
  if (t.kind === "ow2" && legs.length === 2) {
    const [a, b] = legs as [Leg, Leg];
    if (b.date < a.date || a.to !== b.from) return null;
    return { kind: "ow2", legs: [a, b] };
  }
  return null;
}

export const tripKey = (t: TripQuery) => (t.kind === "rt" ? `rt:${t.legs[0].from}-${t.legs[0].to}:${t.legs[0].date}:${t.ret}` : `ow2:${t.legs.map((l) => `${l.from}-${l.to}:${l.date}`).join("|")}`);
export const searchesFor = (t: TripQuery) => t.legs.length;

/** The SerpApi google_flights query for one leg (no key: added when the request is made). */
export function searchParams(leg: Leg, ret: string | null): Record<string, string> {
  return {
    engine: "google_flights", departure_id: leg.from, arrival_id: leg.to, outbound_date: leg.date,
    ...(ret ? { return_date: ret, type: "1" } : { type: "2" }),
    currency: "USD", hl: "en", gl: "us",
  };
}

interface SerpSegment {
  departure_airport?: { id?: string; time?: string };
  arrival_airport?: { id?: string; time?: string };
  airline?: string;
}
interface SerpItinerary {
  flights?: SerpSegment[];
  price?: number;
  type?: string;
}
export interface SerpFlightsResponse {
  search_parameters?: { departure_id?: string; arrival_id?: string; outbound_date?: string; return_date?: string; currency?: string };
  best_flights?: SerpItinerary[];
  other_flights?: SerpItinerary[];
  error?: string;
}

/**
 * The cheapest itinerary in a response that is exactly this leg: first segment leaves `from` on `date`, last
 * segment lands at `to`, and the search was for the same dates (and, for a round trip, priced as one).
 */
export function cheapestMatch(r: SerpFlightsResponse, leg: Leg, ret: string | null): LiveLeg | null {
  const sp = r.search_parameters;
  if (!sp || sp.outbound_date !== leg.date || (ret ? sp.return_date !== ret : !!sp.return_date)) return null;
  if (sp.currency && sp.currency !== "USD") return null;
  let best: LiveLeg | null = null;
  for (const it of [...(r.best_flights ?? []), ...(r.other_flights ?? [])]) {
    const segs = it.flights ?? [];
    if (!segs.length || typeof it.price !== "number" || !(it.price > 0)) continue;
    if (it.type && (ret ? /one way/i.test(it.type) : /round trip/i.test(it.type))) continue;
    const first = segs[0];
    const last = segs[segs.length - 1];
    if (first.departure_airport?.id !== leg.from || last.arrival_airport?.id !== leg.to) continue;
    if (!first.departure_airport?.time?.startsWith(leg.date)) continue;
    if (!best || it.price < best.price) best = { ...leg, price: it.price, airline: first.airline ?? "", stops: segs.length - 1 };
  }
  return best;
}

/** Constant-time string comparison (same length first, then every character). */
export function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export interface VerifyDeps {
  fetch: (url: string) => Promise<Response>;
  /** JSON POST (Ignav); headers carry the key, never the URL */
  post: (url: string, body: unknown, headers: Record<string, string>) => Promise<Response>;
  now: () => number;
  /** per-trip results for CACHE_MS (a warm function instance keeps it between requests) */
  cache: Map<string, { at: number; result: VerifyResult }>;
}

const withKey = (path: string, params: Record<string, string>, key: string) => `${SERPAPI}${path}?${new URLSearchParams({ ...params, api_key: key })}`;

/** What one source says about one ticket. */
export type LegOutcome = { kind: "live"; leg: LiveLeg } | { kind: "gone" } | { kind: "quota"; used?: number } | { kind: "error" };

export interface LiveSource {
  name: SourceName;
  /** searches this source would spend on the trip, checked up front where the source can tell (SerpApi) */
  precheck?: (n: number) => Promise<LegOutcome | null>;
  price: (leg: Leg, ret: string | null) => Promise<LegOutcome>;
}

/** SerpApi google_flights: one search per ticket, the monthly stop checked on its free Account API. */
export function serpSource(key: string, deps: Pick<VerifyDeps, "fetch">): LiveSource {
  return {
    name: "serpapi",
    async precheck(n) {
      const acc = await deps.fetch(withKey("/account.json", {}, key));
      if (!acc.ok) return { kind: "error" };
      const a = (await acc.json()) as { this_month_usage?: number; plan_searches_left?: number; total_searches_left?: number };
      const used = Number(a.this_month_usage ?? NaN);
      const left = Number(a.total_searches_left ?? a.plan_searches_left ?? NaN);
      if (!Number.isFinite(used) || used + n > MONTHLY_STOP || (Number.isFinite(left) && left < n)) return { kind: "quota", used: Number.isFinite(used) ? used : MONTHLY_STOP };
      return null;
    },
    async price(leg, ret) {
      const res = await deps.fetch(withKey("/search.json", searchParams(leg, ret), key));
      const data = (await res.json().catch(() => null)) as SerpFlightsResponse | null;
      // SerpApi answers "no results" with an error message and no itineraries: the trip is gone, not broken.
      if (!res.ok && !(data && typeof data.error === "string" && /no results|hasn't returned any results/i.test(data.error))) return { kind: "error" };
      const m = data ? cheapestMatch(data, leg, ret) : null;
      return m ? { kind: "live", leg: { ...m, source: "serpapi", ...(ret ? { returnMatched: false } : {}) } } : { kind: "gone" };
    },
  };
}

// ---- Ignav (https://ignav.com/docs) ---------------------------------------------------------------

interface IgnavSegment {
  departure_airport?: unknown;
  departure_time_local?: string;
  arrival_airport?: unknown;
  marketing_carrier_code?: string;
  operating_carrier_name?: string;
}
interface IgnavItinerary {
  price?: { amount?: number; currency?: string; status?: string };
  outbound?: { carrier?: string; segments?: IgnavSegment[] };
  inbound?: { carrier?: string; segments?: IgnavSegment[] };
}
export interface IgnavResponse {
  origin?: string;
  destination?: string;
  departure_date?: string;
  return_date?: string;
  itineraries?: IgnavItinerary[];
  error?: { type?: string; code?: string; message?: string };
}

/** An airport code from an Ignav segment field: a bare code, or an object carrying one. */
const airportCode = (x: unknown): string | undefined => {
  if (typeof x === "string") return x;
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    for (const k of ["iata", "code", "id"]) if (typeof o[k] === "string") return o[k] as string;
  }
  return undefined;
};

/** The ticket's direction matches: first flight leaves `from` on `date`, last flight lands at `to`. */
function sameDirection(segs: IgnavSegment[] | undefined, from: string, to: string, date: string): boolean {
  if (!segs?.length) return false;
  const first = segs[0];
  const last = segs[segs.length - 1];
  return airportCode(first.departure_airport) === from && airportCode(last.arrival_airport) === to && !!first.departure_time_local?.startsWith(date);
}

/**
 * The cheapest Ignav itinerary that is exactly this ticket, priced in USD and marked verified (or carrying no
 * status). For a round trip the return flight must leave the destination on the return day and land back at
 * the departure airport. `currency` reports itineraries that were otherwise usable but not in USD.
 */
export function ignavMatch(r: IgnavResponse, leg: Leg, ret: string | null): { leg: LiveLeg | null; wrongCurrency: boolean } {
  if (r.departure_date && r.departure_date !== leg.date) return { leg: null, wrongCurrency: false };
  if (ret ? r.return_date !== undefined && r.return_date !== ret : !!r.return_date) return { leg: null, wrongCurrency: false };
  let best: LiveLeg | null = null;
  let wrongCurrency = false;
  for (const it of r.itineraries ?? []) {
    const p = it.price;
    if (!p || typeof p.amount !== "number" || !(p.amount > 0)) continue;
    if (p.status !== undefined && p.status !== "verified") continue; // no estimates
    if (!sameDirection(it.outbound?.segments, leg.from, leg.to, leg.date)) continue;
    if (ret ? !sameDirection(it.inbound?.segments, leg.to, leg.from, ret) : !!it.inbound?.segments?.length) continue;
    if (p.currency !== "USD") {
      wrongCurrency = true;
      continue;
    }
    if (!best || p.amount < best.price) {
      const segs = it.outbound!.segments!;
      best = { ...leg, price: p.amount, airline: it.outbound?.carrier ?? segs[0].operating_carrier_name ?? segs[0].marketing_carrier_code ?? "", stops: segs.length - 1, source: "ignav", ...(ret ? { returnMatched: true } : {}) };
    }
  }
  return { leg: best, wrongCurrency };
}

export function ignavBody(leg: Leg, ret: string | null): Record<string, unknown> {
  return { origin: leg.from, destination: leg.to, departure_date: leg.date, ...(ret ? { return_date: ret } : {}), adults: 1 };
}

/** Ignav: one request per ticket. 402 (free requests used, no billing) and 429 (Chase's spend limit) mean out of searches. */
export function ignavSource(key: string, deps: Pick<VerifyDeps, "post">): LiveSource {
  return {
    name: "ignav",
    async price(leg, ret) {
      const res = await deps.post(`${IGNAV}/fares/${ret ? "round-trip" : "one-way"}`, ignavBody(leg, ret), { "X-Api-Key": key });
      const data = (await res.json().catch(() => null)) as IgnavResponse | null;
      const code = data?.error?.code ?? "";
      if (res.status === 402 || res.status === 429 || code === "billing_required" || code === "billing_blocked" || code === "monthly_spend_limit_reached") return { kind: "quota" };
      if (res.status === 404 && (code === "route_not_found" || code === "itinerary_not_found" || !code)) return { kind: "gone" };
      if (!res.ok || !data) return { kind: "error" };
      const m = ignavMatch(data, leg, ret);
      if (m.leg) return { kind: "live", leg: m.leg };
      return m.wrongCurrency ? { kind: "error" } : { kind: "gone" };
    },
  };
}

/** The live sources set up in Vercel, in order. */
export function sourcesFor(env: VerifyEnv, deps: Pick<VerifyDeps, "fetch" | "post">): LiveSource[] {
  const make: Record<SourceName, () => LiveSource | null> = {
    serpapi: () => (env.SERPAPI_KEY?.trim() ? serpSource(env.SERPAPI_KEY.trim(), deps) : null),
    ignav: () => (env.IGNAV_KEY?.trim() ? ignavSource(env.IGNAV_KEY.trim(), deps) : null),
  };
  const order = (env.LIVE_ORDER ?? "serpapi,ignav").split(",").map((x) => x.trim()).filter((x): x is SourceName => x === "serpapi" || x === "ignav");
  const seen = new Set<SourceName>();
  const out: LiveSource[] = [];
  for (const n of [...order, "serpapi", "ignav"] as SourceName[]) {
    if (seen.has(n)) continue;
    seen.add(n);
    const s = make[n]();
    if (s) out.push(s);
  }
  return out;
}

/**
 * One ticket through the sources in order. Out of searches or failing: the next source. "Gone": the next
 * source is asked as well, so one source's miss doesn't hide a trip another still sells. The answer is
 * "limit" only when every source is out of searches.
 */
export async function priceLeg(leg: Leg, ret: string | null, sources: LiveSource[], searchesLeftInTrip: number): Promise<LegOutcome> {
  let sawError = false;
  let sawGone = false;
  let used: number | undefined;
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    try {
      // The last source in line must have room for every ticket left, so a "2 tickets" trip never spends a
      // search on its first ticket and then stops at the second. An earlier source only needs room for this one:
      // a later source takes over when it runs out.
      const need = i === sources.length - 1 ? searchesLeftInTrip : 1;
      const pre = s.precheck ? await s.precheck(need) : null;
      if (pre) {
        if (pre.kind === "quota") used = pre.used ?? used;
        else sawError = true;
        continue;
      }
      const o = await s.price(leg, ret);
      if (o.kind === "live") return o;
      if (o.kind === "gone") sawGone = true;
      else if (o.kind === "quota") used = o.used ?? used;
      else sawError = true;
    } catch {
      sawError = true;
    }
  }
  if (sawGone) return { kind: "gone" };
  if (sawError) return { kind: "error" };
  return { kind: "quota", used };
}

/** The whole check: config, passcode, trip, cache, then each ticket through the live sources. */
export async function runVerify(body: unknown, env: VerifyEnv, deps: VerifyDeps): Promise<{ status: number; result: VerifyResult }> {
  const pass = env.VERIFY_PASSCODE?.trim();
  const sources = sourcesFor(env, deps);
  if (!pass || !sources.length) return { status: 503, result: { status: "off" } };
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof b.passcode !== "string" || !sameSecret(b.passcode, pass)) return { status: 401, result: { status: "denied" } };
  if (b.ping === true) return { status: 200, result: { status: "ready" } };

  const now = deps.now();
  const trip = parseTrip(b.trip, now);
  if (!trip) return { status: 400, result: { status: "bad" } };
  const k = tripKey(trip);
  const hit = deps.cache.get(k);
  if (hit && now - hit.at < CACHE_MS) return { status: 200, result: { ...hit.result, cached: true } as VerifyResult };

  const ret = trip.kind === "rt" ? trip.ret : null;
  const legs: LiveLeg[] = [];
  let gone = false;
  for (let i = 0; i < trip.legs.length; i++) {
    const o = await priceLeg(trip.legs[i], ret, sources, trip.legs.length - i);
    if (o.kind === "quota") return { status: 429, result: { status: "limit", used: o.used ?? MONTHLY_STOP } };
    if (o.kind === "error") return { status: 502, result: { status: "error" } };
    if (o.kind === "gone") {
      gone = true;
      break; // a "2 tickets" trip without its first ticket is gone; don't spend the second search
    }
    legs.push(o.leg);
  }
  const checkedAt = new Date(now).toISOString();
  const srcs = [...new Set(legs.map((l) => l.source).filter((x): x is SourceName => !!x))];
  const result: VerifyResult = gone
    ? { status: "gone", checkedAt, cached: false }
    : { status: "live", price: legs.reduce((s, l) => s + l.price, 0), checkedAt, legs, cached: false, sources: srcs, ...(ret ? { returnMatched: legs.every((l) => l.returnMatched === true) } : {}) };
  deps.cache.set(k, { at: now, result });
  return { status: 200, result };
}

// ---- Vercel handler --------------------------------------------------------------------------------

const instanceCache: VerifyDeps["cache"] = new Map();

const json = (status: number, result: VerifyResult) =>
  new Response(JSON.stringify(result), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const env = (globalThis as { process?: { env?: VerifyEnv } }).process?.env ?? {};
  const body = await request.json().catch(() => null);
  const { status, result } = await runVerify(body, env, {
    fetch: (u) => fetch(u),
    post: (u, b, h) => fetch(u, { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(b) }),
    now: () => Date.now(),
    cache: instanceCache,
  });
  return json(status, result);
}

export function GET(): Response {
  return json(405, { status: "bad" });
}
