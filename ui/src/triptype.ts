// Round trip / one-way: which fare a country shows. Round trip is the default.
// When a country has no fare of the selected type but has one of the other, that fare is shown with a small
// "one-way" / "round trip" label instead of grey: grey is reserved for no fare at all (Duet).
// Older snapshots (and the fixtures) only carry `cheapest`; its oneWay flag decides the type.
import type { Fare, GlobeResponse } from "./types";

export type TripType = "rt" | "ow";

export interface Shown {
  fare: Fare | null;
  /** the fare is of the other trip type (none of the selected type) */
  otherType: boolean;
}

export interface TripEntry {
  cheapest: Fare | null;
  cheapestRoundTrip?: Fare | null;
  cheapestOneWay?: Fare | null;
}

export const NONE: Shown = { fare: null, otherType: false };

function ofType(e: TripEntry, t: TripType): Fare | null {
  const split = t === "rt" ? e.cheapestRoundTrip : e.cheapestOneWay;
  if (split !== undefined) return split;
  const c = e.cheapest;
  return c && (t === "ow") === c.oneWay ? c : null;
}

export function shownFor(e: TripEntry | null | undefined, trip: TripType): Shown {
  if (!e) return NONE;
  const own = ofType(e, trip);
  if (own) return { fare: own, otherType: false };
  const other = ofType(e, trip === "rt" ? "ow" : "rt");
  return other ? { fare: other, otherType: true } : NONE;
}

/** Every country's shown fare for the trip type. */
export function shownMap(g: GlobeResponse | null, trip: TripType): Map<string, Shown> {
  const m = new Map<string, Shown>();
  for (const [cc, e] of Object.entries(g?.countries ?? {})) m.set(cc, shownFor(e, trip));
  return m;
}

/** Fares of the trip type from a list, or the other type when the list has none of it. */
export function faresForTrip(fares: Fare[], trip: TripType): { fares: Fare[]; otherType: boolean } {
  const own = fares.filter((f) => (trip === "ow") === f.oneWay);
  if (own.length || !fares.length) return { fares: own, otherType: false };
  return { fares, otherType: true };
}

/** The small label on a fare of the other type: "one-way" in round-trip view, "round trip" in one-way view. */
export const otherTypeLabel = (trip: TripType) => (trip === "rt" ? "one-way" : "round trip");

/** Ranked list of shown fares (cheapest first). */
export function rankedShown(map: Map<string, Shown>, exclude: Set<string>, limit: number): { fare: Fare; otherType: boolean }[] {
  return [...map]
    .filter(([cc, s]) => s.fare && !exclude.has(cc))
    .map(([, s]) => ({ fare: s.fare!, otherType: s.otherType }))
    .sort((a, b) => a.fare.price - b.fare.price)
    .slice(0, limit);
}
