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

export interface GlobeResponse {
  asOf: ISOTime;
  countries: Record<string, { cheapest: Fare | null }>;
}

export interface CheapestResponse {
  asOf: ISOTime;
  fares: Fare[];
}

export interface CountryResponse {
  asOf: ISOTime;
  country: { cc: string; name: string };
  fares: Fare[];
  facts: Facts | null;
}

export interface CombosResponse {
  asOf: ISOTime;
  combos: Combo[];
}

export interface Range {
  from: string; // YYYY-MM
  to: string; // YYYY-MM
}
