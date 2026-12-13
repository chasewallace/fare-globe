// Trip structures (docs/api-contract.md "Trip structures"). For an open-jaw pair (fly into A, home from B):
//   open-jaw-estimate   ½ RT(home-A) + ½ RT(home-B)                         estimate (half-RT sums)
//   two-one-ways        one-way home->A + one-way B->home, date-compatible     estimate (two separate searches)
//   rt-a-ground-back    RT home-A + ground B->A at the end                    estimate (ground cost)
//   rt-b-ground-start   RT home-B + ground A->B at the start                  estimate (ground cost)
// headline = cheapest option with a total; every option carries its $ difference from the headline.
// A structure with no fare is still listed: missingLeg=true, total=null, with a Google Flights link.
// Single destinations (country city rows) compare "round-trip" vs "two-one-ways".
import { FLEX_MAX_STAY_DAYS, HOME_CITIES, STAY_DAYS } from "./config";
import type { Geo } from "./geo";
import { bestPair, indexLegs, type LegIndex } from "./join";
import type { CityPair, Fare } from "./types";
import type { Combo as ApiCombo, Fare as ApiFare, Option as ApiOption, Structure } from "../ui/src/types";

export type { ApiCombo, ApiFare, ApiOption };

/** Rough ground cost (bus) per km, with a floor. Only used to compare structures; always flagged estimate. */
export const GROUND_USD_PER_KM = 0.07;
export const GROUND_MIN_USD = 15;
export const GROUND_KMH = 60;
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

export const groundCost = (km: number) => Math.max(GROUND_MIN_USD, Math.round(km * GROUND_USD_PER_KM));
export const groundHint = (km: number) => `by ground ~${Math.max(1, Math.round(km / GROUND_KMH))} h`;

const DAY_MS = 86_400_000;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const GF = "https://www.google.com/travel/flights?q=";
export function gfRoundTrip(from: string, to: string, depart: string, ret: string): string {
  return GF + encodeURIComponent(`Flights from ${from} to ${to} on ${depart} through ${ret}`);
}
export function gfMultiCity(legs: { from: string; to: string; date: string }[]): string {
  return GF + encodeURIComponent(`Multi-city flights ${legs.map((l) => `${l.from} to ${l.to} on ${l.date}`).join(", ")}`);
}

const homeAirport = (f: Fare | undefined) => (f && HOME_CITIES.has(f.originCity) ? f.originAirport : f?.destAirport) ?? HOME_LABEL;

/** Default dates for a month with no fare: the 10th, home 10 days later. */
const defaultDates = (month: string) => ({ out: `${month}-10`, back: addDays(`${month}-10`, 10) });

function withEstimate(f: ApiFare, estimate: boolean): ApiFare {
  return estimate ? { ...f, estimate: true } : f;
}

function option(structure: Structure, label: string, total: number | null, legs: ApiFare[], estimate: boolean, url: string): ApiOption {
  return { structure, label, total: total === null ? null : Math.round(total), legs, estimate, missingLeg: total === null, googleFlightsUrl: url };
}

/** The options for pair (A, B) in one outbound month. */
export function comboOptions(ctx: TripCtx, p: CityPair, month: string): ApiOption[] {
  const idx = index(ctx);
  const { a, b } = p;
  const dd = defaultDates(month);
  const ground = groundCost(p.km);
  const out: ApiOption[] = [];

  // Two real one-ways, date-compatible (3-21 day stay with daily data, else flexible).
  const outs = (idx.outOW.get(a) ?? []).filter((f) => f.departDate.startsWith(month));
  const ins = idx.inOW.get(b) ?? [];
  let pick: [Fare, Fare] | null = null;
  if (outs.length && ins.length) {
    if (idx.dailyOut.has(a) && idx.dailyIn.has(b)) pick = bestPair(outs, ins, STAY_DAYS.min, STAY_DAYS.max);
    pick ??= bestPair(outs, ins, 1, FLEX_MAX_STAY_DAYS);
  }
  if (pick) {
    const [o, i] = pick;
    out.push(
      option("two-one-ways", "est., two one-ways", o.priceUsd + i.priceUsd, [withEstimate(ctx.toApi(o), true), withEstimate(ctx.toApi(i), true)], true,
        gfMultiCity([{ from: homeAirport(o), to: o.destAirport ?? a, date: o.departDate }, { from: i.originAirport ?? b, to: homeAirport(i), date: i.departDate }])),
    );
  } else {
    out.push(option("two-one-ways", "two one-ways · no recent fare for this leg", null, [], true,
      gfMultiCity([{ from: HOME_LABEL, to: a, date: dd.out }, { from: b, to: HOME_LABEL, date: dd.back }])));
  }

  // Open-jaw estimate from round trips.
  const rtA = idx.rt.get(`${a}|${month}`);
  const rtB = idx.rt.get(`${b}|${month}`);
  if (rtA && rtB) {
    out.push(
      option("open-jaw-estimate", "open-jaw estimate (½ RT + ½ RT)", 0.5 * rtA.priceUsd + 0.5 * rtB.priceUsd,
        [withEstimate(ctx.toApi(rtA), true), withEstimate(ctx.toApi(rtB), true)], true,
        gfMultiCity([{ from: homeAirport(rtA), to: rtA.destAirport ?? a, date: rtA.departDate }, { from: rtB.destAirport ?? b, to: homeAirport(rtB), date: rtA.returnDate ?? dd.back }])),
    );
  } else {
    out.push(option("open-jaw-estimate", "open-jaw estimate · no recent fare for this leg", null, [], true,
      gfMultiCity([{ from: HOME_LABEL, to: a, date: rtA?.departDate ?? dd.out }, { from: b, to: HOME_LABEL, date: rtA?.returnDate ?? dd.back }])));
  }

  // (c) RT to A, ground B -> A at the end.
  if (rtA) {
    out.push(option("rt-a-ground-back", `round trip to ${a} + bus back (~$${ground} est.)`, rtA.priceUsd + ground, [withEstimate(ctx.toApi(rtA), true)], true,
      gfRoundTrip(homeAirport(rtA), rtA.destAirport ?? a, rtA.departDate, rtA.returnDate!)));
  } else {
    out.push(option("rt-a-ground-back", `round trip to ${a} + bus back · no recent fare for this leg`, null, [], true, gfRoundTrip(HOME_LABEL, a, dd.out, dd.back)));
  }

  // (d) RT to B, ground A -> B at the start.
  if (rtB) {
    out.push(option("rt-b-ground-start", `round trip to ${b} + bus out (~$${ground} est.)`, rtB.priceUsd + ground, [withEstimate(ctx.toApi(rtB), true)], true,
      gfRoundTrip(homeAirport(rtB), rtB.destAirport ?? b, rtB.departDate, rtB.returnDate!)));
  } else {
    out.push(option("rt-b-ground-start", `round trip to ${b} + bus out · no recent fare for this leg`, null, [], true, gfRoundTrip(HOME_LABEL, b, dd.out, dd.back)));
  }
  return withDeltas(out);
}

