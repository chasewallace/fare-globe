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
