// Static snapshot builder: fares in the DB -> the JSON documents of docs/api-contract.md, written by
// scripts/export-snapshot.ts to public/api/. Pure (no I/O), so the whole export is testable on fixtures.
//
//   globe.json               { generatedAt, asOf, countries: { [cc]: { cheapest, cheapestRoundTrip, cheapestOneWay } } }
//                            every country; each Fare|null; cheapest = the round trip if any, else the one-way
//                            globe.json also has `coverage` (counts against countries with a commercial airport)
//   globe/YYYY-MM.json        same, for fares departing that month (the UI merges months for a range)
//   cheapest.json             { generatedAt, asOf, fares, roundTrip, oneWay }  cheapest per country, sorted
//   country/CC.json           { generatedAt, asOf, country, cheapest*, fares (one row per city per trip type), facts, stitched? }
//   combos/CC.json            { generatedAt, asOf, allFlight, combos: Combo[] }  pairs with A or B in CC, each
//                            option saving >= GROUND.minSavingsUsd vs allFlight (the ground-leg rule below)
//   dates/YYYY-MM.json        { generatedAt, month, countries: { CC: DateRow[] }, names }  (src/dates.ts)
import { DOMESTIC_COUNTRIES, GROUND, HOME_CITIES, MONTHS_AHEAD, STALE_DAYS } from "./config";
import { distanceKm, type City, type Geo } from "./geo";
import { dealPct, historyKey } from "./history";
import { ageDays } from "./join";
import { fixedLinkBetween } from "./landmass";
import { monthsFrom } from "./planner";
import { buildCityOptions, withDeltas, type ApiCombo, type ApiFare, type ApiOption, type TripCtx } from "./trips";
import { landPathKm } from "./water";
import { buildStitched, type ApiStitched } from "./stitched";
import { rejectReason } from "./rejects";
import { buildDateFiles } from "./dates";
import { betterFare, countryOf, countryStatus, coverageOf, outboundByCountry, tripOf, type CountryStatus, type Coverage } from "./coverage";
import type { Fare } from "./types";
import type { SurfaceIndex } from "./surface/graph";
import { buildSurfaceCombos } from "./surface/combos";

export const COMBOS_PER_COUNTRY = 40;
export const CHEAPEST_LIMIT = 250;

export interface SnapshotInput {
  fares: Fare[];
  geo: Geo;
  now: number;
  /** route history key -> daily min prices (for the deal flag) */
  history?: Map<string, { day: string; price: number }[]>;
  /**
   * Real surface routes (src/surface/graph.ts), passed only while FLAGS.surfaceRoutes is on. Without it no
   * ground combos are built: there is no real ground-leg price to show, and the old per-km guess is gone.
   */
  surface?: SurfaceIndex;
}

export interface SnapshotStats {
  fares: number;
  rejected: Record<string, number>;
  countriesWithFare: number;
  countriesWithRoundTrip: number;
  countriesWithOneWay: number;
  countryFiles: number;
  comboFiles: number;
  combos: number;
  pricedCombos: number;
  /** unique ground pairs with a real surface route and a trip fully priced from real fares, before the savings rule */
  groundPairsWithRoute: number;
  /** unique ground pairs shown in some combo file (they save >= GROUND.minSavingsUsd somewhere) */
  groundPairsShown: number;
  stitched: number;
  /** weak best fares (RT and OW counted separately) */
  weak: number;
}

export interface Snapshot {
  files: Map<string, unknown>; // path relative to public/api/ -> JSON document
  stats: SnapshotStats;
  /** best RT / OW fare per country with the weak flag */
  status: Map<string, CountryStatus>;
  coverage: Coverage;
  /** every fully priced ground pair on a real route (before the savings rule): the planner keeps pulling their legs */
  plannerCombos: ApiCombo[];
}

export { countryOf };

