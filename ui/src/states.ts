// US states on the globe (FLAGS.usStates, off by default; ?flags=usStates turns it on).
// Shapes: ui/data/us-states-10m.json (us-atlas, Census 2017 cartographic boundaries; scripts/build-us-states.ts),
// copied to /generated/ by ui/scripts/prepare.mjs and loaded only when the flag is on.
// Fares: public/api/states.json (src/states.ts): real domestic round trips from home, by state. A state with
// no real round trip stays grey. Nothing here estimates, sums or invents a price: a state shows one of its
// own fares or "No fare".
import { byFitThenFresh } from "../../src/freshness";
import { geoContains } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { Feature, MultiLineString } from "geojson";
import { US_STATES, usStateName } from "../../src/us-states";
import { matches, type DateFilter } from "./dates";
import { anchorOf, inBounds, unionBounds } from "./geo";
import type { Fare, StatesResponse } from "./types";

export interface StateShape {
  st: string;
  name: string;
  features: Feature[];
  bounds: [[number, number], [number, number]];
  anchor: [number, number]; // [lng, lat]
}

export interface StatesGeo {
  shapes: Map<string, StateShape>;
  /** lines between two states (the national outline is the country layer's) */
  borders: MultiLineString;
}

// Pill anchors where the largest polygon's centroid reads badly. [lng, lat]
const ANCHORS: Record<string, [number, number]> = {
  FL: [-81.6, 28.2], // the peninsula, not the panhandle
  HI: [-157.9, 21.4], // Oahu (Honolulu), not the Big Island
  MI: [-84.7, 43.3],
  LA: [-92.2, 31],
  AK: [-150, 63.5],
  MD: [-76.8, 39.1],
  VA: [-78.6, 37.6],
};

export function buildStatesGeo(topo: any): StatesGeo {
  const obj = topo.objects.states;
  const fc = feature(topo, obj) as { features: Feature[] };
  const shapes = new Map<string, StateShape>();
  for (const f of fc.features) {
    const st = String(f.id);
    const features = [f];
    shapes.set(st, { st, name: usStateName(st), features, bounds: unionBounds(features), anchor: ANCHORS[st] ?? anchorOf(features) });
  }
  const borders = mesh(topo, obj, (a: any, b: any) => a !== b) as MultiLineString;
  return { shapes, borders };
}

let states: Promise<StatesGeo> | null = null;
export function loadStatesGeo(): Promise<StatesGeo> {
  states ??= fetch("/generated/us-states-10m.json")
    .then((r) => {
      if (!r.ok) throw new Error(`us-states ${r.status}`);
      return r.json();
    })
    .then(buildStatesGeo);
  return states;
}

/** State under a point, or null. */
export function stateAt(g: StatesGeo, lng: number, lat: number): string | null {
  for (const s of g.shapes.values()) {
    if (!inBounds(s.bounds, lng, lat)) continue;
    for (const f of s.features) if (geoContains(f, [lng, lat])) return s.st;
  }
  return null;
}

/** A state fare is only ever a real, complete round trip. Anything else is dropped, never shown. */
export const isShowableStateFare = (f: Fare | null | undefined): f is Fare =>
  !!f && !f.oneWay && !!f.return && typeof f.price === "number" && f.price > 0;

/**
 * Each state's shown fare: its cheapest round trip, or with a date filter its cheapest round trip that
 * matches the dates (null = grey). Every one of the 50 states is in the map.
 */
export function stateShown(doc: StatesResponse | null, f: DateFilter | null, now: number = Date.now()): Map<string, Fare | null> {
  const out = new Map<string, Fare | null>();
  for (const s of US_STATES) {
    const e = doc?.states?.[s.code];
    let fare: Fare | null = null;
    if (e) {
      const pool = f ? (e.fares ?? []).filter((x) => matches(x, f)) : [e.cheapestRoundTrip, ...(e.fares ?? [])];
      for (const x of pool) if (isShowableStateFare(x) && (!fare || byFitThenFresh(x, fare, now) < 0)) fare = x; // C22
    }
    out.set(s.code, fare ? { ...fare, state: s.code } : null);
  }
  return out;
}

/** State fares for the list, cheapest first (one per state). */
export function stateListFares(shown: Map<string, Fare | null>, now: number = Date.now()): Fare[] {
  return [...shown.values()].filter(isShowableStateFare).sort((a, b) => byFitThenFresh(a, b, now) || (a.state ?? "").localeCompare(b.state ?? "")); // C22
}

/** Merge state fares into a price-ranked list (stable: on a tie the country stays first). */
export function mergeByPrice(ranked: Fare[], extra: Fare[]): Fare[] {
  return [...ranked.map((f, i) => ({ f, k: 0, i })), ...extra.map((f, i) => ({ f, k: 1, i }))]
    .sort((a, b) => a.f.price - b.f.price || a.k - b.k || a.i - b.i)
    .map((x) => x.f);
}

/** "Round-trip fares for 30 of 50 states" */
export function statesCoverageText(shown: Map<string, Fare | null>): string {
  const n = [...shown.values()].filter(Boolean).length;
  return `Round-trip fares for ${n} of ${US_STATES.length} states`;
}
