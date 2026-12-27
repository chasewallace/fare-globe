# Fare Globe API contract (v1)

Worker serves static UI + JSON. All prices USD, indicative. Every response has `asOf` (ISO time of last pull).
Fare object: `{ price: number, depart: "YYYY-MM-DD", return: "YYYY-MM-DD"|null, oneWay: bool, originAirport: "IAD", destAirport: "LIS", destCity: "LIS", destCityName, countryCode: "PT", airline: "TP", stops: 0, market: "us", seenAt: ISO, seenDaysAgo: number, stale: bool, fit?: 0|1|2, changes?: [string, string][][] }`. See "Release 2" below for the ages, the order and the links.

**Every price is a complete trip from DC back to DC (Dec 13, see "Complete trips" below), from real observed fares only. Nothing is estimated.**

- `GET /api/globe?from=YYYY-MM&to=YYYY-MM` -> `{ asOf, countries: { [cc]: { cheapestTrip: Fare|null, noWayHome?: true } } }` (every ISO country present; null = grey, no complete trip). International only.
- `GET /api/cheapest?from&to&limit=50` -> `{ asOf, fares: Fare[] }` the cheapest complete trip per country, sorted.
- `GET /api/country/:cc?from&to` -> `{ asOf, country: { cc, name }, cheapestTrip: Fare|null, noWayHome?: true, fares: Fare[] (one complete trip per city), facts: { capital, population, currency, languages, flagEmoji, summary, wikiUrl } }` (facts cached server-side from REST Countries/Wikipedia).
UI must show "indicative, as of <asOf>" and "seen N days ago" on every price; stale fares greyed. Date filter falls back to month granularity. There is no `/api/combos` any more (Dec 13: no ground legs, no estimates).

