// Static snapshot builder: fares in the DB -> the JSON documents of docs/api-contract.md, written by
// scripts/export-snapshot.ts to public/api/. Pure (no I/O), so the whole export is testable on fixtures.
//
//   globe.json               { generatedAt, asOf, countries: { [cc]: { cheapest: Fare|null } } }  every country
//   globe/YYYY-MM.json        same, for fares departing that month (the UI merges months for a range)
//   cheapest.json             { generatedAt, asOf, fares: Fare[] }  cheapest per country, sorted
//   country/CC.json           { generatedAt, asOf, country, fares (one row per city), facts, stitched? }
//   combos/CC.json            { generatedAt, asOf, combos: Combo[] }  pairs with A or B in CC
import { DOMESTIC_COUNTRIES, HOME_CITIES, MONTHS_AHEAD, STALE_DAYS } from "./config";
import { distanceKm, type Geo } from "./geo";
import { dealPct, historyKey } from "./history";
import { ageDays } from "./join";
import { candidateCities, generatePairs } from "./pairs";
import { monthsFrom } from "./planner";
import { buildCombo, buildCityOptions, type ApiCombo, type ApiFare, type ApiOption, type TripCtx } from "./trips";
import { buildStitched, type ApiStitched } from "./stitched";
import { rejectReason } from "./rejects";
import { countryStatus, coverageOf, outboundByCountry, type CountryStatus, type Coverage } from "./coverage";
import type { CityPair, Fare } from "./types";

export const COMBOS_PER_COUNTRY = 40;
export const CHEAPEST_LIMIT = 250;
/** Pairs that must always appear in their countries' combo files, priced or not (docs/api-contract.md). */
export const ALWAYS_PAIRS: [string, string][] = [["BUE", "SCL"]];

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
  countryFiles: number;
  comboFiles: number;
  combos: number;
  pricedCombos: number;
  stitched: number;
}

export interface Snapshot {
  files: Map<string, unknown>; // path relative to public/api/ -> JSON document
  stats: SnapshotStats;
  /** best RT / OW fare per country with the weak flag */
  status: Map<string, CountryStatus>;
  coverage: Coverage;
}

export function countryOf(geo: Geo, f: Pick<Fare, "destAirport" | "destCity">): string | undefined {
  return geo.city(f.destAirport ?? f.destCity)?.country ?? geo.city(f.destCity)?.country;
}

