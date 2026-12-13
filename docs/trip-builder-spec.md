# Trip builder (Antipode): revised spec

Status: spec for four parallel build tasks (`duet/tb-airports`, `duet/tb-engine`, `duet/tb-watches`,
`duet/tb-ui`). Everything ships behind a trip-builder flag that is **off by default** (§9).
Audited against `main` at 2f2f2f3 and the committed `data/antipode.sqlite`; no live Travelpayouts calls.

The goal: Chase writes one sentence, gets the cheapest **complete** trip home to DC from what is cached,
can save it, and the nightly batch keeps re-pricing it and pings him when it gets cheaper. It beats Google
Flights where Google Flights is weak: mixing separate tickets, alternate airports with the drive priced in,
"Japan or nearby" instead of one city, and watching a whole multi-stop trip instead of one route.

## 0. Data reality (measured on the committed snapshot, Dec 13)

These facts drive several rules below. Re-measure before relying on them.

- `fares` holds 3,607 rows. Every row starts or ends in DC (WAS/BWI). There are **zero** fares from HNL,
  OGG, KOA or LIH to anywhere, so case 1's Hawaii → Asia leg has no data until the nightly pulls it (§6).
- A route usually has **1-2 cached dates per month**. WAS→LAS in May 2027 has exactly one departure date
  (May 1, RT May 1-4 $442, OW $220). A flex grid filled from the cache alone will be mostly empty.
- Domestic fares (LAS, AUS, SAT, DFW, HOU, HNL) are in SQLite, but `src/export.ts` drops
  `DOMESTIC_COUNTRIES`, so **nothing domestic reaches `public/api`**. The browser cannot price cases 1-3
  from today's static files.
- Travelpayouts uses city codes: HOU covers IAH and HOU (no IAH city rows exist), TYO covers NRT/HND,
  SEL covers ICN/GMP. KOA, LIH, OGG are their own cities.
- Prices are per traveller (one adult). No arrival times for most rows: `depart_at` and `duration_to_min`
  exist only on some `out_seed` rows.
- No ntfy sender exists on `main`. The branches `duet/rare-find`, `duet/complete-trips` and
  `duet/coverage` are not on the remote yet.

## 1. Concepts

- **Place**: an airport group (`hawaii` = HNL, OGG, KOA, LIH), a region (`japan-or-nearby`), or explicit
  city codes. Groups and regions live in one data file owned by tb-airports (§3).
- **Segment**, in trip order. Home (DC = WAS + BWI) is implicit at both ends and never a segment.
  - `anchor`: be in a place, arriving on a date ± flex days, for a stay of N days (min-max).
  - `event`: be in a place for an event date: arrive at least `arriveDaysBefore` days before (by arrival
    date), leave at least `leaveDaysAfter` days after, each side with `flexDays` of slack. Vegas and Texas
    weddings are `event`s, not anchors, because the wedding date is not a flight date.
  - `explore`: spend N days (min-max) anywhere in a region; entry and exit city may differ within one
    country (ground between them, priced as an estimate with `groundCost` from `src/trips.ts`).
- **Itinerary**: a sequence of legs that starts and ends in DC, grouped into tickets. Never a lone one-way.
- **Watch**: a saved trip re-priced every night until it expires (§7).

## 2. Acceptance cases, restated precisely

1. **Hawaii then Asia.** `anchor(hawaii, arrive Jun 14 ± 2, stay 6-8)` → `explore(japan-or-nearby,
   stay 6-8)` → home. The original sentence had no Hawaii stay length; the parser requires one (default 7
   days when the user writes "a week"). Output: best complete itinerary (multi-city or separate tickets)
   with a total, plus the top 3 alternatives, and a per-country ranking for the explore region (Japan,
   Korea, Taiwan, Vietnam, Philippines) by `rankUsd` (§5.3).
2. **Vegas wedding (May).** `event(las, eventDate, arriveDaysBefore 1, leaveDaysAfter 1, flexDays 3)`.
   Output: best round trip (or two one-ways), alternatives, and a **4 × 4 flex grid** (§5.5).
3. **Central Texas wedding.** `event(central-texas, eventDate, arriveDaysBefore 1, leaveDaysAfter 1,
   flexDays 2)` where the group is AUS (preferred), SAT, DFW, HOU (HOU optional, off by default). An
   alternate airport is suggested only when it clears the net-savings rule (§5.4).

## 3. tb-airports: places data and lookup

