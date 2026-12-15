// Pull strategy decided by the Part 1 probe (spike-output/probe-report.md, not committed).
// Summary of the evidence lives next to each constant so the decision survives without the report.

/**
 * Home city codes used for seeds. Travelpayouts' WAS city = IAD + DCA only; BWI is its own city
 * code (WAS origin/destination-only queries returned 0 BWI rows), so every seed runs for both.
 * Route queries (X->WAS) do include BWI arrivals, so per-route calls use WAS only.
 */
export const HOME_SEEDS = ["WAS", "BWI"] as const;
export const HOME_CITIES = new Set<string>(["WAS", "BWI", "IAD", "DCA"]);
export const ROUTE_HOME = "WAS";

/** Countries treated as domestic (excluded from the globe and from open-jaw A/B). */
export const DOMESTIC_COUNTRIES = new Set(["US", "PR", "VI", "GU", "AS", "MP", "UM"]);

/**
 * Market: always explicit (scripts/lib/tp.ts enforces it). gb/cl/ar returned byte-identical data to us
 * for every probe, so all scheduled pulls use us; per-route override is supported but unused.
 */
export const MARKET = "us";

export const ENDPOINTS = {
  /** Outbound seed: same cells as get_latest_prices(directions) but rows carry airline/airports/duration_to. */
  outSeed: "/aviasales/v3/prices_for_dates", // origin=HOME, departure_at=YYYY-MM, unique=true, one_way t/f
  /** Inbound seed: densest destination-only source (82 intl cities for one month). */
  inSeed: "/aviasales/v3/get_latest_prices", // destination=HOME, period_type=month, group_by=directions, one_way=true
  /** Catch-alls: one row per far-end city for the whole year (160 intl inbound cities in one call). */
  catchAll: "/v2/prices/latest", // origin|destination=HOME, period_type=year; one_way=true, plus one_way=false outbound
  /** Per-route calendar: no departure_at returns every cached date for the route in one call. */
  route: "/aviasales/v3/prices_for_dates", // origin, destination, one_way=true, unique=false
} as const;

export const BUDGET = {
  dailyScheduled: 850, // planned pulls per UTC day (sweep + combo legs + fill), counted in call_ledger
  hardCap: 900, // never more than this per UTC day, whatever --max-calls says
  reserve: 50, // kept free under the hard cap (on-demand only; never used by the scheduler)
  perInvocation: 40, // Cloudflare free plan: 50 subrequests per invocation, keep 10 spare
} as const;

/**
 * Edge pulls (docs/edge-pulls.md): a Cloudflare Worker cron drains a queue the Vercel build planned, a few calls
 * every 10 minutes, and asks Vercel for a rebuild when enough new answers are waiting. Off unless the Worker's
 * EDGE_ENABLED var is "true" and Vercel's DATA_SOURCE is "d1". The daily budget is BUDGET's, unchanged.
 * - perInvocation: most calls one cron run sends. 12 every 10 minutes = 72 an hour, under the 200 an hour per IP
 *   that Travelpayouts' FAQ asks for. The Worker spreads what is left of today's budget over the rest of the day,
 *   so most runs send fewer.
 * - backoffMinutes: after a 429 the Worker sends nothing for this long.
 * - hook: rebuild when at least minPulls answers wait (or the queue is empty) and minHours have passed since the
 *   last rebuild, at most maxPerDay a UTC day (Vercel Hobby: 100 deployments a day, 60 hook calls an hour).
 */
export const EDGE = {
  perInvocation: 12,
  cronMinutes: 10,
  backoffMinutes: 30,
  hook: { minPulls: 24, minHours: 3, maxPerDay: 6 },
  /** daytime re-checks of the cheapest trips (the dates phase in refresh mode), on when DATES_REFRESH is "true"
   *  in the build's environment: at most 60 a build and 180 a UTC day, as the three GitHub refresh runs did */
  refresh: { perBuild: 60, maxPerDay: 180 },
} as const;

/**
 * Nightly search plan (docs/search-plan.md). Phase 1 = the planner queue (sweep seeds first by priority,
 * then per-route legs for combos), capped at plannedMax calls. Phase 2 = fill: per-destination calls for
 * countries the sweep missed or marked weak, with whatever budget is left.
 */