/** Sort priced options cheapest first (missing last), attach each one's $ difference from the headline. */
export function withDeltas(options: ApiOption[]): (ApiOption & { deltaFromHeadline: number | null })[] {
  const sorted = [...options].sort((x, y) => (x.total ?? Infinity) - (y.total ?? Infinity));
  const head = sorted[0]?.total ?? null;
  return sorted.map((o) => ({ ...o, deltaFromHeadline: o.total === null || head === null ? null : o.total - head }));
}

export const headlineOf = (options: ApiOption[]): ApiOption | null => options.find((o) => o.total !== null) ?? null;

/** The pair's combo in its cheapest month (earliest month when nothing is priced). */
export function buildCombo(ctx: TripCtx, p: CityPair): ApiCombo | null {
  const ca = ctx.geo.city(p.a);
  const cb = ctx.geo.city(p.b);
  if (!ca || !cb) return null;
  let best: ApiOption[] | null = null;
  for (const m of ctx.months) {
    const opts = comboOptions(ctx, p, m);
    const h = headlineOf(opts);
    const bh = best ? headlineOf(best) : null;
    if (!best || (h && (!bh || h.total! < bh.total!))) best = opts;
  }
  const options = best ?? [];
  return {
    cityA: p.a, cityAName: ca.name, countryA: ca.country,
    cityB: p.b, cityBName: cb.name, countryB: cb.country,
    groundKm: Math.round(p.km), groundHint: groundHint(p.km), groundMode: "bus",
    options, headline: headlineOf(options),
  };
}

/** Single destination: round trip vs two one-ways (cheapest month for each), headline first. */
export function buildCityOptions(ctx: TripCtx, city: string): ApiOption[] {
  const idx = index(ctx);
  let rt: Fare | undefined;
  for (const m of ctx.months) {
    const f = idx.rt.get(`${city}|${m}`);
    if (f && (!rt || f.priceUsd < rt.priceUsd)) rt = f;
  }
  const outs = idx.outOW.get(city) ?? [];
  const ins = idx.inOW.get(city) ?? [];
  let pick: [Fare, Fare] | null = null;
  if (outs.length && ins.length) {
    if (idx.dailyOut.has(city) && idx.dailyIn.has(city)) pick = bestPair(outs, ins, STAY_DAYS.min, STAY_DAYS.max);
    pick ??= bestPair(outs, ins, 1, FLEX_MAX_STAY_DAYS);
  }
  if (!rt && !pick) return [];
  const dd = defaultDates(ctx.months[1] ?? ctx.months[0]);
  const opts: ApiOption[] = [];
  opts.push(
    rt
      ? option("round-trip", "round trip", rt.priceUsd, [ctx.toApi(rt)], false, gfRoundTrip(homeAirport(rt), rt.destAirport ?? city, rt.departDate, rt.returnDate!))
      : option("round-trip", "round trip · no recent fare", null, [], false, gfRoundTrip(HOME_LABEL, city, dd.out, dd.back)),
  );
  if (pick) {
    const [o, i] = pick;
    opts.push(option("two-one-ways", "est., two one-ways", o.priceUsd + i.priceUsd, [withEstimate(ctx.toApi(o), true), withEstimate(ctx.toApi(i), true)], true,
      gfMultiCity([{ from: homeAirport(o), to: o.destAirport ?? city, date: o.departDate }, { from: i.originAirport ?? city, to: homeAirport(i), date: i.departDate }])));
  } else {
    opts.push(option("two-one-ways", "two one-ways · no recent fare for this leg", null, [], true,
      gfMultiCity([{ from: HOME_LABEL, to: city, date: rt?.departDate ?? dd.out }, { from: city, to: HOME_LABEL, date: rt?.returnDate ?? dd.back }])));
  }
  return withDeltas(opts);
}
