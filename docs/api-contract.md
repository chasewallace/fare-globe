# Fare Globe API contract (v1)

Worker serves static UI + JSON. All prices USD, indicative. Every response has `asOf` (ISO time of last pull).
Fare object: `{ price: number, depart: "YYYY-MM-DD", return: "YYYY-MM-DD"|null, oneWay: bool, originAirport: "IAD", destAirport: "LIS", destCity: "LIS", destCityName, countryCode: "PT", airline: "TP", stops: 0, market: "us", seenDaysAgo: number, stale: bool (>7d), estimate: bool }`

- `GET /api/globe?from=YYYY-MM&to=YYYY-MM` -> `{ asOf, countries: { [cc]: { cheapest: Fare|null } } }` (every ISO country present; null = grey, no fare). International only.
- `GET /api/cheapest?from&to&limit=50` -> `{ asOf, fares: Fare[] }` cheapest anywhere, sorted.
- `GET /api/country/:cc?from&to` -> `{ asOf, country: { cc, name }, fares: Fare[] (by city), facts: { capital, population, currency, languages, flagEmoji, summary, wikiUrl } }` (facts cached server-side from REST Countries/Wikipedia).
- `GET /api/combos?country=:cc&from&to` -> `{ asOf, combos: Combo[] }`
  Combo: `{ cityA, cityAName, countryA, cityB, cityBName, countryB, groundKm, groundHint: "by ground ~N h", out: Fare|null, back: Fare|null, total: number|null, kind: "two-one-ways"|"estimate"|"partial", label: "est., two one-ways"|"estimate"|"no recent fare for this leg", flexibleDates: bool, googleFlightsUrl }` ranked by total (partials last). BUE-SCL always appears.

UI must show "indicative, as of <asOf>" and "seen N days ago" on every price; stale fares greyed. Date filter falls back to month granularity.

## Trip structures (REPLACES the Combo shape above)
Combo: `{ cityA, cityAName, countryA, cityB, cityBName, countryB, groundKm, groundHint, options: Option[], headline: Option|null }`
Option: `{ structure: "open-jaw-estimate"|"two-one-ways"|"rt-a-ground-back"|"rt-b-ground-start", label (e.g. "round trip to BUE + bus back", "est., two one-ways", "open-jaw estimate"), total: number|null, legs: Fare[], estimate: bool, missingLeg: bool ("no recent fare for this leg"), googleFlightsUrl (multi-city for open-jaw/one-ways, round-trip for rt-*) }`
headline = cheapest option with a total; UI shows headline big with its structure label, other options listed underneath with their prices, each keeping its own seen-N-days-ago / estimate / stale tags.
Single-destination city rows in /api/country also carry `options` comparing round trip vs two one-ways (structure "round-trip" | "two-one-ways").
Ship order if time runs short: globe colors > cheapest list > country sheet + fact card > combos > date filter (month picker ok). Unfinished = hidden, not broken. No-fare countries stay tappable (fact card + "no recent fare").
Smoke test: tap Argentina -> BUE-in/SCL-home combo with working Google Flights link; Uruguay and Chile show combos.
SerpApi live check: behind flag, OFF. No satellite mode.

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

Option, optional:
- `positioning: { origin: "PHL"|"NYC"|"RDU", groundCost: number|null, groundHint: "Amtrak ~1h 40m", savings: number }`. `savings` is net of the ground cost. Shown only on the card, and only when savings >= $100 and >= 20% of the option total.
- `structure` also takes `"three-city-chain"` and `"stitched"` (see below).

Combo, optional:
- `groundMode: "bus"|"train"|"ferry"`.
- `stops: { city, cityName, country }[]` for a 3-city chain (A, B, C: fly into A, home from C). At most 3 cities. `cityA`/`cityB` stay the first two stops.
- `ground: { from, to, km, hint?, mode? }[]` ground legs between chain stops; any leg may be by ground.

Country response, optional:
- `reachable: string[]` route for a country with no fare, e.g. `["IAD", "LIS", "PDL"]`, shown as "Reachable: IAD → LIS → PDL". Send only when routes.json has every leg.
- `stitched: Stitched[]` two-ticket rungs (below).

Stitched rung: `{ legs: [Fare, Fare], total: number, via: "MEL" }`. Leg 1 is a DC round trip to the hub, leg 2 is a hub round trip to the destination whose dates sit inside leg 1's dates. `total` is the sum. The UI labels it "2 separate tickets", shows "$1,144 + $288" and one check button per ticket.