export const SEARCH = {
  plannedMax: 250,
  /** a fill cell that returned rows is not re-checked for this many days; an empty one waits longer */
  recheckDays: 3,
  recheckEmptyDays: 10,
  /** pages per prices_for_dates call when a response comes back capped at LIMIT rows */
  maxPages: 3,
  /**
   * Return-leg fill (city -> WAS, one-way) for countries with an outbound fare and no fare home, run before the
   * outbound fill. Dec 13 cache: 43 such countries, 29 never asked per route (docs/coverage.md).
   */
  returnMax: 100,
} as const;

/** Weak price rule (Duet): single observation AND >= 40% above the median of the 5 nearest countries with fares. */
export const WEAK = { aboveMedian: 0.4, neighbors: 5, minNeighbors: 3 } as const;

export const BACKOFF_DAYS = [7, 14, 28] as const; // after 1st / 2nd / 3rd+ consecutive empty result
export const STALE_DAYS = 7; // fare age above this is shown as stale
/** Complete trips (src/complete.ts): false = round-trip tickets only, no "2 tickets" one-way pairs. */
export const COMPLETE_TRIPS = { oneWayPairs: true } as const;
export const STAY_DAYS = { min: 3, max: 21 } as const; // every paired trip, daily or monthly data (issue #11)
export const MAX_PAIR_KM = 2500;

/**
 * Ground legs (Dec 13). The one place for these numbers; the UI imports this file too.
 * - minSavingsUsd: a ground option is shown only when it saves at least this much against the cheapest
 *   all-flight version of the same trip (round trip, or two one-ways, home <-> the same country).
 * - maxKm: cap on a ground leg, both the straight line and the path over land (src/water.ts), on top of the
 *   same-landmass rule (src/landmass.ts). A long two-day bus.
 * - maxDetour / detourSlackKm: the path over land may be at most maxDetour x the straight line + slack;
 *   a longer one means the direct way is by sea (Helsinki-Tallinn, Stockholm-Riga). Explicit fixed links
 *   (Channel Tunnel) skip the path check.
 */
export const GROUND = { minSavingsUsd: 500, maxKm: 2000, maxDetour: 1.5, detourSlackKm: 50 } as const;
/**
 * Trip builder search engine (src/tripbuilder/engine.ts, docs/trip-builder-spec.md §5). Separate from TRIPS
 * (which is shared text across the trip-builder branches) so the branches merge cleanly.
 * - pairOneWays: allow a trip whose way out of DC and way home are two separate real one-way fares
 *   ("2 tickets"). Chase confirmed on Dec 13 that two real observed one-ways make a complete trip. false = the
 *   DC legs must sit on round-trip tickets (inner one-ways between places are still allowed).
 * - staleAfterDays / staleUsdPerDay / staleCapDays: rank penalty for old fares (§5.3).
 * - selfTransferUsd: rank penalty per self-transfer (overnight connection on separate tickets).
 * - viaHubs: connection cities tried when no direct fare covers a hop between two places (§6.2 step 3).
 * - maxHubWaitDays / maxRejoinDays / maxHomeGapDays: how long a connection, a return to the round-trip city,
 *   or a night at home between two DC round trips may last.
 * - alternatives: how many alternatives after the best trip; maxCandidates: search safety cap.
 */
export const TRIP_ENGINE = {
  pairOneWays: true,
  staleAfterDays: 7, staleUsdPerDay: 5, staleCapDays: 30,
  selfTransferUsd: 40,
  viaHubs: ["LAX", "SFO", "SEA"],
  maxHubWaitDays: 2, maxRejoinDays: 2, maxHomeGapDays: 3,
  alternatives: 3, maxCandidates: 50_000, maxWaitingFor: 12,
} as const;
/**
 * Dates pull (docs/dates-anywhere.md, src/datespull.ts). Denser real date calendars for countries that already
 * have a fare, so the date filter and the Anywhere-by-month list have more than one date pair per month.
 * OFF by default: the nightly spends nothing new until Chase turns it on (`enabled: true`, or `--dates` on the
 * export). Two parts, both only when enabled:
 * - denseSweep: the outbound sweep asks `unique=false` (every cached date to every destination) instead of
 *   `unique=true` (one row per destination per month). Same calls; pages when a response is capped at 1,000.
 * - per-route calendars: `prices_for_dates` with origin and destination and no `departure_at` (every cached
 *   date for the route, all months at once), for the cheapest countries first, `citiesPerCountry` cities each:
 *   round trip from WAS, one-way home (X -> WAS, includes BWI arrivals), one-way out from WAS, round trip from
 *   BWI where BWI fares were seen. A cell with rows is asked again after `recheckHours`, an empty one after
 *   `recheckEmptyDays`. At most `nightlyMax` calls, taken out of the fill (4% yield on Dec 13).
 * - refresh runs (`--refresh`, the refresh workflow): only the `refreshTop` cheapest countries' cells that are
 *   `refreshHours` old, at most `refreshMax` calls a run, so the trips at the top of the list are re-read from
 *   the cache several times a day. They share the UTC day's ledger with the nightly (850 a day in total).
 */
