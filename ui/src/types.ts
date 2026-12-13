// Types for the JSON API in docs/api-contract.md. Fields marked "optional" are the v1 additions
// (Dec 12/13); the backend may omit them and the UI shows nothing in their place.

export type ISODate = string; // YYYY-MM-DD
export type ISOTime = string; // full ISO timestamp

export interface Layover {
  airport: string; // IATA airport, e.g. "KEF"
  city: string; // city name, e.g. "Reykjavik"
  hours: number;
}

export interface Fare {
  price: number;
  depart: ISODate;
  return: ISODate | null;
  oneWay: boolean;
  originAirport: string;
  destAirport: string;
  destCity: string; // IATA city code, e.g. "BUE"
  destCityName: string;
  countryCode: string;
  airline: string;
  stops: number;
  market: string;
  seenDaysAgo: number;
  stale: boolean;
  estimate: boolean;
  // optional additions
  options?: Option[]; // /api/country city rows: "round-trip" vs "two-one-ways"
  layovers?: Layover[];
  pctBelowUsual?: number;
  deepLink?: string;
  rareFind?: boolean;
  verified?: boolean;
  /** Aviasales path for "Check live", appended to https://www.aviasales.com */
  link?: string;
  /** Seller shown in the provenance line, e.g. "Kiwi.com" */
  gate?: string;
  /** The only fare seen for this destination and range */
  onlyFareSeen?: boolean;
  /** Soft flag: "unusually cheap, check live". Never hides the fare. */
  unusual?: boolean;
  /**
   * Weak price: the country's best fare of this trip type is a single observation AND >= 40% above the
   * median of its 5 nearest countries with fares. Shown as a muted "limited data" tag; never hides the fare.
   */
  weak?: boolean;
  /** km from the destination airport to the antipode; the UI computes it when absent */
  km?: number;
  /** US state postal code on a domestic round trip from states.json (flag usStates); countryCode is "US" */
  state?: string;
}

/** Two separate tickets: a DC round trip to a hub, and a hub round trip nested inside those dates. */
export interface Stitched {
  legs: [Fare, Fare];
  total: number;
  via: string; // hub airport
}

export type Structure =
  | "open-jaw-estimate"
  | "two-one-ways"
  | "rt-a-ground-back"
  | "rt-b-ground-start"
  | "round-trip"
  | "three-city-chain";

export interface Positioning {
  origin: "PHL" | "NYC" | "RDU";
  groundCost: number | null;
  groundHint: string; // e.g. "Amtrak ~1h 40m"
  savings: number;
}

export interface Option {
  structure: Structure;
  label: string;
  total: number | null;
  legs: Fare[];
  estimate: boolean;
  missingLeg: boolean;
  googleFlightsUrl: string;
  positioning?: Positioning; // optional
  /**
   * Ground options only: $ saved against the cheapest all-flight trip to the same country, net of the
   * estimated ground cost. The backend only sends ground options with savings >= GROUND.minSavingsUsd.
   */
  savings?: number;
}

export type GroundMode = "bus" | "train" | "ferry";

export interface ChainStop {
  city: string;
  cityName: string;
  country: string;
}

export interface GroundLeg {
  from: string; // city code
  to: string;
  km: number;
  hint?: string;
  mode?: GroundMode;
}

export interface Combo {
  cityA: string;
  cityAName: string;
  countryA: string;
  cityB: string;
  cityBName: string;
  countryB: string;
  groundKm: number;
  groundHint: string;
  options: Option[];
  headline: Option | null;
  // optional additions
  groundMode?: GroundMode;
  /** 3-city chain: ordered stops A, B, C (fly into A, home from C). cityA/cityB stay the first two stops. */
  stops?: ChainStop[];
  /** Ground legs between chain stops, when known. */
  ground?: GroundLeg[];
}

export interface Facts {
  capital: string | null;
  population: number | null;
  currency: string | null;
  languages: string | string[] | null;
  flagEmoji?: string | null;
  summary?: string | null;
  wikiUrl?: string | null;
}

/** cheapest = the round trip when there is one, else the one-way (back-compat). The split fields are optional:
 *  older snapshots and the fixtures only carry `cheapest`. */
export interface GlobeEntry {
  cheapest: Fare | null;
  cheapestRoundTrip?: Fare | null;
  cheapestOneWay?: Fare | null;
}

/** Counts against countries with a commercial airport (globe.json only; optional). */
export interface Coverage {
  countriesWithCommercialAirport: number;
  withAnyFare: number;
  withRoundTrip: number;
  withOneWay: number;
  weak: number;
  basis?: string;
}

export interface GlobeResponse {
  asOf: ISOTime;
  countries: Record<string, GlobeEntry>;
  coverage?: Coverage;
}

export interface CheapestResponse {
  asOf: ISOTime;
  fares: Fare[];
  roundTrip?: Fare[];
  oneWay?: Fare[];
}

export interface CountryResponse {
  asOf: ISOTime;
  country: { cc: string; name: string };
  cheapest?: Fare | null;
  cheapestRoundTrip?: Fare | null;
  cheapestOneWay?: Fare | null;
  /** one row per destination city per trip type */
  fares: Fare[];
  facts: Facts | null;
  /** No-fare route a traveler could still take, e.g. ["IAD", "LIS", "PDL"] (optional) */
  reachable?: string[];
  /** Two-ticket rungs to this country (optional) */
  stitched?: Stitched[];
}

export interface CombosResponse {
  asOf: ISOTime;
  /** The cheapest all-flight trip to the country (round trip or two one-ways); ground options are compared to it. */
  allFlight?: Option | null;
  combos: Combo[];
}

export interface Range {
  from: string; // YYYY-MM
  to: string; // YYYY-MM
}

/** public/api/states.json (src/states.ts): domestic round trips from home by US state, all 50 present. */
export interface StatesResponse {
  asOf: string;
  generatedAt?: string;
  coverage?: { states: number; withRoundTrip: number; basis?: string };
  states: Record<string, { name: string; cheapestRoundTrip: Fare | null; fares: Fare[] }>;
}