Files: `data/trip-places.json`, `src/tripbuilder/places.ts`, tests in `test/tb-places.test.ts`.

```jsonc
// data/trip-places.json
{
  "version": 1,
  "groups": {
    "hawaii": { "label": "Hawaii", "cities": ["HNL", "OGG", "KOA", "LIH"], "preferred": "HNL",
                "intraNote": "Inter-island flights not included" },
    "las": { "label": "Las Vegas", "cities": ["LAS"] },
    "central-texas": { "label": "Central Texas", "cities": ["AUS", "SAT", "DFW", "HOU"], "preferred": "AUS",
      "optional": ["HOU"],
      "ground": { "SAT": { "extraDriveHours": 1.3 }, "DFW": { "extraDriveHours": 3.0 },
                  "HOU": { "extraDriveHours": 2.7 } } }
  },
  "regions": {
    "japan-or-nearby": { "label": "Japan or nearby", "countries": ["JP", "KR", "TW", "VN", "PH"],
                         "preferredCountries": ["JP"], "preferUsd": 100, "maxCitiesPerCountry": 4 }
  },
  "aliases": { "hawaii": "hawaii", "vegas": "las", "las vegas": "las", "austin": "central-texas",
               "central texas": "central-texas", "japan or nearby": "japan-or-nearby" }
}
```

Rules:
- A region is an explicit **country list**, never a radius in v1. A radius pulls in China, Russia and
  Guam ("nearby" to Tokyo by km) that nobody meant. Cities per country come from
  `data/commercial-airports.json` (already ranked), first `maxCitiesPerCountry` (JP → OSA, NGO, TYO, SPK).
  Add a hand override list per region if the ranking picks the wrong cities (KR should be SEL, PUS, CJU).
- `extraDriveHours` is **one-way, relative to the preferred airport**, measured to the event area.
  Defaults above come from Chase's numbers (SAT 1.3 h, DFW 3 h); HOU 2.7 h is a placeholder to confirm.
- Each place id resolves to Travelpayouts **city codes** (HOU, not IAH).

```ts
// src/tripbuilder/places.ts (tb-airports)
export function loadPlaces(): PlaceIndex;                 // reads data/trip-places.json + commercial-airports
export function resolvePlace(p: PlaceRef, idx: PlaceIndex): ResolvedPlace;
export function matchPlaceText(text: string, idx: PlaceIndex): PlaceRef | null; // used by the UI parser
```

## 4. Shared types (the contract between all four tasks)

`src/tripbuilder/types.ts`. **Owned by tb-engine.** Every branch adds this file byte-for-byte as written
here, so the four parallel branches merge without conflict. Changes after that go through tb-engine.

