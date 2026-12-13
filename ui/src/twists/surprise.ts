// "Surprise me" (FLAGS.twists): a random complete round trip from DC that is reasonably cheap.
//
// Rule:
//   1. Candidates: each country's shown fare that is a complete round trip (complete.ts): depart and
//      return dates, from DCA/IAD/BWI/WAS and back, at a real observed price. One-ways and anything flagged
//      estimate never qualify; only single real round-trip tickets do (no combos, stitched rungs or ground legs).
//   2. Countries already visited (this device's list or the been-there config) are left out, unless that
//      leaves nothing, in which case they come back in.
//   3. Sort by price and keep the cheapest third, but never fewer than 5 (or all of them, if fewer).
//   4. Pick one at random, never the same country twice in a row when there is another choice.
// So it lands somewhere cheap, but not on the single cheapest country every time.
import { isCompleteRoundTrip } from "./complete";
import type { Fare } from "../types";

export const SURPRISE = { poolShare: 1 / 3, poolMin: 5 } as const;

export interface Candidate {
  cc: string;
  fare: Fare;
}

export const fareIsComplete = (f: Fare): boolean =>
  isCompleteRoundTrip({ origin: f.originAirport, depart: f.depart, return: f.return, oneWay: f.oneWay, price: f.price, estimate: f.estimate });

/** The cheap pool the pick is drawn from, cheapest first. */
export function surprisePool(cands: Candidate[], exclude: Set<string> = new Set()): Candidate[] {
  const complete = cands.filter((c) => fareIsComplete(c.fare));
  const fresh = complete.filter((c) => !exclude.has(c.cc));
  const base = (fresh.length ? fresh : complete).slice().sort((a, b) => a.fare.price - b.fare.price || a.cc.localeCompare(b.cc));
  const size = Math.min(base.length, Math.max(SURPRISE.poolMin, Math.ceil(base.length * SURPRISE.poolShare)));
  return base.slice(0, size);
}

export function pickSurprise(
  cands: Candidate[],
  opts: { exclude?: Set<string>; last?: string | null; random?: () => number } = {},
): Candidate | null {
  const pool = surprisePool(cands, opts.exclude);
  const choices = pool.length > 1 && opts.last ? pool.filter((c) => c.cc !== opts.last) : pool;
  if (!choices.length) return null;
  const r = (opts.random ?? Math.random)();
  return choices[Math.min(choices.length - 1, Math.floor(r * choices.length))];
}
