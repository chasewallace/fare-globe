/** nondc = a fare from an origin outside DC (src/nondc.ts); only ever a piece of a whole DC trip, never shown alone. */
export type FareSource = "out_seed" | "in_seed" | "out_catchall" | "in_catchall" | "route" | "nondc";

/** One cached fare, priced in USD, tagged with the market it was requested under. */
export interface Fare {
  originCity: string;
  destCity: string;
  departDate: string; // YYYY-MM-DD (local departure date)
  returnDate: string | null; // null = one-way
  airline: string; // "" = not reported by the endpoint
  stops: number; // -1 = unknown
  market: string;
  priceUsd: number;
  foundAt: string; // ISO UTC
  pulledAt: string; // ISO UTC
  originAirport?: string;
  destAirport?: string;
  departAt?: string; // ISO with offset
  durationToMin?: number;
  source: FareSource;
  link?: string;
}

/** fill = one search cell of the nightly fill (src/search.ts): origin -> destination city, all cached dates, RT or OW. */
export type RouteKind = "out_seed" | "in_seed" | "out_catchall" | "in_catchall" | "out_route" | "in_route" | "fill";

export interface RouteState {
  key: string;
  kind: RouteKind;
  origin?: string;
  destination?: string;
  month?: string; // YYYY-MM for seeds
  oneWay?: boolean;
  market: string;
  value: number;
  lastPulled: number | null; // epoch ms
  emptyStreak: number;
  nextDue: number | null; // epoch ms
  volatility: number;
  lastMinPrice: number | null;
  pulls: number;
}

export interface CityPair {
  a: string; // fly into
  b: string; // fly home from
  km: number;
}

export type ComboKind = "real" | "estimate" | "none";

export interface Combo {
  a: string;
  b: string;
  month: string;
  kind: ComboKind;
  totalUsd: number | null;
  out?: Fare;
  inb?: Fare;
  outPriceUsd: number | null;
  inPriceUsd: number | null;
  flexibleDates: boolean;
  estimate: boolean;
  ageDays: number | null;
  stale: boolean;
  label: string;
  km: number;
  /** For kind "none": which leg(s) have no recent one-way fare. */
  missing?: ("out" | "in")[];
}

export interface CountryBest {
  country: string;
  month: string;
  priceUsd: number;
  destCity: string;
  trip: "OW" | "RT";
  departDate: string;
  returnDate: string | null;
  airline: string;
  ageDays: number;
  stale: boolean;
}