/** Internal Fare -> contract Fare. */
export function apiFare(f: Fare, geo: Geo, now: number, ctx?: { history?: SnapshotInput["history"]; weak?: Set<Fare> }): ApiFare {
  const age = ageDays(f.foundAt, now);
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
    seenDaysAgo: age,
    stale: age > STALE_DAYS, // informational only; nothing is hidden or greyed because of it
    estimate: false,
  };
  if (f.link && f.link.startsWith("/")) out.link = f.link;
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
    const why = rejectReason(f, geo, now);
    if (why) rejected[why] = (rejected[why] ?? 0) + 1;
    else fares.push(f);
  }
  const asOf = fares.reduce((m, f) => (f.pulledAt > m ? f.pulledAt : m), "") || generatedAt;
  const head = { generatedAt, asOf };
  const files = new Map<string, unknown>();
  const outByCountry = outboundByCountry(fares, geo, today);
  const status = countryStatus(outByCountry, geo, input.history);
  const weak = new Set<Fare>();
  for (const s of status.values()) for (const b of [s.rt, s.ow]) if (b?.weak) weak.add(b.fare);
  const toApi = (f: Fare) => apiFare(f, geo, now, { history: input.history, weak });

  // Outbound international fares from home, by country, split by trip type. `cheapest` (back-compat) is the
  // round trip when there is one, else the one-way.
  const months = monthsFrom(now, MONTHS_AHEAD);
  type Best = { rt: Map<string, Fare>; ow: Map<string, Fare> };
  const newBest = (): Best => ({ rt: new Map(), ow: new Map() });
  const bestAll = newBest();
  const bestByMonth = new Map<string, Best>(months.map((m) => [m, newBest()]));
  for (const [cc, list] of outByCountry) {
    for (const f of list) {
      const t = tripOf(f);
      if (betterFare(f, bestAll[t].get(cc))) bestAll[t].set(cc, f);
      const m = bestByMonth.get(f.departDate.slice(0, 7));
      if (m && betterFare(f, m[t].get(cc))) m[t].set(cc, f);
    }
  }
  const headline = (b: Best, cc: string) => b.rt.get(cc) ?? b.ow.get(cc);

  const allCountries = Object.keys(countryNames(geo)).filter((cc) => !DOMESTIC_COUNTRIES.has(cc)).sort();
  const orNull = (f: Fare | undefined) => (f ? toApi(f) : null);
  const globeDoc = (b: Best) => ({
    ...head,
    countries: Object.fromEntries(
      allCountries.map((cc) => [cc, { cheapest: orNull(headline(b, cc)), cheapestRoundTrip: orNull(b.rt.get(cc)), cheapestOneWay: orNull(b.ow.get(cc)) }]),
    ),
  });
  const coverage = coverageOf(status, allCountries);
  files.set("globe.json", { ...globeDoc(bestAll), coverage });
  for (const [m, best] of bestByMonth) files.set(`globe/${m}.json`, globeDoc(best));
  const ranked = (list: Fare[]) => list.sort((a, b) => a.priceUsd - b.priceUsd).slice(0, CHEAPEST_LIMIT).map(toApi);
  const withFare = allCountries.filter((cc) => headline(bestAll, cc));
  files.set("cheapest.json", {
    ...head,
    fares: ranked(withFare.map((cc) => headline(bestAll, cc)!)),
    roundTrip: ranked([...bestAll.rt.values()]),
    oneWay: ranked([...bestAll.ow.values()]),
  });

  // Date files: cheapest fare per departure week per trip type, per country, one file per departure month.
  for (const [m, doc] of buildDateFiles(outByCountry, geo, months, generatedAt)) files.set(`dates/${m}.json`, doc);

  // Trip context shared by combos, city rows and stitched rungs.
  const ctx: TripCtx = { geo, now, months, toApi, fares };
  const trips: Map<string, ApiCombo[]> = input.surface ? buildSurfaceCombos(ctx, input.surface) : new Map();
  const stitchedByCountry = buildStitched(ctx);

  // Country files: one row per destination city (cheapest), with RT vs two one-ways options.
  const names = countryNames(geo);
  let stitchedCount = 0;
  const countryCodes = new Set([...outByCountry.keys(), ...stitchedByCountry.keys()]);
  for (const cc of countryCodes) {
    // one row per destination city per trip type (the UI shows the trip type it is set to)
    const byCity = new Map<string, Fare>();
    for (const f of outByCountry.get(cc) ?? []) {
      const k = `${f.destCity}|${tripOf(f)}`;
      if (betterFare(f, byCity.get(k))) byCity.set(k, f);
    }
    const rows = [...byCity.values()]
      .sort((a, b) => a.priceUsd - b.priceUsd)
      .map((f) => {
        const row: ApiFare = toApi(f);
        const options = buildCityOptions(ctx, f.destCity);
        if (options.length) row.options = options;
        return row;
      });
    const stitched: ApiStitched[] = stitchedByCountry.get(cc) ?? [];
    stitchedCount += stitched.length;
    files.set(`country/${cc}.json`, {
      ...head,
      country: { cc, name: names[cc] ?? cc },
      cheapest: orNull(headline(bestAll, cc)),
      cheapestRoundTrip: orNull(bestAll.rt.get(cc)),
      cheapestOneWay: orNull(bestAll.ow.get(cc)),
      fares: rows,
      facts: null,
      ...(stitched.length ? { stitched } : {}),
    });
  }

  // Combo files: a ground option is shown only when it saves >= GROUND.minSavingsUsd against the cheapest
  // all-flight version of the trip to that country (`allFlight`); otherwise the file shows allFlight alone.
  let combos = 0;
  let priced = 0;
  const shownPairs = new Set<string>();
  const withRoute = new Set<string>();
  for (const [cc, list] of trips) {
    for (const c of list) withRoute.add(`${c.cityA}|${c.cityB}`);
    const cities = [...new Set((outByCountry.get(cc) ?? []).map((f) => f.destCity))];
    const allFlight = allFlightFor(ctx, cities);
    const ranked = rankCombos(applyGroundRule(list, allFlight)).slice(0, COMBOS_PER_COUNTRY);
    for (const c of ranked) shownPairs.add(`${c.cityA}|${c.cityB}`);
    combos += ranked.length;
    priced += ranked.filter((c) => c.headline).length;
    files.set(`combos/${cc}.json`, { ...head, allFlight, combos: ranked });
  }

  return {
    files,
    status,
    coverage,
    plannerCombos: [...new Map([...trips.values()].flat().map((c) => [`${c.cityA}|${c.cityB}`, c])).values()],
    stats: {
      fares: fares.length,
      rejected,
      countriesWithFare: withFare.length,
      countriesWithRoundTrip: bestAll.rt.size,
      countriesWithOneWay: bestAll.ow.size,
      countryFiles: countryCodes.size,
      comboFiles: trips.size,
      combos,
      pricedCombos: priced,
      groundPairsWithRoute: withRoute.size,
      groundPairsShown: shownPairs.size,
      stitched: stitchedCount,
      weak: weak.size,
    },
  };
}