```ts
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
  watch: boolean;        // true = re-price nightly and alert
  createdOn: ISODate;
}

export interface ResolvedPlace {
  ref: PlaceRef; label: string;
  cities: { city: CityCode; country: Country; preferred: boolean;
            extraDriveHours: number; rentalDeltaUsd: number; extraNights: number }[];
  preferredCountries: Country[]; preferUsd: number; intraNote?: string;
}
export interface PlaceIndex { resolve(p: PlaceRef): ResolvedPlace; label(p: PlaceRef): string }

/** One cached fare as the engine sees it (from SQLite in Node, from public/api/legs in the browser). */
export interface CachedLeg {
  from: CityCode; to: CityCode; fromAirport?: string; toAirport?: string;
  depart: ISODate; return: ISODate | null;  // null = one-way
  departAt?: string; durationMin?: number;  // only when the source had them
  priceUsd: number; airline: string; stops: number;
  foundAt: string; seenDaysAgo: number; link?: string;
}
export interface LegSource {
  oneWay(from: CityCode, to: CityCode, departFrom: ISODate, departTo: ISODate): CachedLeg[];
  roundTrip(from: CityCode, to: CityCode, departFrom: ISODate, departTo: ISODate,
            returnFrom: ISODate, returnTo: ISODate): CachedLeg[];
  covers(from: CityCode): boolean;   // false = this origin was never pulled (gap, not "no flights")
}

export type LegStatus = "priced" | "estimate" | "gap";
export interface PricedLeg {
  from: CityCode; to: CityCode; depart: ISODate | null;  // null only on a gap leg with no date
  mode: "flight" | "ground";
  status: LegStatus;
  priceUsd: number | null;          // per traveller; null on a gap
  ticket: number;                    // index into Itinerary.tickets
  fare?: CachedLeg;                  // the cached fare behind a priced leg
  checkLiveUrl: string;              // Google Flights for exactly this leg and date
  note?: string;                     // "inter-island not included", "by ground ~4 h"
}
export interface Ticket { kind: "round-trip" | "one-way" | "ground"; legs: number[]; priceUsd: number | null }
export interface SelfTransfer { at: CityCode; afterLeg: number; overnight: boolean; note: string }

export interface Itinerary {
  key: string;                       // stable hash of legs (cities + dates + ticket split)
  legs: PricedLeg[]; tickets: Ticket[];
  totalUsd: number | null;           // x travelers; null when any leg is a gap
  pricedPartUsd: number;             // sum of priced legs, shown as "from $X + 1 leg to check live"
  complete: boolean;                 // no gap legs
  estimate: boolean;                 // any estimate leg, or 2+ tickets (separate searches)
  selfTransfers: SelfTransfer[];
  rankUsd: number;                   // §5.3
  why: string;                       // one line, §5.6
  savingsNote?: string;              // alternate airport or region country beat the preferred one
  googleFlightsUrl: string;          // multi-city link via gfMultiCity() in src/trips.ts
}

export interface FlexCell { out: ISODate; back: ISODate; totalUsd: number | null; key?: string; checkLiveUrl: string }
export interface FlexGrid { outDates: ISODate[]; backDates: ISODate[]; cells: FlexCell[][] } // [out][back]

export interface RegionRow { country: Country; bestTotalUsd: number | null; rankUsd: number; key?: string }

export interface RouteNeed {       // what the engine wished it had; tb-watches turns these into calls
  from: CityCode; to: CityCode | null;  // null = origin sweep (all destinations)
  oneWay: boolean; months: string[];     // YYYY-MM
  reason: "anchor" | "explore" | "home" | "via-hub";
}

export interface TripResult {
  tripId: string; pricedAt: string; dataAsOf: string;
  best: Itinerary | null;            // best COMPLETE itinerary; null if none
  alternatives: Itinerary[];         // up to 3 more, complete first, then incomplete
  grid?: FlexGrid;                   // event trips with a single place
  region?: RegionRow[];              // explore segments
  needs: RouteNeed[];
  notes: string[];                   // plain-language data notes for the UI
}

export interface TripHistoryPoint { day: ISODate; bestTotalUsd: number | null; key: string | null; complete: boolean }
export interface TripWatchState {
  baselineUsd: number | null; lastAlertDay: ISODate | null;
  expiresOn: ISODate; status: "active" | "expired" | "paused";
}
export interface TripFile { spec: TripSpec; result: TripResult; history: TripHistoryPoint[]; watch: TripWatchState }
```

## 5. tb-engine: pricing

Files: `src/tripbuilder/types.ts`, `src/tripbuilder/engine.ts`, `src/tripbuilder/legs.ts`, export of
`public/api/legs/<CITY>.json`, tests in `test/tb-engine.test.ts`.

```ts
export function priceTrip(spec: TripSpec, legs: LegSource, places: PlaceIndex, today: ISODate): TripResult;
export function routeNeeds(spec: TripSpec, places: PlaceIndex, legs: LegSource, today: ISODate): RouteNeed[];
export function sqliteLegSource(db: DB, today: ISODate): Promise<LegSource>;  // Node, applies src/rejects.ts
export function staticLegSource(fetchJson: (path: string) => Promise<unknown>, origins: CityCode[]): Promise<LegSource>;
```

The engine is pure TypeScript with no Node imports in `engine.ts`, so the UI bundles it and runs the same
code in the browser.

### 5.1 Leg export (fixes "browser has no domestic data")

`public/api/legs/<FROM>.json` = every non-rejected cached fare from that city code, **domestic included**,
departure today or later, `foundAt` within the existing retention window, as `CachedLeg[]`. One file per
origin keeps each small (3,607 fares in the whole DB today). Written by the nightly
export next to the existing files; not used by the globe. If any file passes 500 KB, split by month.

### 5.2 Building candidates

For each segment, expand dates within its windows, cities within its place, and tickets:
- **Ticket shapes**, all ending in DC: one round trip (single-place trips); round trip + inner one-ways;
  open jaw; separate one-ways; **two DC round trips** (DC⇄Hawaii, then DC⇄Asia; always a complete
  candidate built from DC data, which exists today); via-hub fallback (§6.2). Reuse the structure
  semantics of `src/trips.ts` (`estimate` on half-RT sums, two separate searches, or ground cost).
