// Complete trips (Chase, Dec 13): every price the app shows is the cost of a WHOLE trip that starts and
// ends in DC (DCA, IAD, BWI or the WAS city code). A bare one-way is never a destination's price.
// No estimates anywhere (Chase, Dec 13, 9:53 AM): every piece is a real observed fare with its own price and
// dates, and a trip that can't be fully priced from real fares is not shown.
//
// Per country, a complete trip is the cheapest of:
//   (a) round-trip     a real round-trip ticket home -> city -> home
//   (b) two-one-ways   "2 tickets": a real one-way home -> city plus a real one-way city -> home that leaves
//                      3-21 days after the outbound arrives (STAY_DAYS, issue #11), so there is always at
//                      least a few nights between the two separate tickets. Switch off with
//                      COMPLETE_TRIPS.oneWayPairs (round trips only).
// Open jaws and loops would need a leg between two cities (bus, ferry or a half round trip) that has no real
// price, so they are not complete trips.
// A country with a one-way out and no way home has no complete trip: it is grey, with `noWayHome`.
//
// The weak flag is recomputed on the complete-trip totals with the same rule as src/coverage.ts: the
// country's trips all come from one search day AND the best total is >= 40% above the median best total
// of the 5 nearest countries (needs >= 3).
import { COMPLETE_TRIPS, STAY_DAYS, WEAK } from "./config";
import { distanceKm, type Geo } from "./geo";
import { median } from "./history";
import { byFitThenFresh } from "./freshness";
import { bestFreshPair, type LegIndex } from "./join";
import { gfMultiCity, gfRoundTrip, HOME_LABEL, type ApiFare, type TripCtx } from "./trips";
import type { Fare } from "./types";
import type { CompleteTripInfo, TripKind } from "../ui/src/types";

export type { CompleteTripInfo, TripKind };

/** One candidate complete trip. Legs are converted to contract fares only for trips that are shown. */
export interface Cand {
  cc: string;
  kind: TripKind;
  total: number;
  depart: string;
  /** the day the trip leaves for home */
  ret: string;
  /** the real fares the price is the sum of: one round trip, or an outbound and an inbound one-way */
  fares: Fare[];
  /** search days (found_at day) of the pieces: observations for the weak rule */
  days: string[];
  /** newest found_at among the pieces */
  seen: string;
  /** oldest found_at among the pieces: the trip's age (A1 2.3 d) */
  seenAt: string;
  /** C22: the worst fit among the pieces (0 a trip you'd take, 1 times unknown, 2 long or 2+ stops) */
  fit: 0 | 1 | 2;
  /** stable identity, so a month or week view can tell it is the same trip as the overall best */
  key: string;
  /** lat/lon of the first destination, for the weak rule's neighbours */
  point?: { lat: number; lon: number };
}

const fareKey = (f: Fare) => `${f.originAirport ?? f.originCity}-${f.destAirport ?? f.destCity}-${f.departDate}-${f.returnDate ?? ""}-${f.priceUsd}`;
const dayOf = (iso: string) => iso.slice(0, 10);

const homeAirport = (f: Fare) => f.originAirport ?? f.originCity;
const pointOf = (geo: Geo, code: string | undefined, city: string) => (code && geo.point(code)) || geo.city(city) || undefined;

export function roundTripCand(geo: Geo, cc: string, f: Fare): Cand {
  return {
    cc, kind: "round-trip", total: f.priceUsd, depart: f.departDate, ret: f.returnDate!, fares: [f], days: [dayOf(f.foundAt)], seen: f.foundAt, seenAt: f.foundAt, fit: f.fit ?? 1,
    key: `rt:${fareKey(f)}`, point: pointOf(geo, f.destAirport, f.destCity),
  };
}

export function pairCand(geo: Geo, cc: string, o: Fare, i: Fare): Cand {
  return {
    cc, kind: "two-one-ways", total: o.priceUsd + i.priceUsd, depart: o.departDate, ret: i.departDate, fares: [o, i],
    days: [dayOf(o.foundAt), dayOf(i.foundAt)], seen: o.foundAt > i.foundAt ? o.foundAt : i.foundAt, seenAt: o.foundAt < i.foundAt ? o.foundAt : i.foundAt,
    fit: Math.max(o.fit ?? 1, i.fit ?? 1) as 0 | 1 | 2, key: `ow:${fareKey(o)}+${fareKey(i)}`, point: pointOf(geo, o.destAirport, o.destCity),
  };
}

/**
 * The cheapest date-compatible pair of one-ways for a city: outbound one-ways `outs` (already filtered to a
 * month or week when needed) and every inbound one-way home from the same city, 3-21 days apart.
 */
export function bestCityPair(idx: LegIndex, city: string, outs: Fare[], now = Date.now()): [Fare, Fare] | null {
  const ins = idx.inOW.get(city) ?? [];
  if (!outs.length || !ins.length) return null;
  return bestFreshPair(outs, ins, STAY_DAYS.min, STAY_DAYS.max, now); // 3-21 day stay, always (issue #11); fresh with fresh first
}

