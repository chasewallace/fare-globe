// Builds data/surface-routes.json, the static surface-route graph (src/surface/graph.ts), from
//   1. data/surface/operators.json: facts read from operators' own route pages (always included);
//   2. with --osm: OpenStreetMap route=ferry ways and relations near the candidate cities, via Overpass.
//
//   npx tsx scripts/build-surface.ts [--osm] [--db data/antipode.sqlite] [--out data/surface-routes.json]
//   (npm run surface:build -- --osm)
//
// Overpass is used politely: a few chunked `around` queries, one at a time with a pause between them, each
// response cached in data/surface/cache/ (gitignored) so a re-run sends nothing, and a generic User-Agent
// with no personal details. No API key is needed. Prices: OSM carries none, so OSM routes have priceUsd
// null and never price a leg (no estimates anywhere, Dec 13).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { HOME_CITIES, HUBS } from "../src/config";
import { createGeo, distanceKm, type Geo } from "../src/geo";
import { candidateCities } from "../src/pairs";
import type { SurfaceGraph, SurfaceRoute } from "../src/surface/graph";
import { OSM_ATTRIBUTION, overpassQuery, routesFromOverpass, type OverpassResponse } from "../src/surface/osm";
import type { Fare } from "../src/types";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
export const USER_AGENT = "antipode-surface-build/0.1";
export const OPERATOR_ATTRIBUTION = "Bus, train and ferry facts from each operator's own published pages (sourceUrl per route), read on checkedOn";
const CHUNK = 25; // points per Overpass query
const RADIUS_M = 60_000; // ferry terminals within 60 km of a city (Piraeus, Athinios, Dover...)
const PAUSE_MS = 5_000;

/** Candidate cities from the committed fares (outbound destinations, inbound origins) plus the hubs. */
export function citiesFromDb(dbPath: string, geo: Geo): string[] {
  if (!existsSync(dbPath)) return candidateCities([], geo, HUBS);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const rows = db.prepare("SELECT DISTINCT origin_city AS o, dest_city AS d FROM fares").all() as { o: string; d: string }[];
  db.close();
  const fares = rows.map((r) => ({ originCity: r.o, destCity: r.d }) as Fare);
  return candidateCities(fares, geo, HUBS).filter((c) => !HOME_CITIES.has(c));
}

/** Nearest candidate city to a point, within maxKm, else null. */
export function nearestCity(geo: Geo, cities: string[], maxKm = RADIUS_M / 1000) {
  const pts = cities.map((c) => geo.city(c)!).filter(Boolean);
  return (p: { lat: number; lon: number }): string | null => {
    let best: string | null = null;
    let bestKm = maxKm;
    for (const c of pts) {
      const km = distanceKm(c, p);
      if (km <= bestKm) [best, bestKm] = [c.code, km];
    }
    return best;
  };
}

async function overpass(query: string, cacheDir: string, fetchImpl: typeof fetch, log: (l: string) => void): Promise<OverpassResponse> {
  const file = join(cacheDir, `${createHash("sha256").update(query).digest("hex").slice(0, 16)}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetchImpl(OVERPASS_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
      body: new URLSearchParams({ data: query }).toString(),
    });
    if (res.ok) {
      const json = (await res.json()) as OverpassResponse;
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(file, JSON.stringify(json));
      return json;
    }
    if (res.status !== 429 && res.status !== 504) throw new Error(`Overpass HTTP ${res.status}`);
    const wait = 30_000 * attempt;
    log(`  Overpass ${res.status} (busy); waiting ${wait / 1000}s`);
    await new Promise((r) => setTimeout(r, wait));
  }
  throw new Error("Overpass stayed busy after 3 tries; run again later (cached chunks are kept)");
}

export interface BuildOptions {
  osm: boolean;
  dbPath: string;
  outPath: string;
  operatorsPath?: string;
  cacheDir?: string;
  now?: Date;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export async function buildSurface(o: BuildOptions): Promise<SurfaceGraph> {
  const log = o.log ?? ((l: string) => console.log(l));
  const now = o.now ?? new Date();
  const geo = createGeo();
  const ops = JSON.parse(readFileSync(o.operatorsPath ?? join(ROOT, "data/surface/operators.json"), "utf8")) as { routes: SurfaceRoute[] };
  for (const r of ops.routes) if (!geo.city(r.from) || !geo.city(r.to)) throw new Error(`operators.json: unknown city in ${r.from}-${r.to}`);
  const routes: SurfaceRoute[] = [...ops.routes];
  const attribution = [OPERATOR_ATTRIBUTION];

  if (o.osm) {
    const cities = citiesFromDb(o.dbPath, geo);
    const points = cities.map((c) => geo.city(c)!);
    const near = nearestCity(geo, cities);
    const checkedOn = now.toISOString().slice(0, 10);
    const cacheDir = o.cacheDir ?? join(ROOT, "data/surface/cache");
    const seen = new Set(routes.map((r) => [r.from, r.to].sort().join("|") + "|" + r.mode));
    let added = 0;
    for (let i = 0; i < points.length; i += CHUNK) {
      const q = overpassQuery(points.slice(i, i + CHUNK), RADIUS_M);
      log(`Overpass chunk ${i / CHUNK + 1}/${Math.ceil(points.length / CHUNK)}`);
      const cached = existsSync(join(cacheDir, `${createHash("sha256").update(q).digest("hex").slice(0, 16)}.json`));
      const resp = await overpass(q, cacheDir, o.fetchImpl ?? fetch, log);
      for (const r of routesFromOverpass(resp, near, checkedOn)) {
        const k = `${r.from}|${r.to}|ferry`;
        if (seen.has(k)) continue; // an operator route for the same pair and mode wins
        seen.add(k);
        routes.push(r);
        added++;
      }
      if (!cached && i + CHUNK < points.length) await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
    log(`OSM ferry routes between candidate cities: ${added}`);
    if (added) attribution.push(OSM_ATTRIBUTION);
  }

  routes.sort((x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to) || x.mode.localeCompare(y.mode));
  const graph: SurfaceGraph = { version: 1, generatedAt: now.toISOString(), attribution, routes };
  writeFileSync(o.outPath, JSON.stringify(graph, null, 1) + "\n");
  log(`wrote ${routes.length} routes to ${o.outPath}`);
  return graph;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const get = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  buildSurface({
    osm: argv.includes("--osm"),
    dbPath: resolve(ROOT, get("--db") ?? "data/antipode.sqlite"),
    outPath: resolve(ROOT, get("--out") ?? "data/surface-routes.json"),
  }).catch((e) => {
    console.error(`SURFACE BUILD FAILED: ${(e as Error).message}`);
    process.exit(1);
  });
}
