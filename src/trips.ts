// Trip options for a single destination city (country file rows): a real round-trip ticket vs "2 tickets"
// (a real one-way out plus a real one-way home from the same city, 3-21 days later). Only real observed
// fares: no half round trips, no ground legs, no unpriced placeholders (Chase, Dec 13: no estimates).
// headline = cheapest option; every option carries its $ difference from the headline.
import { COMPLETE_TRIPS, HOME_CITIES, STAY_DAYS } from "./config";
import { fareBeats } from "./freshness";
import type { Geo } from "./geo";
import { bestFreshPair, indexLegs, type LegIndex } from "./join";
import type { Fare } from "./types";
import type { Fare as ApiFare, Option as ApiOption, Structure } from "../ui/src/types";

export type { ApiFare, ApiOption };

export const HOME_LABEL = "WAS";

export interface TripCtx {
  geo: Geo;
  now: number;
  months: string[];
  fares: Fare[];
  toApi: (f: Fare) => ApiFare;
  idx?: LegIndex;
}

const index = (ctx: TripCtx) => (ctx.idx ??= indexLegs(ctx.fares, ctx.now));

const GF = "https://www.google.com/travel/flights?q=";
export function gfRoundTrip(from: string, to: string, depart: string, ret: string): string {
  return GF + encodeURIComponent(`Flights from ${from} to ${to} on ${depart} through ${ret}`);
}
export function gfMultiCity(legs: { from: string; to: string; date: string }[]): string {
  return GF + encodeURIComponent(`Multi-city flights ${legs.map((l) => `${l.from} to ${l.to} on ${l.date}`).join(", ")}`);
}

const homeAirport = (f: Fare) => (HOME_CITIES.has(f.originCity) ? f.originAirport : f.destAirport) ?? HOME_LABEL;

function option(structure: Structure, label: string, total: number, legs: ApiFare[], url: string): ApiOption {
  return { structure, label, total: Math.round(total), legs, googleFlightsUrl: url };
}

/** Sort options cheapest first, attach each one's $ difference from the headline. */
export function withDeltas(options: ApiOption[]): (ApiOption & { deltaFromHeadline: number })[] {
  const sorted = [...options].sort((x, y) => x.total - y.total);
  const head = sorted[0]?.total ?? 0;
  return sorted.map((o) => ({ ...o, deltaFromHeadline: o.total - head }));
}

/** Single destination: cheapest round trip vs cheapest "2 tickets" pair over the window, headline first. */
export function buildCityOptions(ctx: TripCtx, city: string): ApiOption[] {
  const idx = index(ctx);
  let rt: Fare | undefined;
  for (const m of ctx.months) {
    const f = idx.rt.get(`${city}|${m}`);
    if (f && fareBeats(f, rt, ctx.now)) rt = f; // C22
  }
  const outs = idx.outOW.get(city) ?? [];
  const ins = idx.inOW.get(city) ?? [];
  const pick = COMPLETE_TRIPS.oneWayPairs && outs.length && ins.length ? bestFreshPair(outs, ins, STAY_DAYS.min, STAY_DAYS.max, ctx.now) : null;
  const opts: ApiOption[] = [];
  if (rt) opts.push(option("round-trip", "round trip", rt.priceUsd, [ctx.toApi(rt)], gfRoundTrip(homeAirport(rt), rt.destAirport ?? city, rt.departDate, rt.returnDate!)));
  if (pick) {
    const [o, i] = pick;
    opts.push(option("two-one-ways", "2 tickets", o.priceUsd + i.priceUsd, [ctx.toApi(o), ctx.toApi(i)],
      gfMultiCity([{ from: homeAirport(o), to: o.destAirport ?? city, date: o.departDate }, { from: i.originAirport ?? city, to: homeAirport(i), date: i.departDate }])));
  }
  return withDeltas(opts);
}