### Thresholds the UI applies (product decisions, Dec 13)
- All four ticket structures are listed for a two-city combo, each with its $ delta from the headline. A structure the backend has no fare for shows "no recent fare" plus a Google Flights multi-city link.
- A layover of 8–23 h in a third country is a "day stop"; 24 h or more is a "stopover". Tag priority: Deal > Rare find > Estimate > Day stop/Stopover > Unverified, at most 2 per list row.
- "Free stopover possible" comes from the static table ui/data/stopover-programs.json, matched on airline and a connecting hub.
- Visa badges are for US passports, from the static file ui/data/countries-ref.json. Best months come from the same file. Every entry carries a source URL and a checkedOn date; anything unsourced is "unknown".
- "Cheap, not visited" = the cheapest 25% of the current per-country fares. Visited is kept on the device; export format `{ version, exportedAt, visited: [{ iso2, visitedOn? }] }`; import merges by default.
- The Estimate tag goes on open-jaw ½RT sums, sums of legs from different searches, and anything that includes a ground cost.
- Old fares are never hidden or greyed in lists or cards. The globe alone paints fares last seen more than 7 days ago at lower opacity (one constant, `GLOBE_OLD_FARE_DAYS`).
- The UI no longer uses `stale`.

## Trip types (Dec 13)
Round trip and one-way are kept apart everywhere; nothing mixes them silently.
- `globe.json` and `globe/YYYY-MM.json`: each country is `{ cheapest, cheapestRoundTrip, cheapestOneWay }`, each `Fare|null`. `cheapest` (back-compat) is the round trip when there is one, else the one-way.
- `cheapest.json`: `fares` (one per country, by the same rule as `cheapest`), plus `roundTrip: Fare[]` and `oneWay: Fare[]`, each sorted by price.
- `country/CC.json`: top-level `cheapest`, `cheapestRoundTrip`, `cheapestOneWay`; `fares` has one row per destination city **per trip type**.
- UI: round trip by default, with a Round trip / One way toggle (`?trip=ow` keeps one-way across a restart). Globe colors, pills, the list and the country card follow the toggle. In round-trip view a country that only has a one-way fare shows that fare with a small "one-way" label (and the reverse in one-way view, "round trip") instead of grey; grey means no fare at all. The ranked Anywhere list only ranks fares of the selected type, with no row cap; countries that only have the other type are listed after it, unranked, under "Only one-way fares seen" / "Only round-trip fares seen" with their label, so every country with a fare is on the globe and in the list (`ui/src/selection.ts`, tested on the real globe.json in `ui/src/selection.test.ts`). Before Dec 13 these countries were dropped from the list, and the list stopped at 50 rows; that is why Argentina (one-way only in that night's snapshot) was missing.

## Weak prices (Dec 13)
Fare, optional: `weak: true` on a country's best fare of a trip type when it comes from a single observation (one itinerary for that country and trip type; re-reading the same cached quote on later nights is not a new observation) AND is >= 40% above the median of the same-trip best fares of the 5 nearest countries with a fare (needs >= 3). A single observation alone is not weak. Set wherever that fare object appears (`cheapest*`, country rows). The UI shows a small muted "limited data" tag; the fare is never hidden. Rule and constants: `src/coverage.ts`, `WEAK` in `src/config.ts`.

## Coverage (Dec 13)
`globe.json` has `coverage: { countriesWithCommercialAirport, withAnyFare, withRoundTrip, withOneWay, weak, basis }`. The denominator is the countries on the globe with at least one commercial airport (226), not all 242: many globe entries are territories with no scheduled service. The list is `data/commercial-airports.json`, built by `scripts/build-commercial.ts` from Travelpayouts' static airports.json (`iata_type == "airport"` and `flightable`); details in docs/search-plan.md. The Country index shows "Round-trip fares for N of 226 countries with an airport" (one-way in one-way view).

## Ground legs (Dec 13, after Chase's Manila -> Okinawa "by bus")
Every combo has a ground leg between A and B. Rules (code: `src/landmass.ts`, `src/water.ts`, `applyGroundRule` in `src/export.ts`; constants: `GROUND` in `src/config.ts`, imported by the UI too):
- **Never across water.** Both cities must be on the same landmass (`src/landmass.ts`: country -> landmass, island cities inside mainland countries, archipelago countries where every island is separate; islands and island nations are their own landmass; North and South America are split at the Darién Gap, Africa and Eurasia at Suez, South Korea is its own), or on two landmasses joined by an explicitly listed fixed link (Channel Tunnel for GB-FR / GB-BE only, Seikan Tunnel to Hokkaido, the Johor-Singapore and King Fahd causeways). Plus a path over land (Natural Earth 1:50m, 0.05° grid; gaps up to ~20 km such as bridged straits are passable) of at most `GROUND.maxKm` (2,000 km) and at most 1.5x the straight line + 50 km, which rejects same-landmass sea crossings like Helsinki-Tallinn or Stockholm-Riga. `groundKm` is that land path.
- **Only when it saves at least `GROUND.minSavingsUsd` ($500)** against the cheapest all-flight version of the trip to that country: `combos/CC.json` has `allFlight: Option|null` (the cheapest round trip or two one-ways from home to any city in CC). Each kept option carries `savings` (all-flight total minus the option total, minus the estimated ground cost when the total doesn't already include it); options below the threshold are dropped, and so is a combo with none left. With no qualifying option the file has `combos: []` and the UI shows "Flying is cheapest: ..." from `allFlight`. No all-flight price = nothing shown (the saving can't be shown).
- UI: "saves $X vs flying" on the combo row, the card and each booking row. The UI also drops any option without `savings` >= the threshold (older snapshots). The "all four structures" listing and `ALWAYS_PAIRS` (BUE-SCL always shown) are retired by this rule.

## Dates (Dec 13)
`GET /api/dates/YYYY-MM` (static file `public/api/dates/YYYY-MM.json`, served by the existing `/api/(.*)` rewrite), one per departure month for the next 12 months:
`{ generatedAt, month, countries: { CC: [{ origin, dest, depart, return|null, type: "rt"|"ow", price, seenAt, deepLink }] }, names: { [dest]: cityName } }`
- Built from fares already in SQLite (no extra API calls). Travelpayouts' specific depart/return dates are kept, not rolled up to a month.
- Per country: the cheapest fare per departure week (Monday-start, UTC) per trip type, about 10 rows a month. Rows sorted by depart.
- `origin` / `dest` are airports when known. `seenAt` is when the fare was found. `deepLink` is the Aviasales search when the fare has a link, else a Google Flights search for the same route and dates. `names` (an addition to the requested shape) gives the city name for each `dest`.
- Window (Dec 13): a fourth option, Exact / ±3 days / Month / **Window**. In Window the fields read From / To (shown for one-way too): a round trip matches when it departs on or after From and returns on or before To; a one-way when it departs inside the window. URL `flex=window` with `d` = From, `r` = To. Matching uses the stored rows (cheapest per departure week per trip type), so a cheaper itinerary that isn't its week's cheapest is not seen. Acceptance test on the real snapshot: `ui/src/window.test.ts` (Mar 20 - Apr 5, 2027).
- UI (client-side matching only, `ui/src/dates.ts`): the Dates tab is a sheet with native Depart and Return date fields (Return only for round trips) and Exact / ±3 days / Whole month (default ±3 days). A fare matches when its depart date is in the window; for round trips its return must also be in the window (when a return date is set); Whole month matches any depart in that month with any return. Each country shows its cheapest matching fare on the normal color scale; a country with fares but none in the window is grey and its card says "Nothing these dates, cheapest in <Month>: $X". A chip under the header shows the selection ("Jan 12–19, ±3d") with an × that clears it. The filter applies to Anywhere, Country and the globe at once and lives in the URL (`?d=2027-01-12&r=2027-01-19&flex=3`, `flex` = `0` | `3` | `month`). With no dates set, everything works as before. Combos are not date-filtered. The old month-range picker (and `globe/YYYY-MM.json` range merging in the UI) is no longer used by the Dates tab; the month files are still written.

## Antipode progress (Dec 13, behind `FLAGS.antipodeProgress`, off by default)
`GET /api/antipode` (static file `public/api/antipode.json`), written by the nightly export (`src/antipode-progress.ts`):
`{ generatedAt, asOf, antipode: {lat, lng}, halfEarthKm, tieKm, rule, closest: (Fare & { km })|null, trips, record: { km, price, origin, destCity, destAirport?, depart?, return?, reachedOn, destCityName }|null }`
- `closest`: the cheapest complete round trip that gets closest to the antipode. Complete = a real observed round-trip fare from DCA/IAD/BWI/WAS (no estimates, no one-ways). `km` = great-circle km from the destination airport to the antipode (the same point, airport table and formula as the cards, `ui/src/antipode.ts`). Tie rule (`ui/src/progress/rule.ts`, shared by export and UI): closest wins; trips within `tieKm` (25 km) of the closest are tied, then the cheapest, then the earliest departure. No price cap.
- `record`: best-so-far, the closest any complete round trip has got and the first UTC day it was seen. Replaced only by a trip more than `tieKm` closer. Kept in SQLite `antipode_record` (never pruned; `migrations/0004_antipode_record.sql`), seeded from `price_history` (city-level, so `destAirport`/dates may be absent) and the fares table.
- UI (`ui/src/progress/`): a block at the top of the antipode card: a meter from DC (0 km) to the antipode (`halfEarthKm`, ~20,015 km) with a tick at the record, the trip with Check live / Compare, and a "Best so far" line. Without the file (older snapshot) the trip is picked from fares the card already loaded with the same rule, and the record line says it starts with the next nightly run. Turn on with `?flags=antipodeProgress`.
