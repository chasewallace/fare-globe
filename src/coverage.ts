// Per-country fare status, split by trip type, with the weak-price rule; and the commercial-airport country
// list that coverage is measured against (data/commercial-airports.json, built by scripts/build-commercial.ts).
//
// Weak (Duet's rule): a country's best fare of a trip type is weak only when BOTH hold:
//   1. it comes from a single observation: every fare seen for that country and trip type was found on one
//      search day (found_at / search_date day). One search that quoted two holiday-week itineraries is one
//      observation; the same itinerary quoted on two different days is two. Nights of price history do not
//      count: the sweep re-reads the same cached quote every night, which is not a new sighting (first real
//      run: per-destination calls returned the very quotes the sweep already had); and
//   2. it is >= 40% above the median of the same-trip best fares of the 5 nearest countries with a fare
//      (distance between the best fares' destination airports; needs >= 3 neighbours).
// A single observation alone is not weak. Weak fares are never hidden; the UI shows "limited data".
import { fareBeats } from "./freshness";
import commercialJson from "../data/commercial-airports.json";
import { DOMESTIC_COUNTRIES, HOME_CITIES, WEAK } from "./config";
import { distanceKm, type Geo } from "./geo";
import { historyKey, median } from "./history";
import type { Fare } from "./types";

export type Trip = "rt" | "ow";
export const TRIPS: Trip[] = ["rt", "ow"];
export const tripOf = (f: Pick<Fare, "returnDate">): Trip => (f.returnDate === null ? "ow" : "rt");

export interface TripBest {
  fare: Fare;
  /** distinct depart/return date pairs seen for this country and trip type */
  itineraries: number;
  /** distinct search days (found_at day) among those fares: the number of observations */
  searchDays: number;
  /** days in the best route's price history */
  historyDays: number;
  single: boolean;
  neighborMedian: number | null;
  weak: boolean;
}
export type CountryStatus = Partial<Record<Trip, TripBest>>;

export function countryOf(geo: Geo, f: Pick<Fare, "destAirport" | "destCity">): string | undefined {
  return geo.city(f.destAirport ?? f.destCity)?.country ?? geo.city(f.destCity)?.country;
}

/** Cheapest wins; on a tie the fresher observation. */
/** C22: fit first, then fresh first (src/freshness.ts), then cheapest, then newest. */
export const betterFare = (a: Fare, b: Fare | undefined, now = Date.now()) => fareBeats(a, b, now);

/** International outbound fares from home departing today or later, by destination country. */
export function outboundByCountry(fares: Fare[], geo: Geo, today: string): Map<string, Fare[]> {
  const out = new Map<string, Fare[]>();
  for (const f of fares) {
    if (!HOME_CITIES.has(f.originCity) || f.departDate < today) continue;
    const cc = countryOf(geo, f);
    if (!cc || DOMESTIC_COUNTRIES.has(cc)) continue;
    (out.get(cc) ?? out.set(cc, []).get(cc)!).push(f);
  }
  return out;
}

const pointOf = (geo: Geo, f: Fare) => (f.destAirport && geo.point(f.destAirport)) || geo.city(f.destCity);

export function countryStatus(byCountry: Map<string, Fare[]>, geo: Geo, history?: Map<string, { day: string; price: number }[]>, now = Date.now()): Map<string, CountryStatus> {
  const status = new Map<string, CountryStatus>();
  for (const [cc, list] of byCountry) {
    const s: CountryStatus = {};
    for (const trip of TRIPS) {
      const fares = list.filter((f) => tripOf(f) === trip);
      if (!fares.length) continue;
      let best: Fare | undefined;
      for (const f of fares) if (betterFare(f, best, now)) best = f;
      const itineraries = new Set(fares.map((f) => `${f.departDate}|${f.returnDate ?? ""}`)).size;
      const searchDays = new Set(fares.map((f) => f.foundAt.slice(0, 10))).size;
      const historyDays = history?.get(historyKey(best!))?.length ?? 0;
      s[trip] = { fare: best!, itineraries, searchDays, historyDays, single: searchDays <= 1, neighborMedian: null, weak: false };
    }
    status.set(cc, s);
  }
  for (const trip of TRIPS) {
    const pts = [...status]
      .map(([cc, s]) => ({ cc, b: s[trip], p: s[trip] && pointOf(geo, s[trip]!.fare) }))
      .filter((x): x is { cc: string; b: TripBest; p: { lat: number; lon: number } } => !!x.b && !!x.p);
    for (const x of pts) {
      const near = pts
        .filter((y) => y.cc !== x.cc)
        .map((y) => ({ km: distanceKm(x.p, y.p), price: y.b.fare.priceUsd }))
        .sort((a, b) => a.km - b.km)
        .slice(0, WEAK.neighbors);
      if (near.length < WEAK.minNeighbors) continue;
      x.b.neighborMedian = median(near.map((n) => n.price));
      x.b.weak = x.b.single && x.b.fare.priceUsd >= (1 + WEAK.aboveMedian) * x.b.neighborMedian;
    }
  }
  return status;
}

// ---- commercial-airport countries -------------------------------------------------------------------

interface CommercialFile {
  countries: Record<string, { airports: number; cities: string[] }>;
}
const commercial = commercialJson as unknown as CommercialFile;

/** Countries with at least one commercial airport, excluding home (US) and its territories. */
export function commercialCountries(): Set<string> {
  return new Set(Object.keys(commercial.countries).filter((cc) => !DOMESTIC_COUNTRIES.has(cc)));
}

/** Static city ranking for a country (see scripts/build-commercial.ts). */
export const commercialCities = (cc: string): string[] => commercial.countries[cc]?.cities ?? [];

export interface Coverage {
  /** countries in the globe that have a commercial airport (the denominator) */
  countriesWithCommercialAirport: number;
  withAnyFare: number;
  withRoundTrip: number;
  withOneWay: number;
  weak: number;
  /** countries with a complete trip from DC back to DC (src/complete.ts); set by the export */
  withCompleteTrip?: number;
  /** countries whose complete-trip total is weak; set by the export */
  weakTrips?: number;
  basis: string;
}

export const COVERAGE_BASIS =
  "Countries on the globe (ISO list from data/geo.json, minus US and its territories) that have at least one commercial airport: an IATA airport (not heliport, rail, bus or harbour) that Travelpayouts marks flightable. Built by scripts/build-commercial.ts into data/commercial-airports.json.";

export function coverageOf(status: Map<string, CountryStatus>, globeCountries: string[]): Coverage {
  const com = commercialCountries();
  const base = globeCountries.filter((cc) => com.has(cc));
  const has = (pred: (s: CountryStatus) => boolean) => base.filter((cc) => status.has(cc) && pred(status.get(cc)!)).length;
  return {
    countriesWithCommercialAirport: base.length,
    withAnyFare: has((s) => !!(s.rt || s.ow)),
    withRoundTrip: has((s) => !!s.rt),
    withOneWay: has((s) => !!s.ow),
    weak: has((s) => !!(s.rt?.weak || s.ow?.weak)),
    basis: COVERAGE_BASIS,
  };
}