## Complete trips (Dec 13, Chase; replaces combos, trip types and the one-way toggle)
Every price the app shows (globe colors, the Anywhere list, country cards, date views, rare-find alerts) is the cost of a WHOLE trip that starts and ends in DC (DCA, IAD, BWI or the WAS city code), built only from real observed fares (Chase, 9:53 AM: "NO ESTIMATES ANYWHERE"). A trip that can't be fully priced from real fares is not shown.
- `cheapestTrip: Fare|null` is the field the UI uses everywhere (globe.json, globe/YYYY-MM.json, country/CC.json; cheapest.json `fares` is one per country). Its `price` is the trip total, `depart` the first flight, `return` the day the trip leaves for home, `oneWay` is always false.
- `trip: { kind: "round-trip"|"two-one-ways", pieces: Fare[], googleFlightsUrl }` on every complete trip. `round-trip`: one real round-trip ticket (one piece). `two-one-ways` ("2 tickets"): a real one-way out plus a real one-way home from the same city, leaving 3-21 days after the outbound arrives (`STAY_DAYS`, issue #11); price = the sum, pieces listed in order, and the UI shows "2 tickets · $107 + $230" with a check button per ticket. Switch the pairs off with `COMPLETE_TRIPS.oneWayPairs` in `src/config.ts` (round trips only).
- Open jaws and loops are not offered: the leg between the two cities (bus, ferry or half of a round trip) has no real price.
- `noWayHome: true` when a one-way out was seen but no way home: the country is grey with no price, is not listed, and its card says "One-way out found, no way home yet". A bare one-way is never a destination's price.
- Removed: `cheapest`, `cheapestRoundTrip`, `cheapestOneWay` (no longer written; the UI reads them only from older snapshots, round trips only), `estimate`, `/api/combos` and `combos/CC.json`, `options` with estimate/ground structures, `stitched`, `reachable`, `positioning`, and the Round trip / One way toggle (`?trip` is dropped from the URL).
- Code: `src/complete.ts` (candidates, weak rule), `src/export.ts`, `ui/src/shown.ts`. Acceptance tests on the real snapshot: `test/complete-trips.test.ts`.

## Optional fields (v1 additions, Dec 12–13)
All of these are optional. The backend may omit any of them; the UI then shows nothing in its place. Shapes below are what the UI (ui/src/types.ts) and fixtures (ui/fixtures) assume.

Fare, optional:
- `link: string` path for Aviasales, appended to `https://www.aviasales.com` for the primary "Check live" button (antipode-v1). Must start with `/`.
- `gate: string` seller shown in the provenance line (e.g. "Kiwi.com").
- `onlyFareSeen: bool` true when this is the only fare seen for that destination and range.
- `unusual: bool` soft flag, shown as "unusually cheap, check live". Never hides the fare.
- `layovers: { airport: "KEF", city: "Reykjavik", hours: number }[]` per layover, outbound then return.
- `pctBelowUsual: number` percent below the usual price. Send only when the deal rule holds (the UI shows Deal only when this is present and > 0).
- `rareFind: bool`, `verified: bool` rare find from the backend; the UI labels it "Unverified" until `verified` is true.
- `km: number` haversine km from the destination airport to the antipode (38.907S, 102.963E). The UI computes it from the airport when absent.

Option (city rows in /api/country), optional: `options: Option[]` compares a city's real round trip with its real "2 tickets" pair when both exist. Option: `{ structure: "round-trip"|"two-one-ways", label, total, legs: Fare[], googleFlightsUrl }`.

### Thresholds the UI applies (product decisions, Dec 13)
- A layover of 8–23 h in a third country is a "day stop"; 24 h or more is a "stopover". Tag priority: Deal > Rare find > Day stop/Stopover > Unverified, at most 2 per list row.
- "Free stopover possible" comes from the static table ui/data/stopover-programs.json, matched on airline and a connecting hub.
- Visa badges are for US passports, from the static file ui/data/countries-ref.json. Best months come from the same file. Every entry carries a source URL and a checkedOn date; anything unsourced is "unknown".
- "Cheap, not visited" = the cheapest 25% of the current per-country fares. Visited is kept on the device; export format `{ version, exportedAt, visited: [{ iso2, visitedOn? }] }`; import merges by default.
- Superseded by Release 2 (below): a price over 7 days old, or undated, is not shown anywhere.

## Trip types (Dec 13, superseded)
Replaced the same day by Complete trips above: there is one price per country (the complete trip), no Round trip / One way toggle and no "one-way" label. Every country with a complete trip is on the globe and in the Anywhere list, with no row cap (`ui/src/selection.ts`, tested on the real globe.json in `ui/src/selection.test.ts`).

## Weak prices (Dec 13)
Fare, optional: `weak: true` on a country's complete trip when its pieces all come from a single search day (one itinerary for that country and trip type; re-reading the same cached quote on later nights is not a new observation) AND its total is >= 40% above the median of the complete-trip totals of the 5 nearest countries with a fare (needs >= 3). A single observation alone is not weak. Set wherever that fare object appears (`cheapest*`, country rows). The UI shows a small muted "limited data" tag; the fare is never hidden. Rule and constants: `weakCountries` in `src/complete.ts` (same rule as `src/coverage.ts`), `WEAK` in `src/config.ts`.

## Coverage (Dec 13)
`globe.json` has `coverage: { countriesWithCommercialAirport, withAnyFare, withRoundTrip, withOneWay, weak, basis, withCompleteTrip, weakTrips }`. The denominator is the countries on the globe with at least one commercial airport (226), not all 242: many globe entries are territories with no scheduled service. The list is `data/commercial-airports.json`, built by `scripts/build-commercial.ts` from Travelpayouts' static airports.json (`iata_type == "airport"` and `flightable`); details in docs/search-plan.md. The Country index shows "Complete trips for N of 226 countries with an airport" (`withCompleteTrip`).

## Ground legs (Dec 13, removed)
No price includes a ground leg any more (no real price for a bus or ferry). The landmass table and land-path check (`src/landmass.ts`, `src/water.ts`, `GROUND` in `src/config.ts`) remain only for the pull planner's city pairs (`src/pairs.ts`); they never join cities across water (Manila -> Okinawa is not a pair). `combos/CC.json`, `allFlight`, `savings` and `applyGroundRule` are gone.

## Dates (Dec 13)
`GET /api/dates/YYYY-MM` (static file `public/api/dates/YYYY-MM.json`, served by the existing `/api/(.*)` rewrite), one per departure month for the next 12 months:
`{ generatedAt, month, countries: { CC: [{ origin, dest, depart, return, type: "rt", kind: "round-trip"|"two-one-ways", pieces?: [{ origin, dest, depart, return, price }], price, seenAt, deepLink }] }, names: { [code]: cityName } }`
- Built from fares already in SQLite (no extra API calls). Travelpayouts' specific depart/return dates are kept, not rolled up to a month.
- Per country: the cheapest complete trip per departure week (Monday-start, UTC). Every row is a whole trip with a return date (`type` is always "rt"; "ow" rows are no longer written); `pieces` lists the two tickets of a "2 tickets" trip. Rows sorted by depart.
- `origin` / `dest` are airports when known. `seenAt` is when the fare was found (the oldest piece of a 2-ticket trip). `deepLink` is the Aviasales search for a round trip with a link, else a Google Flights search (multi-city for 2 tickets). `names` (an addition to the requested shape) gives the city name for each `dest`.
- Window (Dec 13): a fourth option, Exact / ±3 days / Month / **Window**. In Window the fields read From / To: a complete trip matches when it departs on or after From and leaves for home on or before To. URL `flex=window` with `d` = From, `r` = To. Matching uses the stored rows (cheapest complete trip per departure week), so a cheaper itinerary that isn't its week's cheapest is not seen. Acceptance test on the real snapshot: `ui/src/window.test.ts` (Mar 20 - Apr 5, 2027).
- UI (client-side matching only, `ui/src/dates.ts`): the Dates tab is a sheet with native Depart and Return date fields  and Exact / ±3 days / Whole month (default ±3 days). A trip matches when its depart date is in the window and, when a return date is set, its return is too; Whole month matches any depart in that month with any return. A trip must have a return date to match. Each country shows its cheapest matching fare on the normal color scale; a country with fares but none in the window is grey and its card says "Nothing these dates, cheapest in <Month>: $X". A chip under the header shows the selection ("Jan 12–19, ±3d") with an × that clears it. The filter applies to Anywhere, Country and the globe at once and lives in the URL (`?d=2027-01-12&r=2027-01-19&flex=3`, `flex` = `0` | `3` | `month`). With no dates set, everything works as before. The old month-range picker (and `globe/YYYY-MM.json` range merging in the UI) is no longer used by the Dates tab; the month files are still written.

## Antipode progress (Dec 13, behind `FLAGS.antipodeProgress`, off by default)
`GET /api/antipode` (static file `public/api/antipode.json`), written by the nightly export (`src/antipode-progress.ts`):
`{ generatedAt, asOf, antipode: {lat, lng}, halfEarthKm, tieKm, rule, closest: (Fare & { km })|null, trips, record: { km, price, origin, destCity, destAirport?, depart?, return?, reachedOn, destCityName }|null }`
- `closest`: the cheapest complete round trip that gets closest to the antipode. Complete = a whole trip from DCA/IAD/BWI/WAS back to DC priced from real observed fares, the same candidates as "Complete trips" (`src/complete.ts`): a round-trip ticket or "2 tickets" (`trip.kind`, `trip.pieces`). No estimates, no bare one-ways. For 2 tickets, `km` is measured at the city the outbound flies to. `km` = great-circle km from the destination airport to the antipode (the same point, airport table and formula as the cards, `ui/src/antipode.ts`). Tie rule (`ui/src/progress/rule.ts`, shared by export and UI): closest wins; trips within `tieKm` (25 km) of the closest are tied, then the cheapest, then the earliest departure. No price cap.
- `record`: best-so-far, the closest any complete trip has got and the first UTC day it was seen. Replaced only by a trip more than `tieKm` closer. Kept in SQLite `antipode_record` (never pruned; `migrations/0004_antipode_record.sql`), seeded from `price_history` (city-level, so `destAirport`/dates may be absent) and the fares table.
- UI (`ui/src/progress/`): a block at the top of the antipode card: a meter from DC (0 km) to the antipode (`halfEarthKm`, ~20,015 km) with a tick at the record, the trip with Check live / Compare, and a "Best so far" line. Without the file (older snapshot) the trip is picked from fares the card already loaded with the same rule, and the record line says it starts with the next nightly run. Turn on with `?flags=antipodeProgress`.

## Date grid (Dec 13, behind `FLAGS.dateGrid`, off by default)
`GET /api/grid/CC.json` (static file `public/api/grid/CC.json`), one per destination country that has at least one complete trip:
`{ generatedAt, country, cells: [depart, return, price, seenDay, dest, origin, pieces?][], names: { [code]: cityName } }`, `pieces` = `[[origin, dest, depart, price], [origin, dest, depart, price]]` on "2 tickets" cells only
- Built from fares already in SQLite (no extra API calls) by `src/date-grid.ts`, written by the nightly export and, on its own, by `npx tsx scripts/export-grid.ts` (offline, works on a copy of the database, touches nothing else in `public/api`).
- One cell per distinct (depart, return) pair: the cheapest complete trip from DC back to DC to any city in the country, the same two kinds as `src/complete.ts`; tie = the fresher sighting. Why not the date files: `dates/YYYY-MM.json` keeps one trip per departure week, too thin for a day-by-day grid.
- Round trip: return date on or after the depart date, leaves from DCA / IAD / BWI (city WAS or BWI), and, when the Aviasales link carries the itinerary (`t=` segments), the last segment lands at DCA, IAD or BWI.
- 2 tickets: a real one-way out and a real one-way home from the same city that leaves 3-21 days after the outbound arrives (`STAY_DAYS`); return = the day the one-way home leaves, price = the two real fares added, `seenDay` = the older piece.
- A trip that can't be priced from real fares gets no cell. Empty cells stay empty; nothing is estimated.
- No links in the file (an Aviasales link is ~500 bytes). The UI builds a Google Flights search for the same route and dates (multi-city for 2 tickets).
- UI (`ui/src/date-grid/`, on with `?flags=dateGrid`): a section on the country card, depart dates down and return dates across for one departure month at a time (opens on the month with the cheapest trip, ‹ › step between months that have cells). Each cell shows the price and its age ("5d", "seen 5 days ago" in its label), shaded by how many dollars it is above the cheapest cell (spec-19 §19.3.6: cheapest solid green, then ≤$40, ≤$100, ≤$200, more); a pair with nothing stored shows "—". The model also takes `axis: "nights"` (trip length across) and `month: "all"` for the trip builder's flex-date grid. A 2 tickets cell's label says so. Tapping a cell sets the date filter to those exact dates. The loaded grid cells are also fed to the date matcher, so the tapped trip is found even when it isn't its week's cheapest in the date files.
- The grid model and view (`model.ts`, `view.ts`) take plain `{ depart, return, price, seenAt, label? }` cells and a grid id, so the trip builder's flex-date grid can reuse them.

## Release 2 (Audit 4, Dec 27)

### True ages (C16 to C21)
- `seenAt` (ISO) is on every fare: when someone saw the price. A trip takes its oldest ticket's. `src/freshness.ts`
  holds the only limits: `FRESH_DAYS = 3`, `HIDE_DAYS = 7`. `STALE_DAYS` and `FRESH` are gone.
- The export builds only from fares found in the last 7 days; undated quotes are dropped when they arrive
  (`src/normalize.ts`). If nothing is left the build fails and the last site stays up (C27).
- The phone works the age out as each file loads (`withAges()` in `ui/src/static-api.ts`): `seenDaysAgo` and
  `stale` become getters from `seenAt` (older files: from `generatedAt` and the frozen number). Anything over 7
  days is hidden on the globe, the list, country files, `/states`, `/dates` and the planner's legs.
- `stale` means 3 days or more (dashes: `3 days ago` to `6 days ago`). `seenDaysAgo` and `stale` stay in the
  files until every screen reads `seenAt`.

### One order (C22 to C25)
- `fit`: 0 a trip you'd take (at most one stop each way, no direction longer than its distance at 480 mph plus
  10 hours, no change of airports by road), 1 times unknown (no readable link), 2 otherwise. From the link
  (`src/itinerary.ts`: `stopsOf()` counts a change of airports by road as a change, not a stop).
- `changes`: airports changed by road, one list per direction, absent when there are none.
- Everywhere a price is chosen or listed: `fit`, then fresh first (seen in the last 3 days beats older,
  however cheap), then cheapest (`byFitThenFresh`). The export's `prune()` keeps every row of a trip.

### Links (C59, C60, C66)
- Every Google Flights link comes from `src/gflights.ts`: Google's own `tfs` format with the airports each
  ticket really flies. A round trip home to another airport is multi-city. `?q=` stays as the fallback.
- `Mixed airlines` when the link's carrier isn't the card's (`isMixedAirline`).
- Landing days come from the link (`arrivalDate`, `landingDays`); `duration_to` leaves out layovers.
- `src/rejects.ts` drops a fare whose own link flies another day or airport (`link-mismatch`).

### Live checks
- `POST /api/live`: [live-checks.md](live-checks.md). Body and answer: `ui/src/live/contract.ts`.

### Trains (Audit 4, section 2)
- `src/rail.ts`: Amtrak's pre-filled search from Union Station, one link per direction, never a price.
  [rail.md](rail.md).
