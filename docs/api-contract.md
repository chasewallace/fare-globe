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

## Static snapshot (v1, Dec 13)
v1 has no live Worker. A nightly job writes the contract as files, and the site and files deploy as static assets (`dist/api/...`). The UI reads the files directly when built with the default `VITE_API_MODE=static` (`worker` restores the query-string endpoints above).

Files, each the same shape as the matching endpoint response:
- `api/globe.json`, `api/cheapest.json`, `api/country/<CC>.json`, `api/combos/<CC>.json`: all dates. `<CC>` is upper-case ISO alpha-2.
- Optional per month, for the date filter: `api/globe/<YYYY-MM>.json`, `api/country/<CC>/<YYYY-MM>.json`, `api/combos/<CC>/<YYYY-MM>.json`. The UI merges the months in a range (cheapest per country, per city, per combo). When a country or combos month file is missing, it cuts the all-dates file to fares departing in the range; a globe range with no month files falls back to `api/globe.json`.
- Every file carries `generatedAt` (ISO time the file was written). `asOf` stays the time of the last fare pull; the UI shows `asOf` and uses `generatedAt` only when `asOf` is absent.
- `api/cheapest.json` holds at least 50 fares; the UI slices `limit` itself.

`vercel.json` rewrites the contract paths onto the files (`/api/globe` to `/api/globe.json`, `/api/combos?country=PT` to `/api/combos/PT.json`) so they work for other readers too, but ignores `from`/`to`; the UI does the range work. `.json` paths are served as files. The service worker caches `/api/*` network-first, files included.
