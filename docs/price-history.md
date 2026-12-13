# Price history on the trip card (task 8, Dec 13)

Behind `FLAGS.priceHistory` in `src/flags.ts` (the one flags list), **off by default**. Switch it on for a session with `?flags=+priceHistory`.

## Data
`GET /api/history/CC.json` (static file `public/api/history/CC.json`, served by the existing `/api/(.*)` rewrite), one per destination country, loaded when that country's card opens:
`{ generatedAt, start: "YYYY-MM-DD", routes: { "DC-LIS-rt": [[dayOffset, price], ...] } }`
- Source: the `price_history` table (cheapest price seen per route per UTC day, `src/history.ts`), kept 120 days.
- WAS (IAD, DCA) and BWI are merged into `DC`, cheapest of the two per day, because the card shows the cheapest fare from any DC airport.
- A route is in the file of every non-domestic country it touches (DC-LIS-rt and LIS-DC-ow in PT; a LIS-MAD leg in PT and ES).
- `dayOffset` counts days from `start`; prices are whole USD.
- Written by the nightly export (`scripts/export-snapshot.ts`), or alone with `npx tsx scripts/export-history.ts` (read-only, no network).

## Card
- Sparkline of the daily cheapest prices (2+ days), with a dashed line at the shown price.
- Rating: the share of observed days whose cheapest price was higher than the shown price (ties count half). >= 80%: "Low for this route"; 40-79%: "About usual"; below 40%: "High for this route".
- **No rating** unless the route has >= 5 days of prices spanning >= 14 days (the deal rule's thresholds, `DEAL` in `src/history.ts`). Until then the card says how many days it has and what a rating needs.
- No rating while a date filter is on: the history is the cheapest price on any date, and a fare picked for set dates would always look worse against it. The sparkline still shows.

## Real observed prices only (Chase, Dec 13)
- Every point is a real fare the nightly pull saw that day; nothing is interpolated. A day with no observation breaks the sparkline instead of being bridged.
- No history block next to a price marked `estimate`.
- No synthetic history: the earlier proposal to rate multi-ticket totals against a per-day sum of each leg's cheapest price (`combineLegs`) was removed, because that sum is not a fare anyone saw.

## Complete trips (duet/complete-trips)
History is per route as observed. Once complete-trip totals land:
- A single round-trip ticket DC -> X -> DC is a real observed complete trip: rate it against its `DC-X-rt` route, as now.
- A trip that needs more than one ticket gets **no rating** from per-leg history. To rate those later, record each night's cheapest fully priced complete trip as its own `price_history` row (for example `trip:DC-BUE-SCL-DC`), from real fares only, and apply the same >= 5 days / >= 14 days rule to it.