export const DATES_PULL = {
  enabled: false,
  denseSweep: true,
  nightlyMax: 300,
  citiesPerCountry: 2,
  recheckHours: 20,
  recheckEmptyDays: 7,
  refreshTop: 30,
  refreshHours: 5,
  refreshMax: 60,
} as const;

/**
 * Freshness (docs/dates-anywhere.md). Fares are cached quotes from other people's searches, 0-7 days old when
 * pulled and kept in SQLite for RETENTION_DAYS. With `enabled`, the export only builds trips from fares found
 * within `maxAgeDays` (every piece of a "2 tickets" trip included), so older quotes are hidden, not shown
 * dimmed. History and the rotation still keep everything. OFF by default (today's behaviour: shown with age).
 * Dec 13 snapshot: round trips from DC reach 99 countries at <= 7 days, 77 at <= 4, 71 at <= 3, 56 at <= 2.
 */
export const FRESH = { enabled: false, maxAgeDays: 3 } as const;

export const NEAR_MONTHS = 6; // months 0..5 refresh daily, the rest twice a week
export const MONTHS_AHEAD = 12;

/** Candidate hubs always included in the pair universe, on top of cities seen in fare data. */
export const HUBS = [
  "LON", "PAR", "AMS", "MAD", "LIS", "DUB", "REK", "IST", "ROM", "MIL", "BCN", "FRA", "MUC", "ZRH", "VIE", "CPH", "STO", "OSL", "HEL", "WAW", "PRG", "BUD", "ATH",
  "MEX", "CUN", "GDL", "BOG", "MDE", "PTY", "SJO", "SAL", "GUA", "LIM", "UIO", "SAO", "RIO", "BUE", "SCL", "MVD", "ASU", "LPB",
  "YTO", "YMQ", "YVR", "YOW", "NAS", "PUJ", "SDQ", "MBJ", "KIN", "HAV",
  "TYO", "OSA", "SEL", "BJS", "SHA", "HKG", "TPE", "BKK", "SGN", "HAN", "MNL", "SIN", "KUL", "DPS", "JKT",
  "DXB", "DOH", "AUH", "TLV", "AMM", "CAI", "CMN", "RAK", "ADD", "NBO", "JNB", "CPT", "LOS", "ACC", "DKR",
  "DEL", "BOM", "SYD", "MEL", "AKL",
];

/**
 * Non-DC origins (docs/nondc-prices.md, src/nondc.ts). Real cached Travelpayouts fares that START outside DC
 * (e.g. HNL -> Tokyo), pulled so the trip builder can price whole trips that start and end in DC from real
 * fares only. A non-DC fare is never shown on its own: the globe, country, combo and date exports ignore
 * every fare without DC at one end (test/nondc.test.ts checks this).
 *
 * Budget: at most `nightlyMax` calls a night, taken out of the outbound fill (lowest yield: 29 of 689 cells
 * returned fares on Dec 13). The phase runs after phase 1 and before the fill, inside BUDGET.dailyScheduled.
 * - sweep origins: 12 monthly `prices_for_dates` sweeps (no destination, unique=false: every cached date to
 *   every destination), near months daily, far months twice a week, plus a year catch-all daily.
 * - catchall origins: the year catch-all only (`/v2/prices/latest`, one row per destination), daily.
 * - routes: per-route calls (no departure_at = every cached date), re-asked after 3 days with rows, 10 empty.
 * One-ways only: every leg the trip builder chains is its own ticket, and a non-DC round trip would also be
 * picked up by the stitched rungs on the country cards (src/stitched.ts), which is a display change.
 *
 * Feature flag: `enabled` is OFF by default, so the nightly spends nothing on non-DC origins until Chase turns
 * it on (set `enabled: true`, or pass `--nondc` to the export). `--no-nondc` forces it off either way.
 */