/** Internal Fare -> contract Fare. */
export function apiFare(f: Fare, geo: Geo, now: number, ctx?: { history?: SnapshotInput["history"] }): ApiFare {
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
  const toApi = (f: Fare) => apiFare(f, geo, now, { history: input.history });

  // Outbound international fares from home, by country.
  const months = monthsFrom(now, MONTHS_AHEAD);
  const bestAll = new Map<string, Fare>();
  const bestByMonth = new Map<string, Map<string, Fare>>(months.map((m) => [m, new Map()]));
  const outByCountry = new Map<string, Fare[]>();
  const better = (a: Fare, b: Fare | undefined) =>
    !b || a.priceUsd < b.priceUsd || (a.priceUsd === b.priceUsd && a.foundAt > b.foundAt);
  for (const f of fares) {
    if (!HOME_CITIES.has(f.originCity) || f.departDate < today) continue;
    const cc = countryOf(geo, f);
    if (!cc || DOMESTIC_COUNTRIES.has(cc)) continue;
    (outByCountry.get(cc) ?? outByCountry.set(cc, []).get(cc)!).push(f);
    if (better(f, bestAll.get(cc))) bestAll.set(cc, f);
    const m = bestByMonth.get(f.departDate.slice(0, 7));
    if (m && better(f, m.get(cc))) m.set(cc, f);
  }

  const allCountries = Object.keys(countryNames(geo)).filter((cc) => !DOMESTIC_COUNTRIES.has(cc)).sort();
  const globeDoc = (best: Map<string, Fare>) => ({
    ...head,
    countries: Object.fromEntries(allCountries.map((cc) => [cc, { cheapest: best.has(cc) ? toApi(best.get(cc)!) : null }])),
  });
  files.set("globe.json", globeDoc(bestAll));
  for (const [m, best] of bestByMonth) files.set(`globe/${m}.json`, globeDoc(best));
  files.set("cheapest.json", {
    ...head,
    fares: [...bestAll.values()].sort((a, b) => a.priceUsd - b.priceUsd).slice(0, CHEAPEST_LIMIT).map(toApi),
  });

  // Trip context shared by combos, city rows and stitched rungs.
  const ctx: TripCtx = { geo, now, months, toApi, fares };
  const trips = buildCombos(ctx);
  const stitchedByCountry = buildStitched(ctx);

  // Country files: one row per destination city (cheapest), with RT vs two one-ways options.
  const names = countryNames(geo);
  let stitchedCount = 0;
  const countryCodes = new Set([...outByCountry.keys(), ...stitchedByCountry.keys()]);
  for (const cc of countryCodes) {
    const byCity = new Map<string, Fare>();
    for (const f of outByCountry.get(cc) ?? []) if (better(f, byCity.get(f.destCity))) byCity.set(f.destCity, f);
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
      fares: rows,
      facts: null,
      ...(stitched.length ? { stitched } : {}),
    });
  }

  // Combo files.
  let combos = 0;
  let priced = 0;
  for (const [cc, list] of trips) {
    const ranked = rankCombos(list).slice(0, COMBOS_PER_COUNTRY);
    for (const [a, b] of ALWAYS_PAIRS) {
      const forced = list.find((c) => c.cityA === a && c.cityB === b);
      if (forced && !ranked.includes(forced)) ranked.push(forced);
    }
    combos += ranked.length;
    priced += ranked.filter((c) => c.headline).length;
    files.set(`combos/${cc}.json`, { ...head, combos: ranked });
  }

  const status = countryStatus(outboundByCountry(fares, geo, today), geo, input.history);
  return {
    files,
    status,
    coverage: coverageOf(status, allCountries),
    stats: {
      fares: fares.length,
      rejected,
      countriesWithFare: bestAll.size,
      countryFiles: countryCodes.size,
      comboFiles: trips.size,
      combos,
      pricedCombos: priced,
      stitched: stitchedCount,
    },
  };
}

export function rankCombos(list: ApiCombo[]): ApiCombo[] {
  const total = (c: ApiCombo) => c.headline?.total ?? Infinity;
  return [...list].sort((x, y) => total(x) - total(y) || x.cityA.localeCompare(y.cityA) || x.cityB.localeCompare(y.cityB));
}

/** Combos for every candidate pair, grouped by the countries of A and B. */
export function buildCombos(ctx: TripCtx): Map<string, ApiCombo[]> {
  const { geo } = ctx;
  const cities = candidateCities(ctx.fares, geo);
  const pairs: CityPair[] = generatePairs(cities, geo);
  for (const [a, b] of ALWAYS_PAIRS) {
    const ca = geo.city(a);
    const cb = geo.city(b);
    if (ca && cb && !pairs.some((p) => p.a === a && p.b === b)) {
      pairs.push({ a, b, km: distanceKm(ca, cb) });
    }
  }
  const out = new Map<string, ApiCombo[]>();
  const forced = new Set(ALWAYS_PAIRS.map(([a, b]) => `${a}|${b}`));
  for (const p of pairs) {
    const c = buildCombo(ctx, p);
    if (!c) continue;
    if (!c.headline && !forced.has(`${p.a}|${p.b}`)) continue; // unpriced pairs are noise, except the always-pairs
    for (const cc of new Set([c.countryA, c.countryB])) (out.get(cc) ?? out.set(cc, []).get(cc)!).push(c);
  }
  return out;
}

let namesCache: Record<string, string> | null = null;
export function countryNames(geo: Geo): Record<string, string> {
  return (namesCache ??= geo.countryNames());
}

export type { ApiCombo, ApiFare, ApiOption };
