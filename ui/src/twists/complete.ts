// Complete round trips only: a fare counts when it leaves from DC and comes back to DC on a known date,
// at a real observed price. Twists (surprise me, weekend escapes) use this and nothing else, so they stay
// right after the complete-trip pricing change (duet/complete-trips) lands: bare one-ways never qualify.
// No estimates (Chase, Dec 13 9:53 AM): a fare flagged estimate, or without a real positive price, is out.

/** DC airports and the Washington metro city code. A round trip returns to its origin city. */
export const DC_AIRPORTS: ReadonlySet<string> = new Set(["DCA", "IAD", "BWI", "WAS"]);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface TripLike {
  origin: string;
  depart: string | null | undefined;
  return: string | null | undefined;
  oneWay: boolean;
  /** observed price in USD; must be a real positive number */
  price: number | null | undefined;
  /** any estimate (half-RT sums, ground costs, guessed legs) disqualifies the trip */
  estimate?: boolean;
  /** where the return leg lands, when the data says; otherwise the origin (round-trip semantics) */
  returnTo?: string | null;
}

/** A real observed price: a finite number above zero. */
export const isRealPrice = (p: number | null | undefined): p is number => typeof p === "number" && Number.isFinite(p) && p > 0;

/** Not an estimate, a real price, depart and return dates (return after depart), from DC and back to DC. */
export function isCompleteRoundTrip(t: TripLike): boolean {
  if (t.oneWay || t.estimate === true || !isRealPrice(t.price)) return false;
  if (!t.depart || !t.return || !ISO_DAY.test(t.depart) || !ISO_DAY.test(t.return)) return false;
  if (t.return <= t.depart) return false;
  if (!DC_AIRPORTS.has(t.origin)) return false;
  return DC_AIRPORTS.has(t.returnTo ?? t.origin);
}
