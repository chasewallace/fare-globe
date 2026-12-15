// Collects what the leaderboard ranks: the country file of every country on the globe with a complete
// trip. Only runs when the leaderboard is opened (FLAGS.leaderboard): one small file per country, a few at a time; index.ts keeps the result for the session.
//
// Snapshot files are read through createStaticApi with the globe already in hand, so the country handler
// doesn't re-read globe.json for every country (api.country would). Fixtures mode passes api's own readers.
import { createStaticApi, snapshotUrl, type Loader } from "../static-api";
import type { CountryResponse, GlobeResponse } from "../types";
import type { MultiDoc, Snapshot } from "./rank";

const CONCURRENCY = 6;
const TIMEOUT_MS = 10000;

/** One snapshot file over HTTP; 404 = absent. */
export async function fetchJson<T>(name: string): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(snapshotUrl(name), { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (res.status === 404) return null;
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) throw new Error(`HTTP ${res.status} for ${name}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Runs fn over items, at most `limit` at a time; results in input order. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Countries on the globe with a complete trip (legacy snapshots: a round trip). */
export const pricedCountries = (g: GlobeResponse) =>
  Object.entries(g.countries)
    .filter(([, v]) => v.cheapestTrip || v.cheapestRoundTrip)
    .map(([cc]) => cc)
    .sort();

export interface Readers {
  country: (cc: string) => Promise<CountryResponse | null>;
  /** multi.json (multi-country trips); absent or null = none */
  multi?: () => Promise<MultiDoc | null>;
}

/** Readers over snapshot documents ("country-AR"), with the globe already loaded. */
export function snapshotReaders(globe: GlobeResponse, load: Loader): Readers {
  const handle = createStaticApi(<U,>(name: string) => (name === "globe" ? Promise.resolve(globe as U) : load<U>(name)));
  return {
    country: async (cc) => (await handle(`/country/${cc}`)) as CountryResponse,
    multi: () => load<MultiDoc>("multi"),
  };
}

export interface Loaded extends Snapshot {
  /** files that failed to load (network); the board still ranks the rest */
  failed: number;
}

export async function collectSnapshot(globe: GlobeResponse, read: Readers): Promise<Loaded> {
  let failed = 0;
  const safe = async <T,>(p: Promise<T>): Promise<T | null> => {
    try {
      return await p;
    } catch {
      failed++;
      return null;
    }
  };
  const [rows, multi] = await Promise.all([
    pool(pricedCountries(globe), CONCURRENCY, (cc) => safe(read.country(cc))),
    read.multi ? safe(read.multi()) : Promise.resolve(null),
  ]);
  return { countries: rows.filter((x): x is CountryResponse => !!x), multi, failed };
}
