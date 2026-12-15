// Numbers the shared sorts rank by (Dec 15). Pure: the caller passes the airport lookup (places.json).
//
// Price per mile = the whole trip's price ÷ the straight-line (great-circle) miles of the tickets as bought,
// each ticket measured from its own departure airport: a round-trip ticket counts there and back, a one-way
// counts once, a multi-country trip sums its legs. A trip with an airport we can't place has no value and
// sorts last. Distance = straight-line miles from the departure airport to the destination airport.
import { haversineKm } from "../antipode";
import type { Fare } from "../types";

export type Place = (code: string) => [number, number] | null;

const KM_TO_MI = 0.621371;

const at = (place: Place, airport: string | undefined, city?: string): [number, number] | null =>
  (airport ? place(airport) : null) ?? (city ? place(city) : null);

type Leg = Pick<Fare, "originAirport" | "destAirport" | "destCity" | "oneWay" | "return"> & { trip?: Fare["trip"] };

function legMiles(l: Leg, place: Place): number | null {
  const a = at(place, l.originAirport);
  const b = at(place, l.destAirport, l.destCity);
  if (!a || !b) return null;
  const one = haversineKm(a[0], a[1], b[0], b[1]) * KM_TO_MI;
  return !l.oneWay && l.return ? 2 * one : one;
}

/** Straight-line miles flown on the tickets, or null when any airport is unknown. */
export function tripMiles(f: Leg, place: Place): number | null {
  return legsMiles(f.trip?.pieces?.length ? f.trip.pieces : [f], place);
}

/** Miles over several tickets (a multi-country trip's legs). */
export function legsMiles(legs: Leg[], place: Place): number | null {
  if (!legs.length) return null;
  let sum = 0;
  for (const l of legs) {
    const m = legMiles(l, place);
    if (m == null || !(m > 0)) return null;
    sum += m;
  }
  return sum;
}

/** Cents per mile for a whole-trip price, or null. */
export const centsPerMile = (price: number, miles: number | null) => (miles && miles > 0 && price > 0 ? (price * 100) / miles : null);

/** Miles from the departure airport to the destination, one way. */
export function awayMiles(f: Leg, place: Place): number | null {
  const first = f.trip?.pieces?.[0] ?? f;
  const a = at(place, first.originAirport);
  const b = at(place, f.destAirport, f.destCity);
  return a && b ? haversineKm(a[0], a[1], b[0], b[1]) * KM_TO_MI : null;
}

/** "3.1¢/mi", "14¢/mi", "$1.97/mi" */
export function formatCentsPerMile(c: number): string {
  if (c >= 100) return `$${(c / 100).toFixed(2)}/mi`;
  return `${c < 10 ? c.toFixed(1) : Math.round(c)}¢/mi`;
}

/** "3,420 mi away" */
export const formatAway = (mi: number) => `${Math.round(mi).toLocaleString("en-US")} mi away`;

/** Sort by a number, low first or high first; rows with no number always go last. Stable on ties via `tie`. */
export function sortByValue<T>(rows: T[], val: (r: T) => number | null, desc: boolean, tie: (a: T, b: T) => number = () => 0): T[] {
  const keyed = rows.map((r) => ({ r, v: val(r) }));
  keyed.sort((a, b) => {
    if (a.v == null || b.v == null) return a.v == null ? (b.v == null ? tie(a.r, b.r) : 1) : -1;
    return (desc ? b.v - a.v : a.v - b.v) || tie(a.r, b.r);
  });
  return keyed.map((k) => k.r);
}
