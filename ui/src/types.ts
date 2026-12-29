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
  /** When someone saw the price (ISO). A trip takes its oldest ticket's. Release 2 contract (Audit 4, 5.3). */
  seenAt?: string;
  /** C22: 0 a trip you'd take, 1 times unknown, 2 long or 2+ stops */
  fit?: 0 | 1 | 2;
  /** Airports you change by road, one list per direction: [[["LHR","STN"]], []]. Absent when there are none */
  changes?: [string, string][][];

  // optional additions
  options?: Option[]; // /api/country city rows: round trip vs 2 tickets, when both are priced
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
  /**
   * Complete trip (Dec 13): set on every price the app shows. `price` is the whole trip from DC back to DC,
   * `depart` the day out, `return` the day it leaves for home; `trip.pieces` are the tickets it is made of.
   */
  trip?: CompleteTripInfo;
}

/** How a complete trip is put together (docs/api-contract.md "Complete trips"). */
/** round-trip = one ticket; two-one-ways = "2 tickets", a real one-way out and a real one-way home */
export type TripKind = "round-trip" | "two-one-ways";

export interface CompleteTripInfo {
  kind: TripKind;
  /** the tickets, each a real observed fare: one round trip, or an outbound and an inbound one-way */
  pieces: Fare[];
  /** Google Flights search for the whole trip (round trip or multi-city) */
  googleFlightsUrl: string;
}

/** How an option is put together: one round-trip ticket, or "2 tickets" (a one-way out and a one-way home). */
export type Structure = "round-trip" | "two-one-ways";

/** A priced way to make the trip to one city. Every leg is a real observed fare. */
export interface Option {
  structure: Structure;
  label: string;
  total: number;
  legs: Fare[];
  googleFlightsUrl: string;
  deltaFromHeadline?: number;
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

/**
 * cheapestTrip = the country's cheapest complete trip from DC back to DC (null = grey). Snapshots before
 * Dec 13 carry only cheapest / cheapestRoundTrip / cheapestOneWay; the UI then uses a
 * round trip only, never a one-way.
 */
export interface GlobeEntry {
  cheapestTrip?: Fare | null;
  /** a one-way out was seen but no way home: grey, card says so (no price) */
  noWayHome?: boolean;
  /** legacy (pre complete-trip snapshots) */
  cheapest?: Fare | null;
  cheapestRoundTrip?: Fare | null;
  cheapestOneWay?: Fare | null;
}

/** Counts against countries with a commercial airport (globe.json only; optional). */
export interface Coverage {
  countriesWithCommercialAirport: number;
  withAnyFare: number;
  withRoundTrip: number;
  withOneWay: number;
  /** countries with a complete trip (what the globe and list show) */
  withCompleteTrip?: number;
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
  /** complete trips, one per country, cheapest first */
  fares: Fare[];
  roundTrip?: Fare[];
  oneWay?: Fare[];
}

export interface CountryResponse {
  asOf: ISOTime;
  country: { cc: string; name: string };
  /** the country's cheapest complete trip */
  cheapestTrip?: Fare | null;
  /** a one-way out was seen but no way home */
  noWayHome?: boolean;
  /** legacy (pre complete-trip snapshots) */
  cheapest?: Fare | null;
  cheapestRoundTrip?: Fare | null;
  cheapestOneWay?: Fare | null;
  /** one row per destination city: that city's cheapest complete trip (round trip or 2 tickets) */
  fares: Fare[];
  facts: Facts | null;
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