- **Separate-ticket gaps** (connection risk): between two legs on different tickets,
  - times known on both: at least 3 h at the same airport domestic, 4 h if either is international,
    6 h if the airports differ within one city code;
  - any time unknown (the common case): the next leg must depart **the next calendar day or later**, and
    the transfer is shown as "self-transfer, overnight at X, hotel not included".
  Same-day separate tickets with unknown times are never built.
- **Arrival date**: `departAt + durationMin` when both exist; otherwise assume arrival on the departure
  date for flights shorter than 8 h, the next day for longer ones (eastbound Asia → DC lands same day by
  clock, so use the timestamp when present). Event rules (`arriveDaysBefore`) use the arrival date.
- **Explore entry/exit**: exit city may differ from entry within the same country (`connectedByLand` from
  `src/landmass.ts`); the move is a ground leg priced with `groundCost`, status `estimate`. Cross-country
  moves inside the region are not built in v1.
- **Airport group exit**: leaving Hawaii from a different island than the arrival island is allowed; the
  leg carries the group's `intraNote` ("Inter-island flights not included").

Never invent a fare. A needed leg with no cached fare becomes a **gap leg** (`status: "gap"`,
`priceUsd: null`, Google Flights link). Gap itineraries rank after every complete one and show
"from $X + 1 leg to check live".

### 5.3 Ranking ("the fuzzy score", made explicit)

`rankUsd = totalUsd`
`+ 0.10 × (sum of estimate legs)` (an estimate can move)
`+ 5 × (days the oldest leg's fare is past 7 days old, capped at 30)`
`+ 40 × (number of self-transfers)`
`+ preferUsd` if the explore country is not in `preferredCountries` (Japan wins unless another country is
more than $100 cheaper)
`+ drive cost` for an alternate airport (§5.4).
Incomplete itineraries: `rankUsd = Infinity`, ordered among themselves by `pricedPartUsd`. All constants go
in `TRIPS` in `src/config.ts` so the UI and backend share them.

### 5.4 Alternate airport (case 3)

`netSavings = (preferredTotal − altTotal) − 2 × extraDriveHours × 25 − rentalDeltaUsd − extraNights × 150`
where totals already include `travelers`, and the drive cost is counted **once per party** (one car).
Show the alternate only if `netSavings ≥ TRIPS.altMinNetSavingsUsd` (default **$100**). Example: two
travellers, AUS $330 each, DFW $255 each → fares save $150, driving costs 2 × 3 × 25 = $150, net $0 → not
shown. A near miss shows only in the "why" detail ("DFW saves $150 on fares, $0 after 6 h of driving"),
never as the pick.
`rentalDeltaUsd` and `extraNights` default 0 and live in `trip-places.json`.

### 5.5 Flex grid (case 2)

Rows: outbound date, `eventDate − arriveDaysBefore − flexDays` … `eventDate − arriveDaysBefore`
(latest arrival day last). Columns: return date, `eventDate + leaveDaysAfter` … `+ flexDays`.
Default `flexDays 3` → **4 × 4**. Each cell is the cheapest complete trip for that date pair (RT or two
one-ways, WAS or BWI, any city in the group). An empty cell shows "no cached fare" and a Google Flights
link for that exact pair. Cells are never interpolated. Expect most cells empty until the nightly targeted
route calls run (§6).

### 5.6 "Why this pick"

One line built from the rank components, e.g. "Cheapest complete trip; Japan beat Korea by $140",
"Two separate round trips from DC: $180 less than one multi-city", "AUS: DFW was $150 cheaper on fares, $0
after 6 h of driving". Template strings live in the engine so UI and alerts say the same thing.

## 6. tb-watches: saved trips, nightly pulls, history, alerts

Files: `trips/*.json` (saved specs), `src/tripbuilder/watch.ts`, `src/tripbuilder/plan.ts`,
`src/notify.ts`, `migrations/0004_trip_watch.sql`, `public/api/trips/<id>.json`, wiring in
`scripts/export-snapshot.ts`, tests in `test/tb-watch.test.ts`.

### 6.1 Where saved trips live

