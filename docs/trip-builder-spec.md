# Trip builder (Antipode): revised spec

Status: spec for four parallel build tasks (`duet/tb-airports`, `duet/tb-engine`, `duet/tb-watches`,
`duet/tb-ui`). Everything ships behind a trip-builder flag that is **off by default** (§9).
Audited against `main` at 2f2f2f3 and the committed `data/antipode.sqlite`; no live Travelpayouts calls.

**No estimates anywhere (Chase, Dec 13 9:53 AM ET).** Every leg of every trip shown is a real observed
fare. No estimated, half-round-trip, stitched-estimate, ground (bus, ferry, drive) or otherwise unpriced
leg is ever shown or summed. A trip that can't be fully priced from real fares is not shown at all; it only
appears in a saved trip's watch status as "waiting for a real fare on HNL → TYO". Two real one-way fares
paired into a complete trip are allowed and labeled "2 tickets" (Chase confirmed, Dec 13: both must be real
observed fares).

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
  - `explore`: spend N days (min-max) anywhere in a region. Exit city = entry city, unless a real cached
    fare exists for the hop between them (then it is a priced flight leg). No ground legs.
- **Itinerary**: a sequence of legs that starts and ends in DC, grouped into tickets. Never a lone one-way.
- **Watch**: a saved trip re-priced every night until it expires (§7).

## 2. Acceptance cases, restated precisely

1. **Hawaii then Asia.** `anchor(hawaii, arrive Jun 14 ± 2, stay 6-8)` → `explore(japan-or-nearby,
   stay 6-8)` → home. The original sentence had no Hawaii stay length; the parser requires one (default 7
   days when the user writes "a week"). Output: best complete itinerary (round trips or real one-way tickets)
   with a total, plus the top 3 alternatives, and a per-country ranking for the explore region (Japan,
   Korea, Taiwan, Vietnam, Philippines) by `rankUsd` (§5.3).
