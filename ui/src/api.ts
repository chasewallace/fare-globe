// The only network access the UI makes: same-origin /api/*. The browser never calls a fare API directly.
// Two backends, chosen at build time with VITE_API_MODE:
//   "static" (default, v1): the nightly snapshot files, api/<path>.json, merged here for date ranges.
//   "worker": the query-string endpoints in docs/api-contract.md, answered by a live Worker.
// ?fixtures=1 serves bundled sample data instead; in `npm run dev` the UI also falls back to the
// sample data when /api is unreachable.
import {
  cheapestFromGlobe,
  filterCombos,
  filterCountry,
  mergeCombos,
  mergeCountries,
  mergeGlobes,
  monthsIn,
  normalizeAsOf,
} from "./snapshot";
import type { CheapestResponse, CombosResponse, CountryResponse, GlobeResponse, Range } from "./types";

const FALLBACK = "fixtures-fallback";

export const API_MODE: "static" | "worker" = import.meta.env.VITE_API_MODE === "worker" ? "worker" : "static";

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

async function get<T>(path: string): Promise<Result<T>> {
  if (fixtures) return viaFixtures<T>(path);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`/api${path}`, { signal: ctrl.signal, headers: { accept: "application/json" } });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.includes("json")) throw new Error(`HTTP ${res.status}`);
    return { data: normalizeAsOf((await res.json()) as T & { asOf?: string }) as T, cached: res.headers.get("x-fare-globe-cache") === "hit" };
  } catch (err) {
    if (import.meta.env.DEV) {
      console.info("[antipode] /api unreachable, using sample data", err);
      fixtures = true;
      listeners.forEach((fn) => fn());
      // A snapshot path has no sample-data twin: the caller retries through the contract path.
      if (path.endsWith(".json")) throw new Error(FALLBACK);
      return viaFixtures<T>(path);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const join = (...parts: string[]) => {
  const q = parts.filter(Boolean).join("&");
  return q ? `?${q}` : "";
};

/** A snapshot file, or null when it doesn't exist (404); other failures still throw. */
async function file<T>(path: string): Promise<Result<T> | null> {
  try {
    return await get<T>(path);
  } catch (err) {
    if (err instanceof Error && err.message === "HTTP 404") return null;
    throw err;
  }
}

const anyCached = (rs: Result<unknown>[]) => rs.some((r) => r.cached);

/** Month files for a range, merged; when any month is missing, the all-dates file cut to the range. */
async function monthly<T>(
  base: string,
  r: Range,
  merge: (xs: T[]) => T,
  cut: (all: T, r: Range) => T,
): Promise<Result<T>> {
  const parts = await Promise.all(monthsIn(r).map((ym) => file<T>(`${base}/${ym}.json`)));
  const got = parts.filter((p): p is Result<T> => !!p);
  if (got.length && got.length === parts.length) return { data: merge(got.map((p) => p.data)), cached: anyCached(got) };
  const all = await get<T>(`${base}.json`);
  return { data: cut(all.data, r), cached: all.cached };
}

const snapshot = {
  globe: async (r: Range | null): Promise<Result<GlobeResponse>> => {
    if (!r) return get<GlobeResponse>("/globe.json");
    // No all-dates fallback for the globe: it can't be cut by month, so months with no file are left out.
    const parts = (await Promise.all(monthsIn(r).map((ym) => file<GlobeResponse>(`/globe/${ym}.json`)))).filter(
      (p): p is Result<GlobeResponse> => !!p,
    );
    if (!parts.length) return get<GlobeResponse>("/globe.json");
    return { data: mergeGlobes(parts.map((p) => p.data)), cached: anyCached(parts) };
  },
  cheapest: async (r: Range | null, limit: number): Promise<Result<CheapestResponse>> => {
    if (!r) {
      const res = await get<CheapestResponse>("/cheapest.json");
      return { ...res, data: { ...res.data, fares: res.data.fares.slice(0, limit) } };
    }
    const g = await snapshot.globe(r);
    return { data: cheapestFromGlobe(g.data, limit), cached: g.cached };
  },
  country: (cc: string, r: Range | null) => {
    const base = `/country/${encodeURIComponent(cc.toUpperCase())}`;
    return r ? monthly<CountryResponse>(base, r, mergeCountries, filterCountry) : get<CountryResponse>(`${base}.json`);
  },
  combos: (cc: string, r: Range | null) => {
    const base = `/combos/${encodeURIComponent(cc.toUpperCase())}`;
    return r ? monthly<CombosResponse>(base, r, mergeCombos, filterCombos) : get<CombosResponse>(`${base}.json`);
  },
};

const worker = {
  globe: (r: Range | null) => get<GlobeResponse>(`/globe${join(rangeQuery(r))}`),
  cheapest: (r: Range | null, limit = 50) => get<CheapestResponse>(`/cheapest${join(rangeQuery(r), `limit=${limit}`)}`),
  country: (cc: string, r: Range | null) =>
    get<CountryResponse>(`/country/${encodeURIComponent(cc)}${join(rangeQuery(r))}`),
  combos: (cc: string, r: Range | null) =>
    get<CombosResponse>(`/combos${join(`country=${encodeURIComponent(cc)}`, rangeQuery(r))}`),
};

/** Static snapshot unless sample data is on; a dev-mode fallback to sample data retries the contract path. */
async function pick<T>(fromSnapshot: () => Promise<Result<T>>, fromContract: () => Promise<Result<T>>): Promise<Result<T>> {
  if (API_MODE !== "static" || fixtures) return fromContract();
  try {
    return await fromSnapshot();
  } catch (err) {
    if (fixtures) return fromContract();
    throw err;
  }
}

export const api = {
  globe: (r: Range | null) => pick(() => snapshot.globe(r), () => worker.globe(r)),
  cheapest: (r: Range | null, limit = 50) => pick(() => snapshot.cheapest(r, limit), () => worker.cheapest(r, limit)),
  country: (cc: string, r: Range | null) => pick(() => snapshot.country(cc, r), () => worker.country(cc, r)),
  combos: (cc: string, r: Range | null) => pick(() => snapshot.combos(cc, r), () => worker.combos(cc, r)),
};
