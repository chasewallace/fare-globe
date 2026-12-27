// Static snapshot builder: fares in the DB -> the JSON documents of docs/api-contract.md, written by
// scripts/export-snapshot.ts to public/api/. Pure (no I/O), so the whole export is testable on fixtures.
//
// Every price is a complete trip from DC back to DC (src/complete.ts); a bare one-way is never a price.
// No estimates (Chase, Dec 13): only real observed fares. Two-city ground combos (combos/CC.json), stitched
// two-ticket rungs and half-round-trip open jaws are no longer exported: each needs a leg with no real price.
//   globe.json               { generatedAt, asOf, countries: { [cc]: { cheapestTrip: Fare|null, noWayHome? } }, coverage }
//                            every country; coverage counts against countries with a commercial airport
//   globe/YYYY-MM.json        same, for trips departing that month (the UI merges months for a range)
//   cheapest.json             { generatedAt, asOf, fares }  cheapest complete trip per country, sorted
//   country/CC.json           { generatedAt, asOf, country, cheapestTrip, noWayHome?, fares (one complete trip per city), facts }
//   dates/YYYY-MM.json        { generatedAt, month, countries: { CC: DateRow[] }, names }  cheapest complete trip per departure week (src/dates.ts)
//   states.json               { generatedAt, asOf, coverage, states: { ST: { name, cheapestRoundTrip, fares } } }
//                            domestic DC round trips by US state (src/states.ts; UI flag usStates, off by default)
//   multi.json                { generatedAt, asOf, stats, trips }  multi-country trips from real fares only (src/multi.ts):
//                            DC -> A -> B (-> C) -> DC on one-ways, or a DC round trip with a side trip
//   grid/CC.json              { generatedAt, country, cells: [depart, return, price, seenDay, dest, origin, pieces?][], names }
//                            cheapest complete trip (round trip or 2 tickets) per (depart, return) pair (src/date-grid.ts; UI flag dateGrid, off)
import { DOMESTIC_COUNTRIES, MONTHS_AHEAD } from "./config";
import { ageDays, ageTier, isShowable } from "./freshness";
import type { Geo } from "./geo";
import { dealPct, historyKey } from "./history";
import { indexLegs } from "./join";
import { changesOf, fitOf, km } from "./itinerary";
import { monthsFrom } from "./planner";
import { buildCityOptions, type ApiFare, type TripCtx } from "./trips";
import { rejectReason } from "./rejects";
import { buildStatesDoc } from "./states";
import { buildTripDateFiles, weekStart } from "./dates";
import { buildGridFiles } from "./date-grid";
import { candOrder, cheaperCand, cheapestCand, countryCands, tripFare, weakCountries, type Cand, type TripKind } from "./complete";
import { commercialCountries, countryOf, countryStatus, coverageOf, outboundByCountry, type CountryStatus, type Coverage } from "./coverage";
import { buildMultiTrips, multiDoc, type MultiStats } from "./multi";
import type { Fare } from "./types";

export const CHEAPEST_LIMIT = 250;

export interface SnapshotInput {
  fares: Fare[];
  geo: Geo;
  now: number;
  /** route history key -> daily min prices (for the deal flag) */
  history?: Map<string, { day: string; price: number }[]>;
}

export interface SnapshotStats {
  fares: number;
  rejected: Record<string, number>;
  countriesWithFare: number;
  countriesWithRoundTrip: number;
  countriesWithOneWay: number;
  countryFiles: number;
  /** weak best fares (RT and OW counted separately) */
  weak: number;
  /** countries with a complete trip from DC back to DC (what the globe and the list show) */
  countriesWithCompleteTrip: number;
  /** where each country's cheapest complete trip comes from */
  completeTripsByKind: Record<TripKind, number>;
  /** countries with a one-way out and no way home (grey) */
  noWayHome: number;
  /** countries whose complete-trip total is weak (single observation and >= 40% above neighbours) */
  weakTrips: number;
  /** US states (of 50) with a real round-trip fare from home (states.json) */
  statesWithRoundTrip: number;
  /** multi-country trips (multi.json) */
  multi: MultiStats;
}

