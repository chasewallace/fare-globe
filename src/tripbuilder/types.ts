export type CityCode = string;   // Travelpayouts IATA city code (TYO, HOU, WAS)
export type Country = string;    // ISO-3166 alpha-2
export type ISODate = string;    // YYYY-MM-DD, local date at the place

export type PlaceRef =
  | { kind: "group"; id: string }
  | { kind: "region"; id: string }
  | { kind: "cities"; cities: CityCode[] };

export interface StayRange { min: number; max: number }             // nights at the place
export interface DateWindow { date: ISODate; flexDays: number }     // [date - flex, date + flex]

export type Segment =
  | { kind: "anchor"; place: PlaceRef; arrive: DateWindow; stay: StayRange }
  | { kind: "event"; place: PlaceRef; eventDate: ISODate; arriveDaysBefore: number;
      leaveDaysAfter: number; flexDays: number }
  | { kind: "explore"; place: PlaceRef; stay: StayRange };

export interface TripSpec {
  version: 1;
  id: string;            // 16 random hex chars; also the file name trips/<id>.json
  label: string;         // "Hawaii then Asia"
  sentence: string;      // what Chase typed, for display only
  travelers: number;     // default 1; fares x travelers, drive cost once per party
  segments: Segment[];   // home is implicit at both ends
  includeOptional?: CityCode[];   // e.g. ["HOU"] to switch on an optional group member
  excludeCodes?: string[];        // airport tokens or choice-set places switched off in the UI (IAD, OSA)
  alertBelowUsd?: number;         // set only when Chase edits the alert line; else the default rule (§6.5)
  watch: boolean;        // true = re-price nightly and alert
  createdOn: ISODate;
}

export interface ResolvedPlace {
  ref: PlaceRef; label: string;
  cities: { city: CityCode; country: Country; preferred: boolean;
            extraDriveHours: number }[];
  preferredCountries: Country[]; preferUsd: number;
  sameExitCity: boolean;   // true = leave from the arrival city unless a real fare covers the hop
}
export interface PlaceIndex { resolve(p: PlaceRef): ResolvedPlace; label(p: PlaceRef): string }

/** One cached fare as the engine sees it (from SQLite in Node, from public/api/legs in the browser). */
export interface CachedLeg {
  from: CityCode; to: CityCode; fromAirport?: string; toAirport?: string;
  depart: ISODate; return: ISODate | null;  // null = one-way
  departAt?: string; durationMin?: number;  // only when the source had them
  priceUsd: number; airline: string; stops: number;
  foundAt: string; seenDaysAgo: number; link?: string;
  fit?: 0 | 1 | 2;                          // C22, from the export (src/itinerary.ts)
}
export interface LegSource {
  oneWay(from: CityCode, to: CityCode, departFrom: ISODate, departTo: ISODate): CachedLeg[];
  roundTrip(from: CityCode, to: CityCode, departFrom: ISODate, departTo: ISODate,
            returnFrom: ISODate, returnTo: ISODate): CachedLeg[];
  covers(from: CityCode): boolean;   // false = this origin was never pulled (waiting, not "no flights")
}

/** Every leg is a real observed fare. There is no estimate, gap or ground leg type, on purpose. */
export interface PricedLeg {
  from: CityCode; to: CityCode; depart: ISODate;
  priceUsd: number;                  // per traveller, the observed fare (a RT fare sits on its ticket)
  ticket: number;                    // index into Itinerary.tickets
  fare: CachedLeg;                   // the cached fare behind the leg
  checkLiveUrl: string;              // Google Flights for exactly this leg and date (verification link)
}
export interface Ticket { kind: "round-trip" | "one-way"; legs: number[]; priceUsd: number }
export interface SelfTransfer { at: CityCode; afterLeg: number; overnight: boolean; note: string }

export interface Itinerary {
  key: string;                       // stable hash of legs (cities + dates + ticket split)
  legs: PricedLeg[]; tickets: Ticket[];
  totalUsd: number;                  // sum of real ticket prices x travelers; always complete
  ticketCount: number;               // 2+ shows as "2 tickets" etc.
  selfTransfers: SelfTransfer[];
  rankUsd: number;                   // §5.3
  why: string;                       // one line, §5.6
  savingsNote?: string;              // alternate airport or region country beat the preferred one
  googleFlightsUrl: string;          // multi-city link via gfMultiCity() in src/trips.ts
}

/** Rows = departure dates of the flexed first anchor/event; columns = nights (stay length). Blank = null. */
export interface FlexCell { out: ISODate; nights: number; totalUsd: number | null; key?: string }
export interface FlexGrid { outDates: ISODate[]; nights: number[]; cells: FlexCell[][]; stayOf: string } // [out][nights]; stayOf = "in Las Vegas", "in Japan"

export interface RegionRow { country: Country; bestTotalUsd: number | null; rankUsd: number; key?: string }

export interface RouteNeed {       // what the engine wished it had; tb-watches turns these into calls
  from: CityCode; to: CityCode | null;  // null = origin sweep (all destinations)
  oneWay: boolean; months: string[];     // YYYY-MM
  reason: "anchor" | "explore" | "home" | "via-hub";
}

/** Cheapest real whole trip leaving in one month (UI month strip); null = no complete trip that month. */
export interface MonthCell { month: string; bestTotalUsd: number | null }

export interface TripResult {
  tripId: string; pricedAt: string; dataAsOf: string;
  best: Itinerary | null;            // null = no trip fully priced from real fares
  alternatives: Itinerary[];         // up to 3 more, all complete
  grid?: FlexGrid;                   // event trips with a single place
  region?: RegionRow[];              // explore segments
  needs: RouteNeed[];
  waitingFor: { from: CityCode; to: CityCode }[];  // legs with no real fare, for the watch status only
  notes: string[];                   // plain-language data notes for the UI (no prices in them)
  /** set when nothing real fit the dates and `best` is the closest real trip outside them (UI fallback) */
  shifted?: { askedFrom: ISODate; askedTo: ISODate; days: number; nights?: number };
  months?: MonthCell[];              // one-stop trips: cheapest real trip per month, next 11 months
  monthsLoose?: boolean;
  countryPicks?: Itinerary[];
  stopsAlone?: { label: string; best: Itinerary | null }[]; // multi-stop with no whole trip: each stop as its own DC round trip        // a region anchor ("Anywhere", "Southern Europe"): the best trip per country             // true = no month had the exact stay, so months used a stretched stay
}

export interface TripHistoryPoint { day: ISODate; bestTotalUsd: number | null; key: string | null }
export interface TripWatchState {
  baselineUsd: number | null; lastAlertDay: ISODate | null;
  alertBelowUsd: number | null;      // the line shown on the saved-trip sheet (§6.5)
  expiresOn: ISODate; status: "active" | "expired" | "paused";
}
export interface TripFile { spec: TripSpec; result: TripResult; history: TripHistoryPoint[]; watch: TripWatchState }