/** C22: fit, then fresh first (a trip's age is its oldest ticket's), then cheapest; then a stable key. */
export const candOrder = (a: Cand, b: Cand, now: number) =>
  byFitThenFresh({ price: a.total, seenAt: a.seenAt, fit: a.fit }, { price: b.total, seenAt: b.seenAt, fit: b.fit }, now) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
export const cheaperCand = (a: Cand, b: Cand | undefined, now = Date.now()) => !b || candOrder(a, b, now) < 0;

/** Every complete-trip candidate for one country, optionally limited to an outbound departure predicate. */
export function countryCands(
  ctx: { geo: Geo; idx: LegIndex; now: number },
  cc: string,
  outbound: Fare[],
  departOk: (date: string) => boolean = () => true,
): Cand[] {
  const { geo, idx } = ctx;
  const out: Cand[] = [];
  const owCities = new Set<string>();
  for (const f of outbound) {
    if (f.returnDate !== null) {
      if (departOk(f.departDate)) out.push(roundTripCand(geo, cc, f));
    } else owCities.add(f.destCity);
  }
  if (!COMPLETE_TRIPS.oneWayPairs) return out;
  for (const city of owCities) {
    const outs = (idx.outOW.get(city) ?? []).filter((f) => departOk(f.departDate));
    const p = bestCityPair(idx, city, outs, ctx.now);
    if (p) out.push(pairCand(geo, cc, p[0], p[1]));
  }
  return out;
}

export function cheapestCand(list: Cand[], now = Date.now()): Cand | null {
  let best: Cand | undefined;
  for (const c of list) if (cheaperCand(c, best, now)) best = c;
  return best ?? null;
}

/**
 * Weak rule on complete-trip totals. `best` = each country's cheapest trip; `days` = every search day seen
 * among that country's candidate trips. Returns the countries whose best trip is weak.
 */
export function weakCountries(best: Map<string, Cand>, days: Map<string, Set<string>>): Set<string> {
  const pts = [...best.values()].filter((c): c is Cand & { point: { lat: number; lon: number } } => !!c.point);
  const weak = new Set<string>();
  for (const x of pts) {
    if ((days.get(x.cc)?.size ?? 0) > 1) continue;
    const near = pts
      .filter((y) => y.cc !== x.cc)
      .map((y) => ({ km: distanceKm(x.point, y.point), total: y.total }))
      .sort((a, b) => a.km - b.km)
      .slice(0, WEAK.neighbors);
    if (near.length < WEAK.minNeighbors) continue;
    if (x.total >= (1 + WEAK.aboveMedian) * median(near.map((n) => n.total))) weak.add(x.cc);
  }
  return weak;
}

const stripPiece = (f: ApiFare): ApiFare => {
  const { weak: _w, options: _o, ...rest } = f as ApiFare & { weak?: boolean; options?: unknown };
  return rest;
};

/** The oldest seenAt among a trip's tickets; undefined if any is undated (unknown is never fresh). */
export function oldestSeen(legs: { seenAt?: string }[]): string | undefined {
  let oldest: string | undefined;
  for (const l of legs) {
    if (!l.seenAt) return undefined;
    if (!oldest || Date.parse(l.seenAt) < Date.parse(oldest)) oldest = l.seenAt;
  }
  return oldest;
}

/** A complete trip as a contract Fare: price = the whole trip, `trip` = its pieces. */
export function tripFare(ctx: TripCtx, c: Cand, opts: { weak?: boolean } = {}): ApiFare {
  const legs = c.fares.map((f) => stripPiece(ctx.toApi(f)));
  const [a, b] = c.fares;
  const url = c.kind === "round-trip"
    ? gfRoundTrip(homeAirport(a), a.destAirport ?? a.destCity, a.departDate, a.returnDate!)
    : gfMultiCity([{ from: homeAirport(a), to: a.destAirport ?? a.destCity, date: a.departDate }, { from: b.originAirport ?? b.originCity, to: b.destAirport ?? b.destCity ?? HOME_LABEL, date: b.departDate }]);
  const first = legs[0];
  const out: ApiFare = {
    ...first,
    price: Math.round(c.total),
    depart: c.depart,
    return: c.ret,
    oneWay: false,
    countryCode: c.cc,
    seenAt: oldestSeen(legs), // a trip takes its oldest ticket's (A1 2.3 d)
    seenDaysAgo: Math.max(...legs.map((l) => l.seenDaysAgo)),
    stale: legs.some((l) => l.stale),
    trip: { kind: c.kind, pieces: legs, googleFlightsUrl: url },
  };
  if (c.kind !== "round-trip") {
    // a single piece's Aviasales link, seller or deal figure would describe one ticket, not the trip
    delete out.link;
    delete out.pctBelowUsual;
    delete out.gate;
    if (new Set(legs.map((l) => l.airline)).size > 1) out.airline = "";
    out.stops = legs.every((l) => l.stops === 0) ? 0 : -1;
  }
  delete out.weak;
  if (opts.weak) out.weak = true;
  return out;
}

/** The internal fares a candidate's price rests on (for the acceptance tests and stats). */
export const candFares = (c: Cand): Fare[] => c.fares;
