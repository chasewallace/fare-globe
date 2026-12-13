// Complete round trips only: a fare counts when it leaves from DC and comes back to DC on a known date.
// Twists (surprise me, weekend escapes) use this and nothing else, so they stay right after the
// complete-trip pricing change (duet/complete-trips) lands: bare one-ways never qualify.

/** DC airports and the Washington metro city code. A round trip returns to its origin city. */
export const DC_AIRPORTS: ReadonlySet<string> = new Set(["DCA", "IAD", "BWI", "WAS"]);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface TripLike {
  origin: string;
  depart: string | null | undefined;
  return: string | null | undefined;
  oneWay: boolean;
  /** where the return leg lands, when the data says; otherwise the origin (round-trip semantics) */
  returnTo?: string | null;
}

/** Depart and return dates present (return after depart), from DC and back to DC. */
export function isCompleteRoundTrip(t: TripLike): boolean {
  if (t.oneWay) return false;
  if (!t.depart || !t.return || !ISO_DAY.test(t.depart) || !ISO_DAY.test(t.return)) return false;
  if (t.return <= t.depart) return false;
  if (!DC_AIRPORTS.has(t.origin)) return false;
  return DC_AIRPORTS.has(t.returnTo ?? t.origin);
}