export interface Snapshot {
  files: Map<string, unknown>; // path relative to public/api/ -> JSON document
  stats: SnapshotStats;
  /** best RT / OW fare per country with the weak flag */
  status: Map<string, CountryStatus>;
  coverage: Coverage;
  /** cities whose one-ways the planner keeps pulling: the best "2 tickets" trips and one-ways with no way home */
  plannerTargets: PlannerTarget[];
}

export { countryOf };

export interface PlannerTarget {
  city: string;
  /** the complete-trip total through this city; null = a one-way out with no way home yet */
  total: number | null;
  label: string;
}

/** C22 and C23 for one fare, from its link: 0 a trip you'd take, 1 times unknown, 2 long, 2+ stops or a road change. */
export function fitOfFare(f: Fare, geo: Geo): 0 | 1 | 2 {
  const a = geo.point(f.originAirport ?? f.originCity) ?? geo.city(f.originCity);
  const b = geo.point(f.destAirport ?? f.destCity) ?? geo.city(f.destCity);
  return a && b ? fitOf(f.link, km(a, b) * 0.621371, geo) : 1;
}

/** Internal Fare -> contract Fare. */
export function apiFare(f: Fare, geo: Geo, now: number, ctx?: { history?: SnapshotInput["history"]; weak?: Set<Fare> }): ApiFare {
  const dest = geo.city(f.destCity);
  const out: ApiFare = {
    price: Math.round(f.priceUsd),
    depart: f.departDate,
    return: f.returnDate,
    oneWay: f.returnDate === null,
    originAirport: f.originAirport ?? f.originCity,
    destAirport: f.destAirport ?? f.destCity,
    destCity: f.destCity,
    destCityName: dest?.name ?? f.destCity,
    countryCode: countryOf(geo, f) ?? "",
    airline: f.airline,
    stops: f.stops,
    market: f.market,
    seenAt: f.foundAt, // the phone works the age out from this (ui/src/static-api.ts withAges)
    seenDaysAgo: ageDays(f.foundAt, now), // true on the day of the build only; the phone recomputes it
    stale: ageTier(f.foundAt, now) > 0, // dashes: 3 to 6 days (C18)
  };
  if (f.link && f.link.startsWith("/")) out.link = f.link;
  out.fit = f.fit ?? fitOfFare(f, geo);
  const changes = changesOf(f.link, geo);
  if (changes) out.changes = changes;
  if (ctx?.weak?.has(f)) out.weak = true; // coverage.ts: single observation and >= 40% above nearby countries
  const hist = ctx?.history?.get(historyKey(f));
  if (hist) {
    const pct = dealPct(f.priceUsd, hist);
    if (pct) out.pctBelowUsual = pct;
  }
  return out;
}

