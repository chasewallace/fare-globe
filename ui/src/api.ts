// The only network access the UI makes: same-origin /api/* (the Worker). The browser never calls a
// fare API directly. ?fixtures=1 serves bundled sample data instead; in `npm run dev` the UI also
// falls back to the sample data when /api is unreachable.
import type { CheapestResponse, CombosResponse, CountryResponse, GlobeResponse, Range } from "./types";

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
    return { data: (await res.json()) as T, cached: res.headers.get("x-fare-globe-cache") === "hit" };
  } catch (err) {
    if (import.meta.env.DEV) {
      console.info("[antipode] /api unreachable, using sample data", err);
      fixtures = true;
      listeners.forEach((fn) => fn());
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

export const api = {
  globe: (r: Range | null) => get<GlobeResponse>(`/globe${join(rangeQuery(r))}`),
  cheapest: (r: Range | null, limit = 50) => get<CheapestResponse>(`/cheapest${join(rangeQuery(r), `limit=${limit}`)}`),
  country: (cc: string, r: Range | null) =>
    get<CountryResponse>(`/country/${encodeURIComponent(cc)}${join(rangeQuery(r))}`),
  combos: (cc: string, r: Range | null) =>
    get<CombosResponse>(`/combos${join(`country=${encodeURIComponent(cc)}`, rangeQuery(r))}`),
};
