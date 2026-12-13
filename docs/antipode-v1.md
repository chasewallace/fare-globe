# Antipode v1 decisions (Ideas, Dec 12 8:54 PM). These override the earlier docs where they differ.

App name: **Antipode**. Goal: reach Chase's antipode at 38.907S, 102.963E (Indian Ocean SW of Perth).

## Verification (no SerpApi)
- Primary "Check live" button: `https://www.aviasales.com` + the fare's `link` field (add `link` to Fare). Secondary "Compare" button: Google Flights `?q=` link. If the Aviasales link misbehaves on iOS, Google Flights becomes primary (keep this behind one constant).
- Provenance line per fare: age ("seen N days ago", never "verified"), market, seller (gate), RT/OW, and "only fare seen" when it is the only fare.
- Backend hard rejects: under $50 international; duration shorter than distance/900 km/h + 45 min per stop; past dates; bad IATA codes.
- Soft flag `unusual: true` shown as "unusually cheap, check live" when: price < 40% of the median of the 10 nearest destinations (needs >= 5); listed nonstop but routes.json has no nonstop on that pair; airline not on that route in routes.json.
- No-fare countries: show "Reachable: IAD → hub → dest" (field `reachable: string[]` route) when routes.json has both legs.
- To test: does the Google q= link respect both dates and RT; does the Aviasales link carry the return date.

## Antipode features
1. km-to-go on every card: haversine from the destination airport to the antipode. Checks: PER = 1,408 km ±10, MEL = 3,625 ±10.
2. Stitched two-ticket rungs (backend computes): DC RT to a hub + hub RT to the destination nested inside those dates. Label "2 separate tickets", show "$1,144 + $288", one check button per ticket, arc drawn via the hub. Checks: IAD⇄MEL Mar 4–18 + MEL⇄PER Mar 6–15 = one rung equal to the sum; MEL⇄PER Mar 3–10 = no rung.
3. Antipode pin (CSS overlay on the globe) + a Perth card. With no Perth rung: "Perth · 1,408 km from the antipode · no fare seen yet" and "Closest priced: Melbourne $1,144 RT · 3,625 km to go".
4. Antipode Ladder: Pareto staircase of cheapest price vs km-to-go. Checks: ($389, 13,900), ($500, 14,500), ($1,144, 3,625) gives exactly [$389, $1,144]. Direct MEL $1,144 + stitched MEL+PER $1,432 gives two rungs, the second with a "2 tickets" chip.
- Cut order if short on time: drop the Ladder first, then the stitched Perth variant. Always keep km-to-go and the pin.

## Safeguards
- Backend fails loudly if one_way=false returns no RT rows.
- Front end handles `webglcontextlost` by re-initializing the globe.

Deadline: a working iPhone link before 9 AM ET Dec 13.
