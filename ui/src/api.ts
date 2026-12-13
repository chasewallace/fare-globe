// The only network access the UI makes: same-origin static JSON under /api/ (the nightly snapshot,
// public/api/*.json). The browser never calls a fare API directly. Range filtering happens client-side
// (static-api.ts). ?fixtures=1 serves bundled sample data instead; in `npm run dev` the UI also falls back
// to the sample data when /api is unreachable.
import { createStaticApi, snapshotUrl } from "./static-api";
import type { DatesFile } from "./dates";
import type { CheapestResponse, CombosResponse, CountryResponse, GlobeResponse, Range, StatesResponse } from "./types";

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
      res = await fetch(snapshotUrl(name), { signal: ctrl.signal, headers: { accept: "application/json" } });
    } catch (err) {
      throw new Unreachable(String(err));
    }
    if (res.status === 404) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("json")) throw new Unreachable(`HTTP ${res.status} for ${name}`);
    if (res.headers.get("x-fare-globe-cache") === "hit") onCached();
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
  combos: (cc: string, r: Range | null) =>
    get<CombosResponse>(`/combos${join(`country=${encodeURIComponent(cc)}`, rangeQuery(r))}`),
};
