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
  catchAll: "/v2/prices/latest", // origin|destination=HOME, period_type=year, one_way=true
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
} as const;

/** Weak price rule (Duet): single observation AND >= 40% above the median of the 5 nearest countries with fares. */
export const WEAK = { aboveMedian: 0.4, neighbors: 5, minNeighbors: 3 } as const;

export const BACKOFF_DAYS = [7, 14, 28] as const; // after 1st / 2nd / 3rd+ consecutive empty result
export const STALE_DAYS = 7; // fare age above this is shown as stale
export const STAY_DAYS = { min: 3, max: 21 } as const; // used when both legs have per-day data
export const FLEX_MAX_STAY_DAYS = 45; // sanity bound for "flexible dates" combos built from monthly data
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

export const TRIPS = {
  enabled: false,            // backend half of the flag (§9)
  nightlyMax: 120,           // all saved trips together
  perTripMax: 30,            // one trip per night
  dailyUntilDays: 60,        // trips whose first departure is within 60 days: every night; else every 2nd night
  altMinNetSavingsUsd: 100, driveUsdPerHour: 25,
  alertPct: 0.10, alertUsd: 75,
} as const;