The site is static and the repo is the only store the nightly can read. A saved trip is
**`trips/<id>.json` on `main`** containing one `TripSpec`. The UI cannot write to GitHub without a token
(and must never hold one), so "Save & watch" opens GitHub's own new-file page with the file prefilled:
`https://github.com/chasewallace/fare-globe/new/main?filename=trips/<id>.json&value=<url-encoded JSON>`.
Chase commits it with his own GitHub sign-in. A "Copy JSON" button is the fallback. Pause = set
`"watch": false` in the file; delete = delete the file. Browser storage keeps only a list of trip ids for
display, never the source of truth. The nightly validates every file and skips (and reports) bad ones.

Privacy: `public/api/trips/<id>.json` is served by the public site. The random id keeps it unlisted, and
there is **no public index file**; the UI finds trips from its local id list or "Add by id". If Chase wants
cross-device listing, Vercel deployment protection is the cleaner fix than a public index (his call).

### 6.2 How the nightly learns which routes to pull

`routeNeeds(spec)` lists what the engine lacked. The planner turns needs into calls, cheapest first:
1. **Origin sweep**: `prices_for_dates`, origin = HNL (etc.), no destination, `one_way=true`, one call per
   month in the window. One call returns every cached destination from that origin, so the whole region
   comes back at once.
2. **Targeted routes**: `prices_for_dates` origin + destination city, no `departure_at` (all dates in one
   call), for region cities and grid routes the sweep did not return. Region → DC inbound legs reuse
   existing combo `in_route` cells when fresh.
3. **Via-hub fallback** (only when 1-2 returned nothing for an anchor → region hop): origin sweeps from
   LAX, SFO, SEA for the same months, and HNL → hub one-ways. The engine then builds
   HNL → hub → region on separate tickets with the overnight rule (§5.2).
4. Anything still missing stays a gap leg in the result; it is not re-asked until the recheck window.

Cells are recorded in `search_cells` with `kind='trip'` and the same recheck rule (3 days after rows,
10 after empty).

### 6.3 Budget (850 a night, hard cap 900)

New phase order: sweep (phase 1, ≤ 250 with combo legs) → **trips** → fill (rest). New constants in
`src/config.ts`:

```ts
export const TRIPS = {
  enabled: false,            // backend half of the flag (§9)
  nightlyMax: 120,           // all saved trips together
  perTripMax: 30,            // one trip per night
  dailyUntilDays: 60,        // trips whose first departure is within 60 days: every night; else every 2nd night
  altMinNetSavingsUsd: 100, driveUsdPerHour: 25, extraNightUsd: 150,
  alertPct: 0.10, alertUsd: 75,
} as const;
```

The 120 comes out of fill, whose measured yield is low (29 of 689 cells returned fares on Dec 13).
Case 1 costs about 2 sweeps + 15 targeted + 6 via-hub = ~23 calls on night one and far fewer after,
because rechecks wait 3-10 days. All calls go through `call_ledger`, so the 900 hard cap holds. The
`duet/coverage` planner must accept the smaller fill budget as an input (`fillBudget = 850 − phase1 −
tripsUsed`) rather than computing it; whichever branch lands second rebases onto that one line in
`scripts/export-snapshot.ts`.

### 6.4 Re-pricing and history

After the fares phase, for each active trip: `priceTrip` with the SQLite leg source, append one
`TripHistoryPoint` per night (table `trip_history(trip_id, day, best_total_usd, itinerary_key, complete)`),
update `trip_watch(trip_id, baseline_usd, last_alert_day, expires_on, status)`, and write
`public/api/trips/<id>.json` as a `TripFile` (last 120 history points).

### 6.5 Alert rule (ntfy)

Stated plainly: alert when the best **complete** total falls by at least **min(10% of the baseline,
$75)**. "Whichever is smaller" means the looser trigger: $75 for any trip over $750, 10% below that
(a $300 Vegas trip alerts at a $30 drop). Then:
- **Baseline** = the first complete best total after saving (no alert for that). After an alert the
  baseline **ratchets down** to the alerted total, so the same drop never alerts twice. A price rise never
  raises the baseline.
