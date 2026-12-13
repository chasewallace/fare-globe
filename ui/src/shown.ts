// Which price a country shows: its cheapest complete trip from DC back to DC (docs/api-contract.md
// "Complete trips"). There is no one-way view: a bare one-way is never a destination's price, and a country
// with only a one-way out and no way home is grey (`noWayHome`).
// Older snapshots (and the fixtures) carry only cheapest / cheapestRoundTrip / cheapestOneWay: the UI then
// shows a round trip only, never a one-way.
import type { Fare, GlobeEntry, GlobeResponse } from "./types";

export interface Shown {
  /** the country's cheapest complete trip; null = grey */
  fare: Fare | null;
  /** a one-way out was seen but no way home, so no complete trip */
  noWayHome: boolean;
}

export const NONE: Shown = { fare: null, noWayHome: false };

/** The complete trip a globe entry shows. */
export function shownFor(e: GlobeEntry | null | undefined): Shown {
  if (!e) return NONE;
  if (e.cheapestTrip !== undefined) return { fare: e.cheapestTrip ?? null, noWayHome: !e.cheapestTrip && e.noWayHome === true };
  // legacy snapshot: round trips only
  const rt = e.cheapestRoundTrip !== undefined ? e.cheapestRoundTrip : e.cheapest && !e.cheapest.oneWay ? e.cheapest : null;
  const ow = e.cheapestOneWay ?? (e.cheapest?.oneWay ? e.cheapest : null);
  return { fare: rt ?? null, noWayHome: !rt && !!ow };
}

/** Every country's shown trip. */
export function shownMap(g: GlobeResponse | null): Map<string, Shown> {
  const m = new Map<string, Shown>();
  for (const [cc, e] of Object.entries(g?.countries ?? {})) m.set(cc, shownFor(e));
  return m;
}

/** "2 tickets" for a trip made of a one-way out and a one-way home; "" for a single round-trip ticket. */
export const ticketsLabel = (f: Pick<Fare, "trip">) => (f.trip?.kind === "two-one-ways" ? "2 tickets" : "");

/** The line a card shows for a country with a one-way out and no way home. */
export const NO_WAY_HOME = "One-way out found, no way home yet";