export const NONDC = {
  enabled: false,            // off by default like every feature since v1; the trip builder's saved-trip needs still run when TRIPS.enabled
  nightlyMax: 60,
  origins: [
    { city: "HNL", mode: "sweep" }, // Honolulu: the trip builder's Hawaii -> Asia case
    { city: "OGG", mode: "catchall" }, // Maui
    { city: "KOA", mode: "catchall" }, // Kona
    { city: "LIH", mode: "catchall" }, // Lihue
    { city: "LAX", mode: "catchall" }, // via-hub fallback for Hawaii -> Asia (trip-builder spec §6.2)
    { city: "SFO", mode: "catchall" },
    { city: "SEA", mode: "catchall" },
  ],
  /** Targeted routes, for pairs the sweeps may miss: Honolulu to the "Japan or nearby" region cities. */
  routes: [{ from: "HNL", to: ["TYO", "OSA", "SEL", "TPE", "MNL", "SGN", "HAN"] }],
  /** a daily cell counts as due this long before a full day has passed (the nightly start time drifts) */
  dueSlackHours: 3,
} as const satisfies {
  enabled: boolean;
  nightlyMax: number;
  origins: readonly { city: string; mode: "sweep" | "catchall" }[];
  routes: readonly { from: string; to: readonly string[] }[];
  dueSlackHours: number;
};

/**
 * Hop fares between stops (src/hops.ts, docs/multi-country.md; Chase, Dec 15: "add multi country pulls"). Real
 * one-way fares between nearby cities of different countries (Paris -> Madrid, Bangkok -> Singapore), so a trip
 * like DC -> Paris -> Madrid -> DC can be priced entirely from observed fares (src/multi.ts).
 * - Pairs come from data/hop-clusters.json: every city to every other city of its cluster in another country,
 *   at most maxKm apart. Each pair is one route call (every cached date), rechecked like any non-DC route
 *   (3 days after rows, 10 after none). Pairs whose ends DC already reaches cheaply go first.
 * - dailyMax calls a UTC day, planned after the non-DC pull and before the return legs and the fill, so they
 *   come out of the fill (the lowest-yield phase), inside BUDGET.dailyScheduled.
 * - shortHopMinUsd: the price floor for a fare between two non-DC cities at most maxKm apart (src/rejects.ts).
 *   The $50 international floor would drop real budget-airline hops like Madrid -> Lisbon for $29.
 */
export const HOPS = {
  enabled: true,
  dailyMax: 90,
  maxKm: 3000,
  shortHopMinUsd: 10,
} as const;

/**
 * Multi-country trips (src/multi.ts): DC -> A -> B (-> C) -> DC on one-way tickets, or a DC round trip to A with
 * a side trip A -> B -> A, every leg a real observed fare. Gaps: at least minStopNights and at most
 * maxStopNights at each stop (minBackNights back in A before a round trip's flight home), the whole trip at
 * most maxTotalNights. The shared trip-length filter then narrows what is shown, so the export keeps the
 * cheapest trip per route for each band of nights (nightBands, upper bounds).
 */
export const MULTI = {
  minStopNights: 2,
  maxStopNights: 10,
  minBackNights: 1,
  maxTotalNights: 30,
  nightBands: [7, 14, 21, 30],
  /** routes searched, cheapest possible first; and a time limit so a big cache can't stall the build */
  maxRoutes: 3000,
  timeBudgetMs: 8000,
  /** trips in multi.json (best fuzzy score first) */
  maxTrips: 300,
} as const;

export const TRIPS = {
  enabled: true,             // backend half of the flag (§9); on since Dec 14 with the planner
  nightlyMax: 120,           // all saved trips together
  perTripMax: 30,            // one trip per night
  dailyUntilDays: 60,        // trips whose first departure is within 60 days: every night; else every 2nd night
  altMinNetSavingsUsd: 100, driveUsdPerHour: 25,
  alertPct: 0.10, alertUsd: 75,
} as const;
