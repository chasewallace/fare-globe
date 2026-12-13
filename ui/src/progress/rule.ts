// Antipode progress rules, shared by the nightly export (src/antipode-progress.ts) and the UI, so both pick
// the same trip and keep the same record. Pure, no DOM.
//
// Closest, with ties: the smallest km to go wins, but trips within PROGRESS.tieKm of the smallest count as the
// same distance (another airport in the same metro is not progress); the cheapest of those wins, then the
// earliest departure. No price cap: the record is about distance, so a pricey trip that gets meaningfully
// closer still wins, and the card shows its price.
import { haversineKm } from "../antipode";
import type { Fare } from "../types";

export const PROGRESS = {
  /** km within which two trips count as equally close (same metro); also the margin a new record must beat */
  tieKm: 25,
  /** DC to its antipode: half the Earth's circumference, the full length of the meter */
  halfEarthKm: haversineKm(0, 0, 0, 180),
} as const;

export const TIE_RULE =
  `Closest destination airport to the antipode wins. Trips within ${PROGRESS.tieKm} km of the closest count as tied; ` +
  `the cheapest of those wins, then the earliest departure. A new record must beat the old one by more than ${PROGRESS.tieKm} km.`;

export interface Candidate<T> {
  item: T;
  km: number;
  price: number;
  depart: string;
}

/** The tie rule above: closest, then within tieKm the cheapest, then the earliest departure. */
export function pickClosest<T>(cands: Candidate<T>[], tieKm: number = PROGRESS.tieKm): Candidate<T> | null {
  const xs = cands.filter((c) => Number.isFinite(c.km) && Number.isFinite(c.price));
  if (!xs.length) return null;
  const min = Math.min(...xs.map((c) => c.km));
  const tied = xs.filter((c) => c.km <= min + tieKm);
  tied.sort((a, b) => a.price - b.price || a.depart.localeCompare(b.depart) || a.km - b.km);
  return tied[0];
}

export interface AntipodeRecord {
  km: number;
  price: number;
  origin: string;
  destCity: string;
  /** absent when the record came from city-level price history */
  destAirport?: string;
  depart?: string;
  return?: string;
  /** UTC day the trip was first seen at this distance */
  reachedOn: string;
}

/**
 * The next best-so-far record. A candidate replaces `prev` only when it is more than tieKm closer. Among the
 * candidates that tie for closest, the record keeps the first day the distance was reached, and the cheapest
 * price seen that day.
 */
export function nextRecord(prev: AntipodeRecord | null, cands: AntipodeRecord[], tieKm: number = PROGRESS.tieKm): AntipodeRecord | null {
  const xs = cands.filter((c) => Number.isFinite(c.km) && Number.isFinite(c.price));
  if (!xs.length) return prev;
  const min = Math.min(...xs.map((c) => c.km));
  if (prev && min >= prev.km - tieKm) return prev;
  const tied = xs.filter((c) => c.km <= min + tieKm);
  tied.sort((a, b) => a.reachedOn.localeCompare(b.reachedOn) || a.price - b.price || a.km - b.km);
  return tied[0];
}

/** public/api/antipode.json, written by the nightly export. */
export interface ProgressDoc {
  generatedAt: string;
  asOf: string;
  antipode: { lat: number; lng: number };
  halfEarthKm: number;
  tieKm: number;
  rule: string;
  /** today's cheapest complete round trip that gets closest; km = km to go */
  closest: (Fare & { km: number }) | null;
  /** how many complete round trips were weighed */
  trips: number;
  /** best-so-far record; km rounded, destCityName for display */
  record: (AntipodeRecord & { destCityName?: string }) | null;
}