export function rankCombos(list: ApiCombo[]): ApiCombo[] {
  const total = (c: ApiCombo) => c.headline?.total ?? Infinity;
  return [...list].sort((x, y) => total(x) - total(y) || x.cityA.localeCompare(y.cityA) || x.cityB.localeCompare(y.cityB));
}

/**
 * Ground distance A -> B: the path over land (src/water.ts), or the straight line across an explicit fixed
 * link (Channel Tunnel). null when there is no land route within GROUND limits, i.e. it would cross water.
 * Kept for checks and tests; combos now come only from real surface routes (src/surface/combos.ts).
 */
export function groundKmBetween(a: City, b: City): number | null {
  if (fixedLinkBetween(a, b)) {
    const km = distanceKm(a, b);
    return km <= GROUND.maxKm ? km : null;
  }
  return landPathKm(a, b);
}

/** The cheapest all-flight return trip to a country: round trip or two one-ways, any of its cities. */
export function allFlightFor(ctx: TripCtx, cities: Iterable<string>): ApiOption | null {
  let best: ApiOption | null = null;
  for (const city of cities) {
    for (const o of buildCityOptions(ctx, city)) {
      if (o.total !== null && (!best || o.total < best.total!)) best = o;
    }
  }
  return best && stripDelta(best);
}

/** Ground structures whose total already includes the ground fare. */
const GROUND_IN_TOTAL = new Set(["rt-a-ground-back", "rt-b-ground-start"]);

/**
 * The ground-leg rule: keep an option only when it saves at least minSavings against the all-flight
 * version (net of the real ground fare), and set `savings` on it. A combo with no such option is dropped.
 * No all-flight price, or no real ground fare (groundPriceUsd null/absent), means the saving cannot be
 * shown, so nothing is kept: no estimates anywhere (Chase, Dec 13).
 */
export function applyGroundRule(list: ApiCombo[], allFlight: ApiOption | null, minSavings: number = GROUND.minSavingsUsd): ApiCombo[] {
  if (!allFlight || allFlight.total === null) return [];
  const flight = allFlight.total;
  const out: ApiCombo[] = [];
  for (const c of list) {
    const ground = c.groundPriceUsd;
    if (ground === null || ground === undefined) continue;
    const kept: ApiOption[] = [];
    for (const o of c.options) {
      if (o.total === null) continue;
      const cost = o.total + (GROUND_IN_TOTAL.has(o.structure) ? 0 : ground);
      const savings = Math.round(flight - cost);
      if (savings >= minSavings) kept.push({ ...stripDelta(o), savings });
    }
    if (!kept.length) continue;
    const options = withDeltas(kept);
    out.push({ ...c, options, headline: options[0] });
  }
  return out;
}

const stripDelta = (o: ApiOption): ApiOption => {
  const { deltaFromHeadline: _d, ...rest } = o as ApiOption & { deltaFromHeadline?: unknown };
  return rest;
};

let namesCache: Record<string, string> | null = null;
export function countryNames(geo: Geo): Record<string, string> {
  return (namesCache ??= geo.countryNames());
}

export type { ApiCombo, ApiFare, ApiOption };
