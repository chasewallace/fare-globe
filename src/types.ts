/** nondc = a fare from an origin outside DC (src/nondc.ts); only ever a piece of a whole DC trip, never shown alone.
 *  live = a `list` answer from a live check (api/live.ts), filed by the build (src/live-fares.ts, Audit 4 C36). */
export type FareSource = "out_seed" | "in_seed" | "out_catchall" | "in_catchall" | "route" | "nondc" | "live";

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
  /** C22, set by the export from the link (src/itinerary.ts fitOf): 0 a trip you'd take, 1 times unknown, 2 long or 2+ stops */
  fit?: 0 | 1 | 2;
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