2. **Vegas wedding (May).** `event(las, eventDate, arriveDaysBefore 1, leaveDaysAfter 1, flexDays 3)`.
   Output: best round trip (or two one-ways), alternatives, and a flex grid of 4 departure dates × 5 stay lengths (§5.5).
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
                "sameExitCity": true },
    "las": { "label": "Las Vegas", "cities": ["LAS"] },
    "central-texas": { "label": "Central Texas", "cities": ["AUS", "SAT", "DFW", "HOU"], "preferred": "AUS",
      "optional": ["HOU"],
      "drive": { "SAT": { "extraDriveHours": 1.3 }, "DFW": { "extraDriveHours": 3.0 },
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

export interface TripResult {
  tripId: string; pricedAt: string; dataAsOf: string;
  best: Itinerary | null;            // null = no trip fully priced from real fares
  alternatives: Itinerary[];         // up to 3 more, all complete
  grid?: FlexGrid;                   // event trips with a single place
  region?: RegionRow[];              // explore segments
  needs: RouteNeed[];
  waitingFor: { from: CityCode; to: CityCode }[];  // legs with no real fare, for the watch status only
  notes: string[];                   // plain-language data notes for the UI (no prices in them)
}

export interface TripHistoryPoint { day: ISODate; bestTotalUsd: number | null; key: string | null }
export interface TripWatchState {
  baselineUsd: number | null; lastAlertDay: ISODate | null;
  alertBelowUsd: number | null;      // the line shown on the saved-trip sheet (§6.5)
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
- **Ticket shapes**, all ending in DC, every ticket a real cached fare: one round trip (single-place
  trips); round trip + inner one-ways; separate real one-ways ("2 tickets", confirmed by Chase);
  **two DC round trips** (DC⇄Hawaii, then DC⇄Asia; built from DC data, which exists today); via-hub
  fallback (§6.2). Do **not** reuse the estimate structures in `src/trips.ts`, `src/join.ts` or
  `src/stitched.ts` (half-RT open jaw, ground legs); see "Estimate paths found" in the PR.
- **Separate-ticket gaps** (connection risk): between two legs on different tickets,
  - times known on both: at least 3 h at the same airport domestic, 4 h if either is international,
    6 h if the airports differ within one city code;
  - any time unknown (the common case): the next leg must depart **the next calendar day or later**, and
    the transfer is shown as "self-transfer, overnight at X, hotel not included".
  Same-day separate tickets with unknown times are never built.
- **Arrival date**: `departAt + durationMin` when both exist; otherwise assume arrival on the departure
  date for flights shorter than 8 h, the next day for longer ones (eastbound Asia → DC lands same day by
  clock, so use the timestamp when present). Event rules (`arriveDaysBefore`) use the arrival date.
- **Explore entry/exit**: exit from the entry city. A different exit city only when a real cached fare
  covers the hop (a priced flight leg on its own ticket). No ground legs, no unpriced moves.
- **Airport group exit**: leave Hawaii from the arrival island, unless a real inter-island fare is cached.

Never invent a fare. A candidate with any leg lacking a real cached fare is **dropped**, not shown.
The missing legs go into `waitingFor` (and `needs`), which feed the watch status and the nightly pulls.

### 5.3 Ranking ("the fuzzy score", made explicit)

`rankUsd = totalUsd`
`+ 5 × (days the oldest leg's fare is past 7 days old, capped at 30)`
`+ 40 × (number of self-transfers)`
`+ preferUsd` if the explore country is not in `preferredCountries` (Japan wins unless another country is
more than $100 cheaper)
`+ drive cost` for an alternate airport (§5.4).
Only complete itineraries are ranked. All constants go
in `TRIPS` in `src/config.ts` so the UI and backend share them.

### 5.4 Alternate airport (case 3)

`netSavings = (preferredTotal − altTotal) − 2 × extraDriveHours × 25`
where totals already include `travelers`, and the drive cost is counted **once per party** (one car).
Show the alternate only if `netSavings ≥ TRIPS.altMinNetSavingsUsd` (default **$100**). Example: two
travellers, AUS $330 each, DFW $255 each → fares save $150, driving costs 2 × 3 × 25 = $150, net $0 → not
shown. A near miss shows only in the "why" detail ("DFW saves $150 on fares, $0 after 6 h of driving"),
never as the pick.
No guessed rental or hotel cost is added (no-estimates rule); the $25/h drive time is Chase's own rate,
applied only to decide whether to suggest the alternate, never shown as a fare.

### 5.5 Flex grid (Duet decision, Chase can overrule)

**Rows = departure dates, columns = stay length in nights.** A depart × return grid is mostly an empty
triangle on a phone, and the builder already thinks in "N days" segments. Rows: the flexed first
anchor/event's departure dates (±flex, up to 7 rows, 5 visible). Columns: the pick's nights ±2, at most 5
(Design spec 19 §19.3.6). For a trip with an explore segment the nights are that segment's; for a
single-place trip they are the nights at the place.
- Event trips (case 2): departures run `eventDate − arriveDaysBefore − flexDays` … `eventDate −
  arriveDaysBefore` (arrival date counts), and a cell whose return would fall before
  `eventDate + leaveDaysAfter` is blank. Default flex 3 → 4 rows × 5 columns.
- Each cell is the cheapest complete real-fare trip for that departure and stay (RT or "2 tickets", WAS or
  BWI, any switched-on city). No complete trip = blank cell ("—", no fill, no link). Never interpolated.
  Expect most cells blank until the nightly targeted route calls run (§6).

### 5.6 "Why this pick"

One line built from the rank components, e.g. "Cheapest complete trip; Japan beat Korea by $140",
"Two DC round trips: $180 less than the cheapest one-way pairing", "AUS: DFW was $150 cheaper on fares, $0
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
4. Anything still missing is listed in `waitingFor` and is not re-asked until the recheck window. No
   trip containing it is shown.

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
  altMinNetSavingsUsd: 100, driveUsdPerHour: 25,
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
`TripHistoryPoint` per night (table `trip_history(trip_id, day, best_total_usd, itinerary_key)`; null
total = no complete real-fare trip that night),
update `trip_watch(trip_id, baseline_usd, last_alert_day, expires_on, status)`, and write
`public/api/trips/<id>.json` as a `TripFile` (last 120 history points).

### 6.5 Alert rule (ntfy)

**Default (Duet decision, Chase can overrule): keep his rule.** Alert when the best **complete** total
falls by at least **min(10% of the baseline, $75)**. "Whichever is smaller" means the looser trigger: $75
for any trip over $750, 10% below that (a $300 Vegas trip alerts at a $30 drop). On the saved-trip sheet
this is **one editable line**, "Alert below $X", where X = baseline − min(10%, $75), drawn as Design's
dashed blue threshold line on the price chart; a stepper moves it in $25 steps. Once Chase edits it,
`alertBelowUsd` is fixed at his value and no longer ratchets. Then:
- **Baseline** = the first complete best total after saving (no alert for that). After an alert the
  baseline **ratchets down** to the alerted total, so the same drop never alerts twice. A price rise never
  raises the baseline.
- **First real price**: one alert, once, when a trip that was waiting for real fares first prices complete.
- At most **1 alert per trip per day** (`last_alert_day`, ET date), which also covers manual reruns.
- Expiry: the watch stops after the **latest possible first departure** (first segment's window end, ET).
  Status → `expired`; history stays; no more calls.
- Message (Design §19.4.1 copy, minus every "estimate" phrase): "Hawaii + Osaka dropped $84" / "Now
  $2,184 for Jun 12–21."; "Bali is under $1,500" / "Now $1,432, $212 below when you saved it.";
  "First price for Hawaii + Osaka" / "All 3 tickets priced: $2,268." Click = the trip's page. Tagged
  `trip` so it is told apart from rare-find alerts. No emoji, no urgency words.

`src/notify.ts`: `sendNtfy(n: { title: string; body: string; tags: string[]; click?: string; priority?: 1|2|3|4|5 }): Promise<boolean>`.
The topic comes only from the Actions secret `NTFY_TOPIC` (on ntfy.sh the topic name is the password);
never in the repo, a log, or `public/api`. If `duet/rare-find` lands first with a sender, reuse it and
match this signature; if tb-watches lands first, rare-find adopts this file. A missing secret logs
"ntfy not configured" and skips, never fails the nightly.

## 7. tb-ui

Files: `ui/src/tripbuilder/parse.ts`, `ui/src/tripbuilder/chips.ts`, `ui/src/tripbuilder/view.ts`, tests
next to them. **UI reference: Design's spec 19** (`design/antipode-ui/trip-builder/spec-19-trip-builder.md`
on main at 4c44580, renders tb-a…tb-e). Build what it says except where the table below overrides it.

- **Sentence → chips**: `parseSentence(text, places): { spec: Partial<TripSpec>; chips: Chip[]; unparsed: string[] }`.
  Grammar, arrow- or "then"-separated: `<place> ~<date> ±<n> [for <n> days|a week]`,
  `<n> days exploring <region>`, `<place> wedding <date> [arrive 1 day early, leave day after]`, `home`.
  Design's chip types map to segments: Anchor chip = `anchor`, and also `event` (sub-line "Arrive by
  May 14 · leave May 16+"); Free segment chip = `explore`; Home chip = implicit home. Anything not
  understood gets Design's error or ambiguous chip state (§19.1.4); never guess a date or place silently.
- **Airport tokens and choice sets** write `excludeCodes`. Home tokens DCA/IAD/BWI: a WAS fare whose
  airport is unknown is kept only while both DCA and IAD are on.
- **Data**: ad-hoc builds fetch `public/api/legs/<origin>.json` for DC and every place city and run
  `priceTrip` in the browser. Saved trips load `public/api/trips/<id>.json` (history for the sparkline
  and chart).

### 7.1 Overrides of spec 19 (Duet decisions)

| Spec 19 | Revised |
|---|---|
| §19.3.5 "Estimate · check live" tag on legs, total, grid legend, Trips header, footer, notifications, VoiceOver | **Removed everywhere** (no-estimates rule). Nothing shown is an estimate. Footer: "Fares seen in last night's pull. Check live before you book." |
| §19.3.2 per-leg price with Check live; estimate leg tags | One **ticket row per ticket** (a round trip is one row, "IAD ⇄ HNL"); price is the real ticket fare; Check live ↗ / Compare ↗ stay as plain verification links (spec-18). Hero = sum of tickets × travelers, to the dollar. |
| §19.3.8 Partial state ("No fare seen yet", hero "—") | **Removed.** A trip with any unpriced leg is not shown. Instead: "No complete trip from real fares yet" 22/28 700, body "Save it and Antipode pulls HNL → Osaka tonight." and the Save button. A saved trip in that state shows "Waiting for a real fare on HNL → OSA" in place of the price. |
| §19.3.5 "older than 24h" → estimate | Age shows only in the provenance line (spec-18 §18.7); stale fares dim as there. |
| §19.3.6 grid axes, legend tag | Rows = departure dates, columns = nights (§5.5). Legend: Cheapest, Your pick, and "Total for N travelers" when N > 1. Blank cells for date pairs with no complete real trip. |
| §19.4 Save trip at the top-right of the title block | **Sticky bottom bar** on the results sheet: chosen trip's total left, **Save trip** (compact primary) right; after saving it reads "Watching". Thumb reach, and the total and the act sit together. |
| §19.4 "Saving is one tap, no form" | Not possible without a backend: Save opens GitHub's prefilled new-file page (§6.1), Chase taps Commit. Until the nightly writes `public/api/trips/<id>.json` the chip reads "Saved · watching from tonight". Pause, Delete and threshold edits open the trip's file on GitHub. A one-tap save needs a small write endpoint (open question 4). |
| §19.7 web push permission flow | **ntfy** (§6.5), no web push in v1: web push needs a push server and a subscription store this static app does not have. Drop the "alerts off" state and the permission prompt. |
| §19.4.1 "Alert below" default "the product's call" | Default = baseline − min(10%, $75), one editable line, $25 steps (§6.5). |
| §19.3.3 savings note | Kept, with the canonical copy **"Fly from SAT instead of AUS · save $212 after 1h 20m drive"**. $N is net of the round-trip drive at $25/h; the duration shown is the one-way extra drive, rounded to 5 min. Shown only when net ≥ $100 (§5.4). |
| §19.8 "Say estimate and check live" | Say "check live" only. Add "estimate" to the banned-words list for trip builder copy. |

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
- engine: case 1 builds a complete "two DC round trips" itinerary from today's DB, shows no itinerary
  that needs HNL → TYO, and lists HNL → TYO in `waitingFor`; no leg type other than a real cached fare
  exists; case 2 grid is 4 departure rows × 5 night columns, cells filled only from real fares and blank where the return would fall before the day after the wedding; case 3 DFW example above is
  rejected at $0 net; no itinerary ever ends outside DC; no fare appears that is not in `CachedLeg[]`.
- watches: alert threshold table ($300 → $30, $750 → $75, $3,000 → $75), ratchet, one per day, expiry,
  budget never exceeds `nightlyMax` or the ledger cap, no NTFY_TOPIC → skip.
- ui: parser round-trips the three sentences, unparsed text stays visible, flag off hides everything.

## 9. Flag

- UI: `tripBuilder: false` added to `FLAGS` in `ui/src/views.ts`; `?flags=+tripBuilder` turns it on.
- Backend: `TRIPS.enabled = false` in `src/config.ts`. Off = no trip calls, no `legs`/`trips` export, no
  alerts. Chase flips one line to start watching.

## 10. Open questions for Chase

Decided by Duet, each one his to overrule: the alert default (§6.5), the flex grid axes (§5.5), Save trip
in a sticky bottom bar (§7.1), ntfy instead of web push (§7.1).

1. HOU drive time (placeholder 2.7 h) and whether HOU is on by default.
2. The $100 alternate-airport bar and the $100 "prefer Japan" margin.
3. Public trip files behind a random id vs Vercel deployment protection (§6.1).
4. One-tap Save needs a write endpoint, e.g. a Vercel function holding a GitHub token limited to this
   repo's contents. v1 uses GitHub's own pages instead.
5. Whether "a week" in Hawaii means 7 nights exactly or 6-8.
