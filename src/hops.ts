// Hop fares between stops (HOPS in src/config.ts, docs/multi-country.md). Chase, Dec 15: "add multi country
// pulls". A trip like DC -> Paris -> Madrid -> DC needs a real Paris -> Madrid fare, and every other pull starts
// or ends in DC, so the cache almost never holds one. This picks the pairs worth a call:
//
//   - data/hop-clusters.json lists clusters of nearby cities; every city is paired with every other city of its
//     cluster in ANOTHER country (a same-country hop adds no country), at most HOPS.maxKm apart, both ways.
//   - Each pair is a non-DC "route" cell (src/nondc.ts): one prices_for_dates call, every cached date, one-way.
//     Same storage, ingest and recheck rotation as the wishlist hops (3 days after rows, 10 after none).
//   - Order: pairs whose ends DC already reaches cheaply first (a one-way out to A plus a one-way home from B,
//     or a round trip to A or B for a side trip), cheapest anchor first; pairs with no DC fare at either end last.
//
// Nothing here makes a price: every stored row is a fare Travelpayouts returned.
import { existsSync, readFileSync } from "node:fs";
import { DOMESTIC_COUNTRIES, HOME_CITIES, HOPS } from "./config";
import { distanceKm, type Geo } from "./geo";
import { desiredNonDcCells, isDueNonDc, type NonDcCell, type NonDcNeed } from "./nondc";
import type { Fare } from "./types";

export interface HopClustersFile {
  note?: string;
  clusters: { label: string; cities: string[] }[];
}

const CODE = /^[A-Z]{3}$/;

/** Problems with the file, in words; [] when it is fine. */
export function checkHopClusters(f: unknown): string[] {
  const x = f as Partial<HopClustersFile> | null;
  if (!x || typeof x !== "object") return ["not an object"];
  if (!Array.isArray(x.clusters)) return ["clusters must be a list"];
  const errs: string[] = [];
  x.clusters.forEach((c, i) => {
    if (!c || !Array.isArray(c.cities)) return void errs.push(`cluster ${i + 1} has no cities list`);
    for (const code of c.cities) if (typeof code !== "string" || !CODE.test(code)) errs.push(`cluster ${i + 1}: "${String(code)}" is not a 3-letter code`);
  });
  return errs;
}

/** The clusters, or [] when the file is missing or broken (logged, never fatal). */
export function loadHopClusters(path: string, log: (l: string) => void = () => {}): HopClustersFile["clusters"] {
  if (!existsSync(path)) return [];
  let f: unknown;
  try {
    f = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    log(`hop clusters: ${path} is not valid JSON, skipped`);
    return [];
  }
  const errs = checkHopClusters(f);
  if (errs.length) {
    log(`hop clusters skipped: ${errs.slice(0, 3).join("; ")}`);
    return [];
  }
  return (f as HopClustersFile).clusters;
}

/** Every ordered pair within a cluster: known codes, different countries, none in the US, at most maxKm apart. */
export function hopPairs(clusters: HopClustersFile["clusters"], geo: Geo, maxKm: number = HOPS.maxKm): NonDcNeed[] {
  const seen = new Set<string>();
  const out: NonDcNeed[] = [];
  for (const cl of clusters) {
    const cities = [...new Set(cl.cities)].filter((c) => {
      const g = geo.city(c);
      return !!g && !DOMESTIC_COUNTRIES.has(g.country);
    });
    for (const from of cities)
      for (const to of cities) {
        if (from === to || seen.has(`${from}-${to}`)) continue;
        const a = geo.city(from)!;
        const b = geo.city(to)!;
        if (a.country === b.country || distanceKm(a, b) > maxKm) continue;
        seen.add(`${from}-${to}`);
        out.push({ from, to });
      }
  }
  return out;
}

/** Cheapest DC fares per city: a one-way out, a one-way home, a round trip. Departed fares are ignored. */
export interface Anchor {
  out?: number;
  home?: number;
  rt?: number;
}

export function dcAnchors(fares: Fare[], geo: Geo, now: number): Map<string, Anchor> {
  const today = new Date(now).toISOString().slice(0, 10);
  const out = new Map<string, Anchor>();
  const set = (city: string, k: keyof Anchor, p: number) => {
    const a = out.get(city) ?? out.set(city, {}).get(city)!;
    if (a[k] === undefined || p < a[k]!) a[k] = p;
  };
  for (const f of fares) {
    if (f.departDate < today) continue;
    const fromHome = HOME_CITIES.has(f.originCity);
    const toHome = HOME_CITIES.has(f.destCity);
    if (fromHome === toHome) continue;
    if (fromHome) set(geo.cityCode(f.destCity), f.returnDate === null ? "out" : "rt", f.priceUsd);
    else if (f.returnDate === null) set(geo.cityCode(f.originCity), "home", f.priceUsd);
  }
  return out;
}

/** What DC costs around the hop A -> B: out to A + home from B (open jaw), or a round trip to A or B (side trip). */
export function anchorPrice(p: NonDcNeed, anchors: Map<string, Anchor>): number | null {
  const a = anchors.get(p.from) ?? {};
  const b = anchors.get(p.to!) ?? {};
  const opts = [a.out !== undefined && b.home !== undefined ? a.out + b.home : undefined, a.rt, b.rt].filter((x): x is number => x !== undefined);
  return opts.length ? Math.min(...opts) : null;
}

/** Pairs in pull order: anchored pairs by anchor price, then the rest in file order. */
export function rankHopPairs(pairs: NonDcNeed[], anchors: Map<string, Anchor>): NonDcNeed[] {
  return pairs
    .map((p, i) => ({ p, i, v: anchorPrice(p, anchors) }))
    .sort((x, y) => (x.v === null ? 1 : 0) - (y.v === null ? 1 : 0) || (x.v ?? 0) - (y.v ?? 0) || x.i - y.i)
    .map((x) => x.p);
}

const NO_CFG = { origins: [], routes: [], dueSlackHours: 0 };

/** Due hop cells in pull order (stored state where a pair was asked before). The caller caps the count. */
export function planHops(ranked: NonDcNeed[], stored: Map<string, NonDcCell>, now: number, dueSlackHours: number): NonDcCell[] {
  return desiredNonDcCells(NO_CFG, now, ranked)
    .map((c) => stored.get(c.key) ?? c)
    .filter((c) => isDueNonDc(c, now, dueSlackHours));
}
