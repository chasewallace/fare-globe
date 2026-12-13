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
// Self-contained on purpose (no imports from src/): Vercel compiles each file in api/ on its own.

export const MONTHLY_STOP = 240;
export const CACHE_MS = 60 * 60 * 1000;
const SERPAPI = "https://serpapi.com";

export interface VerifyEnv {
  SERPAPI_KEY?: string;
  VERIFY_PASSCODE?: string;
}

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
}

export type VerifyResult =
  | { status: "live"; price: number; checkedAt: string; legs: LiveLeg[]; cached: boolean }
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
  now: () => number;
  /** per-trip results for CACHE_MS (a warm function instance keeps it between requests) */
  cache: Map<string, { at: number; result: VerifyResult }>;
}

const withKey = (path: string, params: Record<string, string>, key: string) => `${SERPAPI}${path}?${new URLSearchParams({ ...params, api_key: key })}`;

/** The whole check: config, passcode, trip, cache, monthly stop, then one or two searches. */
export async function runVerify(body: unknown, env: VerifyEnv, deps: VerifyDeps): Promise<{ status: number; result: VerifyResult }> {
  const key = env.SERPAPI_KEY?.trim();
  const pass = env.VERIFY_PASSCODE?.trim();
  if (!key || !pass) return { status: 503, result: { status: "off" } };
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (typeof b.passcode !== "string" || !sameSecret(b.passcode, pass)) return { status: 401, result: { status: "denied" } };
  if (b.ping === true) return { status: 200, result: { status: "ready" } };

  const now = deps.now();
  const trip = parseTrip(b.trip, now);
  if (!trip) return { status: 400, result: { status: "bad" } };
  const k = tripKey(trip);
  const hit = deps.cache.get(k);
  if (hit && now - hit.at < CACHE_MS) return { status: 200, result: { ...hit.result, cached: true } as VerifyResult };

  try {
    const acc = await deps.fetch(withKey("/account.json", {}, key));
    if (!acc.ok) return { status: 502, result: { status: "error" } };
    const a = (await acc.json()) as { this_month_usage?: number; plan_searches_left?: number; total_searches_left?: number };
    const used = Number(a.this_month_usage ?? NaN);
    const left = Number(a.total_searches_left ?? a.plan_searches_left ?? NaN);
    if (!Number.isFinite(used) || used + searchesFor(trip) > MONTHLY_STOP || (Number.isFinite(left) && left < searchesFor(trip))) {
      return { status: 429, result: { status: "limit", used: Number.isFinite(used) ? used : MONTHLY_STOP } };
    }

    const ret = trip.kind === "rt" ? trip.ret : null;
    const legs: LiveLeg[] = [];
    let gone = false;
    for (const leg of trip.legs) {
      const res = await deps.fetch(withKey("/search.json", searchParams(leg, ret), key));
      const data = (await res.json().catch(() => null)) as SerpFlightsResponse | null;
      // SerpApi answers "no results" with an error message and no itineraries: the trip is gone, not broken.
      if (!res.ok && !(data && typeof data.error === "string" && /no results|hasn't returned any results/i.test(data.error))) {
        return { status: 502, result: { status: "error" } };
      }
      const m = data ? cheapestMatch(data, leg, ret) : null;
      if (!m) {
        gone = true;
        break; // a "2 tickets" trip without its first ticket is gone; don't spend the second search
      }
      legs.push(m);
    }
    const checkedAt = new Date(now).toISOString();
    const result: VerifyResult = gone
      ? { status: "gone", checkedAt, cached: false }
      : { status: "live", price: legs.reduce((s, l) => s + l.price, 0), checkedAt, legs, cached: false };
    deps.cache.set(k, { at: now, result });
    return { status: 200, result };
  } catch {
    return { status: 502, result: { status: "error" } };
  }
}

// ---- Vercel handler --------------------------------------------------------------------------------

const instanceCache: VerifyDeps["cache"] = new Map();

const json = (status: number, result: VerifyResult) =>
  new Response(JSON.stringify(result), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  const env = (globalThis as { process?: { env?: VerifyEnv } }).process?.env ?? {};
  const body = await request.json().catch(() => null);
  const { status, result } = await runVerify(body, env, { fetch: (u) => fetch(u), now: () => Date.now(), cache: instanceCache });
  return json(status, result);
}

export function GET(): Response {
  return json(405, { status: "bad" });
}
