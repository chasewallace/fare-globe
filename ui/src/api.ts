// The only network access the UI makes: same-origin static JSON under /api/ (the nightly snapshot,
// public/api/*.json). The browser never calls a fare API directly. Range filtering happens client-side
// (static-api.ts). ?fixtures=1 serves bundled sample data instead; in `npm run dev` the UI also falls back
// to the sample data when /api is unreachable.
import { createStaticApi, snapshotUrl } from "./static-api";
import { noteSession } from "./offline/session";
import type { DatesFile } from "./dates";
import type { CheapestResponse, CountryResponse, GlobeResponse, Range, StatesResponse } from "./types";
import type { LiveAnswer, LiveRequest } from "./live/contract";

export interface Result<T> {
  data: T;
  /** served from the offline cache because the network failed */
  cached: boolean;
}

const params = new URLSearchParams(location.search);
let fixtures = params.get("fixtures") === "1" || params.get("fixtures") === "true";
const listeners = new Set<() => void>();

export const usingFixtures = () => fixtures;
export const onModeChange = (fn: () => void) => listeners.add(fn);

function rangeQuery(r: Range | null): string {
  return r ? `from=${r.from}&to=${r.to}` : "";
}

async function viaFixtures<T>(path: string): Promise<Result<T>> {
  const { handleFixture } = await import("./fixtures");
  return { data: (await handleFixture(path)) as T, cached: false };
}

class Unreachable extends Error {}

/** Fetch one snapshot file. 404 = absent (null); network failure / non-JSON = Unreachable. */
async function fetchSnapshot<T>(name: string, onCached: () => void): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    let res: Response;
    try {
      // redirect: "manual": a login redirect reads as signed out, never as a fetch to the login host (A4 3.5, C138)
      res = await fetch(snapshotUrl(name), { signal: ctrl.signal, redirect: "manual", headers: { accept: "application/json" } });
    } catch (err) {
      throw new Unreachable(String(err));
    }
    noteSession(res);
    if (res.status === 404) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("json")) throw new Unreachable(`HTTP ${res.status} for ${name}`);
    if (res.headers.get("x-fare-globe-cache")) onCached();
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function get<T>(path: string): Promise<Result<T>> {
  if (fixtures) return viaFixtures<T>(path);
  let cached = false;
  const handle = createStaticApi(<U,>(name: string) => fetchSnapshot<U>(name, () => (cached = true)));
  try {
    return { data: (await handle(path)) as T, cached };
  } catch (err) {
    if (import.meta.env.DEV && err instanceof Unreachable) {
      console.info("[antipode] /api unreachable, using sample data", err);
      fixtures = true;
      listeners.forEach((fn) => fn());
      return viaFixtures<T>(path);
    }
    throw err;
  }
}

const join = (...parts: string[]) => {
  const q = parts.filter(Boolean).join("&");
  return q ? `?${q}` : "";
};

export const api = {
  globe: (r: Range | null) => get<GlobeResponse>(`/globe${join(rangeQuery(r))}`),
  cheapest: (r: Range | null, limit = 50) => get<CheapestResponse>(`/cheapest${join(rangeQuery(r), `limit=${limit}`)}`),
  country: (cc: string, r: Range | null) =>
    get<CountryResponse>(`/country/${encodeURIComponent(cc)}${join(rangeQuery(r))}`),
  /** One month of dated fares (public/api/dates/YYYY-MM.json); null when the month has no file. */
  dates: (ym: string) => get<DatesFile | null>(`/dates/${ym}`),
  /** US states (public/api/states.json); null when the snapshot has no states file. Only used with FLAGS.usStates. */
  states: () => get<StatesResponse | null>("/states"),
};

// ---- Live checks (Audit 4, 3.3 and 3.5 points 7 and 8) ----------------------------------------------------

/**
 * What a live check came back as. Screens shows:
 *   answer       our JSON: live, none, busy, limit (with nextAt), off, bad or error
 *   denied       our own 401 JSON: the passcode is wrong
 *   signed-out   Vercel's login answered instead (a redirect, or a 401/403 that isn't our JSON): `Sign in to check live`
 *   offline      no network at all
 */
export type LiveResult =
  | { kind: "answer"; answer: LiveAnswer }
  | { kind: "denied" }
  | { kind: "signed-out" }
  | { kind: "offline" };

const LIVE_BUSY_WAIT = 3000; // 3.3 step 5: ask again every 3 seconds,
const LIVE_BUSY_TRIES = 6; // six times at most

export interface LiveOptions {
  signal?: AbortSignal;
  /** Test hook: how to wait between `busy` answers. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * POST /api/live. Asked with `redirect: "manual"`, so a login redirect is readable instead of failing like no
 * signal (C138). The passcode goes in the `x-antipode-pass` header (C46), never the body. A `busy` answer is
 * asked again every 3 seconds, six times at most. Every answer passes through offline/session.ts.
 */
export async function askLive(req: LiveRequest, pass: string, o: LiveOptions = {}): Promise<LiveResult> {
  const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch("/api/live", {
        method: "POST",
        redirect: "manual",
        cache: "no-store",
        signal: o.signal,
        headers: { "content-type": "application/json", accept: "application/json", "x-antipode-pass": pass },
        body: JSON.stringify(req),
      });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") throw err;
      return { kind: "offline" };
    }
    noteSession(res);
    if (liveWalled(res)) return { kind: "signed-out" };
    let answer: LiveAnswer;
    try {
      answer = (await res.json()) as LiveAnswer;
    } catch {
      return { kind: "answer", answer: { status: "error" } };
    }
    if (!answer || typeof answer.status !== "string") return { kind: "answer", answer: { status: "error" } };
    if (answer.status === "denied") return { kind: "denied" };
    if (answer.status === "busy" && attempt < LIVE_BUSY_TRIES) {
      await wait(LIVE_BUSY_WAIT);
      if (o.signal?.aborted) throw new DOMException("aborted", "AbortError");
      continue;
    }
    return { kind: "answer", answer };
  }
}

/** Vercel's login, not our function: a redirect, or a 401/403 that isn't JSON (C47: ours are always JSON). */
function liveWalled(res: Response) {
  const json = (res.headers.get("content-type") ?? "").includes("json");
  return res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400) || ((res.status === 401 || res.status === 403) && !json);
}