- **Became complete**: one alert, once, when a trip that had gaps first prices complete.
- At most **1 alert per trip per day** (`last_alert_day`, ET date), which also covers manual reruns.
- Expiry: the watch stops after the **latest possible first departure** (first segment's window end, ET).
  Status → `expired`; history stays; no more calls.
- Message: title "Antipode trip: <label> $<total> (−$<drop>)", body = the `why` line, click = the trip's
  page. Estimate totals say "estimate · check live" in the body. Tagged `trip` so it is told apart from
  rare-find alerts.

`src/notify.ts`: `sendNtfy(n: { title: string; body: string; tags: string[]; click?: string; priority?: 1|2|3|4|5 }): Promise<boolean>`.
The topic comes only from the Actions secret `NTFY_TOPIC` (on ntfy.sh the topic name is the password);
never in the repo, a log, or `public/api`. If `duet/rare-find` lands first with a sender, reuse it and
match this signature; if tb-watches lands first, rare-find adopts this file. A missing secret logs
"ntfy not configured" and skips, never fails the nightly.

## 7. tb-ui

Files: `ui/src/tripbuilder/parse.ts`, `ui/src/tripbuilder/chips.ts`, `ui/src/tripbuilder/view.ts`, tests
next to them. Visual direction comes later from Fare Globe Design; v1 reuses existing styles.

- **Sentence → chips**: `parseSentence(text, places): { spec: Partial<TripSpec>; chips: Chip[]; unparsed: string[] }`.
  Grammar, arrow- or "then"-separated: `<place> ~<date> ±<n> [for <n> days|a week]`,
  `<n> days exploring <region>`, `<place> wedding <date> [arrive 1 day early, leave day after]`, `home`.
  Anything not understood stays visible as an `unparsed` chip; never guess a date or place silently.
  Each chip edits one field: place, date, ± flex, stay, travelers.
- **Results**: the existing timeline sheet (legs, dates, per-leg price or "no cached fare · check live",
  ticket brackets, self-transfer lines, total). Estimate totals are labeled "estimate", never styled like a
  real fare. Then the top 3 alternatives, the region ranking, the flex grid for event trips, the one-line
  "why", and the savings note when an alternate airport or country wins.
- **Data**: ad-hoc builds fetch `public/api/legs/<origin>.json` for DC and every place city and run
  `priceTrip` in the browser. When `covers(origin)` is false (HNL tonight), the gap legs say
  "Not pulled yet. Save & watch adds this route to tonight's batch." Saved trips load
  `public/api/trips/<id>.json` and show the price history sparkline.
- **Save & watch**: the GitHub new-file link and Copy JSON (§6.1).

## 8. Build split and order

| Task | Owns | Depends on |
|---|---|---|
| tb-airports | `data/trip-places.json`, `places.ts` | types file |
| tb-engine | `types.ts`, `engine.ts`, `legs.ts`, legs export, `TRIPS` ranking constants | types, places via `PlaceIndex` (stub in tests) |
| tb-watches | `trips/`, `plan.ts`, `watch.ts`, `notify.ts`, migration 0004, nightly wiring, `TRIPS` budget/alert constants | engine API (stub until merged) |
| tb-ui | parser, chips, view, flag | engine API, places JSON |

All four start from `main` and add `src/tripbuilder/types.ts` exactly as §4. `TRIPS` in `src/config.ts`
is added once, in full as §6.3, by every branch that needs it (identical text merges cleanly). Suggested
merge order: airports → engine → watches → ui. Each branch ships tests for its own acceptance points:
- engine: case 1 builds a complete "two DC round trips" itinerary from today's DB and a gap itinerary
  for HNL → TYO; case 2 grid is 4 × 4 with exactly the cached cells filled; case 3 DFW example above is
  rejected at $0 net; no itinerary ever ends outside DC; no fare appears that is not in `CachedLeg[]`.
- watches: alert threshold table ($300 → $30, $750 → $75, $3,000 → $75), ratchet, one per day, expiry,
  budget never exceeds `nightlyMax` or the ledger cap, no NTFY_TOPIC → skip.
- ui: parser round-trips the three sentences, unparsed text stays visible, flag off hides everything.

## 9. Flag

- UI: `tripBuilder: false` added to `FLAGS` in `ui/src/views.ts`; `?flags=+tripBuilder` turns it on.
- Backend: `TRIPS.enabled = false` in `src/config.ts`. Off = no trip calls, no `legs`/`trips` export, no
  alerts. Chase flips one line to start watching.

## 10. Open questions for Chase

1. HOU drive time (placeholder 2.7 h) and whether HOU is on by default.
2. The $100 alternate-airport bar, the $100 "prefer Japan" margin and the $150 extra-night cost.
3. Public trip files behind a random id vs Vercel deployment protection (§6.1).
4. Whether "a week" in Hawaii is 7 nights exactly or 6-8.