export function buildSnapshot(input: SnapshotInput): Snapshot {
  const { geo, now } = input;
  const generatedAt = new Date(now).toISOString();
  const today = generatedAt.slice(0, 10);
  const rejected: Record<string, number> = {};
  const fares: Fare[] = [];
  for (const f of input.fares) {
    // Over 7 days, or undated: not a price any more (C16). The phone checks again, because a build ages too.
    if (!isShowable(f.foundAt, now)) {
      rejected["too-old"] = (rejected["too-old"] ?? 0) + 1;
      continue;
    }
    const why = rejectReason(f, geo, now);
    if (why) rejected[why] = (rejected[why] ?? 0) + 1;
    else {
      f.fit = fitOfFare(f, geo); // on the fare itself, so every later order (and the planner's legs) can read it
      fares.push(f);
    }
  }
  const asOf = fares.reduce((m, f) => (f.pulledAt > m ? f.pulledAt : m), "") || generatedAt;
  const head = { generatedAt, asOf };
  const files = new Map<string, unknown>();
  const outByCountry = outboundByCountry(fares, geo, today);
  const status = countryStatus(outByCountry, geo, input.history, now);
  const weak = new Set<Fare>();
  for (const s of status.values()) for (const b of [s.rt, s.ow]) if (b?.weak) weak.add(b.fare);
  const toApi = (f: Fare) => apiFare(f, geo, now, { history: input.history, weak });

  const months = monthsFrom(now, MONTHS_AHEAD);
  const allCountries = Object.keys(countryNames(geo)).filter((cc) => !DOMESTIC_COUNTRIES.has(cc)).sort();
  const names = countryNames(geo);

  // Complete trips (src/complete.ts): every price shown is a whole trip from DC back to DC, built only from
  // real observed fares: per country the cheapest real round trip or "2 tickets" (one-way out + one-way home
  // from the same city, 3-21 days later).
  const ctx: TripCtx = { geo, now, months, toApi, fares };
  const idx = (ctx.idx ??= indexLegs(fares, now));
  const cctx = { geo, idx, now };
  const tripCountries = [...outByCountry.keys()].filter((cc) => !DOMESTIC_COUNTRIES.has(cc)).sort();
  const candsFor = (cc: string, departOk?: (d: string) => boolean) => countryCands(cctx, cc, outByCountry.get(cc) ?? [], departOk);
  const bestTrip = new Map<string, Cand>();
  const tripDays = new Map<string, Set<string>>();
  for (const cc of tripCountries) {
    const cands = candsFor(cc);
    const best = cheapestCand(cands, now);
    if (best) bestTrip.set(cc, best);
    tripDays.set(cc, new Set(cands.flatMap((c) => c.days)));
  }
  const weakTrips = weakCountries(bestTrip, tripDays);
  const isWeak = (c: Cand) => weakTrips.has(c.cc) && bestTrip.get(c.cc)?.key === c.key;
  const toTrip = (c: Cand) => tripFare(ctx, c, { weak: isWeak(c) });
  const tripOrNull = (c: Cand | null | undefined) => (c ? toTrip(c) : null);
  // a one-way out seen, but no way home: grey, and the card says so
  const noWayHome = new Set(tripCountries.filter((cc) => !bestTrip.has(cc) && (outByCountry.get(cc) ?? []).some((f) => f.returnDate === null)));
  const entry = (cc: string, c: Cand | null | undefined) => (c ? { cheapestTrip: toTrip(c) } : noWayHome.has(cc) ? { cheapestTrip: null, noWayHome: true } : { cheapestTrip: null });

  const coverage: Coverage = coverageOf(status, allCountries);
  const com = commercialCountries();
  coverage.withCompleteTrip = allCountries.filter((cc) => com.has(cc) && bestTrip.has(cc)).length;
  coverage.weakTrips = allCountries.filter((cc) => com.has(cc) && weakTrips.has(cc)).length;
  files.set("globe.json", { ...head, countries: Object.fromEntries(allCountries.map((cc) => [cc, entry(cc, bestTrip.get(cc))])), coverage });
  for (const m of months) {
    const inMonth = (d: string) => d.startsWith(m);
    const best = new Map<string, Cand>();
    for (const cc of tripCountries) {
      const c = cheapestCand(candsFor(cc, inMonth), now);
      if (c) best.set(cc, c);
    }
    files.set(`globe/${m}.json`, { ...head, countries: Object.fromEntries(allCountries.map((cc) => [cc, { cheapestTrip: tripOrNull(best.get(cc)) }])) });
  }
  const rankedTrips = [...bestTrip.values()].sort((a, b) => candOrder(a, b, now) || a.cc.localeCompare(b.cc)).slice(0, CHEAPEST_LIMIT).map(toTrip);
  files.set("cheapest.json", { ...head, fares: rankedTrips });

  // Date files: the cheapest complete trip per departure week, per country, one file per departure month.
  const weekBest = (cc: string, month: string, week: string) => cheapestCand(candsFor(cc, (d) => d.startsWith(month) && weekStart(d) === week), now);
  for (const [m, doc] of buildTripDateFiles(tripCountries, outByCountry, geo, months, generatedAt, weekBest, toTrip)) files.set(`dates/${m}.json`, doc);
  // Date grid files: the cheapest complete trip per (depart, return) pair, per country (src/date-grid.ts).
  for (const [cc, doc] of buildGridFiles(outByCountry, geo, generatedAt, idx)) files.set(`grid/${cc}.json`, doc);

  // US states: domestic DC round trips only (src/states.ts).
  const statesDoc = buildStatesDoc(fares, geo, today, toApi, head);
  files.set("states.json", statesDoc);

  // Country files: one row per destination city (its cheapest complete trip: round trip or 2 tickets),
  // each with the round trip vs 2 tickets comparison when both are priced.
  const byKind: Record<TripKind, number> = { "round-trip": 0, "two-one-ways": 0 };
  for (const [cc, c] of bestTrip) if (allCountries.includes(cc)) byKind[c.kind]++;
  for (const cc of outByCountry.keys()) {
    const byCity = new Map<string, Cand>();
    for (const c of candsFor(cc)) {
      const city = c.fares[0].destCity;
      if (cheaperCand(c, byCity.get(city), now)) byCity.set(city, c);
    }
    const rows = [...byCity.values()]
      .sort((a, b) => candOrder(a, b, now)) // C22: fit, then fresh first
      .map((c) => {
        const row: ApiFare = toTrip(c);
        const options = buildCityOptions(ctx, c.fares[0].destCity);
        if (options.length > 1) row.options = options;
        return row;
      });
    files.set(`country/${cc}.json`, {
      ...head,
      country: { cc, name: names[cc] ?? cc },
      cheapestTrip: tripOrNull(bestTrip.get(cc)),
      ...(noWayHome.has(cc) ? { noWayHome: true } : {}),
      fares: rows,
      facts: null,
    });
  }

  // Multi-country trips (src/multi.ts): every leg a real fare, hops between stops from src/hops.ts.
  const multi = buildMultiTrips(fares, geo, now);
  files.set("multi.json", { ...head, stats: { twoCountries: multi.stats.twoCountries, threePlus: multi.stats.threePlus }, trips: multi.trips.map((t) => multiDoc(t, toApi)) });

  // The planner keeps pulling the cities that make the best "2 tickets" trips, and the cities where a one-way
  // out has no way home yet (their return calendars may complete a trip).
  const plannerTargets: PlannerTarget[] = [
    ...[...bestTrip.values()].filter((c) => c.kind === "two-one-ways").map((c) => ({ city: c.fares[0].destCity, total: c.total, label: "2 tickets" })),
    ...[...noWayHome].flatMap((cc) => [...new Set((outByCountry.get(cc) ?? []).filter((f) => f.returnDate === null).map((f) => f.destCity))]).map((city) => ({ city, total: null, label: "no way home yet" })),
  ];

  const withFare = allCountries.filter((cc) => status.get(cc)?.rt || status.get(cc)?.ow);
  return {
    files,
    status,
    coverage,
    plannerTargets,
    stats: {
      fares: fares.length,
      rejected,
      countriesWithFare: withFare.length,
      countriesWithRoundTrip: allCountries.filter((cc) => status.get(cc)?.rt).length,
      countriesWithOneWay: allCountries.filter((cc) => status.get(cc)?.ow).length,
      countriesWithCompleteTrip: allCountries.filter((cc) => bestTrip.has(cc)).length,
      completeTripsByKind: byKind,
      noWayHome: allCountries.filter((cc) => noWayHome.has(cc)).length,
      weakTrips: allCountries.filter((cc) => weakTrips.has(cc)).length,
      countryFiles: outByCountry.size,
      weak: weak.size,
      statesWithRoundTrip: statesDoc.coverage.withRoundTrip,
      multi: multi.stats,
    },
  };
}

let namesCache: Record<string, string> | null = null;
export function countryNames(geo: Geo): Record<string, string> {
  return (namesCache ??= geo.countryNames());
}

export type { ApiFare };
