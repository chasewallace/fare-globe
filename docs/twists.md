# Backlog twists (Dec 13)

Behind `FLAGS.twists` (ui/src/views.ts), **off by default**. Turn on with `?flags=twists` in the URL
(e.g. `https://fare-globe.vercel.app/?flags=twists`), or set `twists: true` in `FLAGS` to ship it on.
Code: `ui/src/twists/`. Tests: `ui/src/twists/twists.test.ts` (unit + the real snapshot in public/api).

## Been-there overlay
- List: `ui/data/been-there.json`, `"visited": []`. Ships empty; add ISO codes (alpha-2 `"PT"` or alpha-3 `"PRT"`).
  Unknown codes are skipped. Bundled at build time, so a change needs a rebuild/deploy.
- With the flag on, these countries join the existing Visited hatch (the device list in `ui/src/visited.ts`),
  follow the same Visited overlay switch in the Map popover, and drop out of "Cheap, not visited".
  The popover adds "N been there (config)" when the list is non-empty.
- The card's Visited toggle still edits only the device list.

## Complete trips only
Surprise me and weekend escapes use `isCompleteRoundTrip` (`ui/src/twists/complete.ts`): not one-way, depart
and return dates both present (return after depart), origin in DCA / IAD / BWI / WAS and back to DC
(a round trip returns to its origin city; an explicit `returnTo` is checked when present).

## Surprise me (dice button under the map buttons)
1. Candidates: each country's shown fare (current trip view and date filter) that is a complete round trip.
2. Countries visited on the device or in the been-there list are left out, unless that leaves none.
3. Sort by price; keep the cheapest third, at least 5 (`SURPRISE` in `surprise.ts`).
4. Pick uniformly at random from that pool, never the same country twice in a row.
It opens the country card and shows a toast with city, dates and price.

## Weekend escapes (calendar button)
Round trips from DC that depart Friday and return Sunday, or depart Thursday and return Monday, departing
today or later, cheapest first. Source: `public/api/dates/YYYY-MM.json` for the next 12 months (no new
export, no API calls). Tapping a row switches to round trip, sets an exact date filter for that trip and opens
the country; "Check live" opens the row's deep link.

Limit: the dates export keeps only the cheapest fare per departure week per trip type, so a weekend trip that
wasn't its week's cheapest is dropped. On the Dec 13 snapshot that leaves 9 weekend round trips, while
data/antipode.sqlite holds 36. A dedicated weekend rollup in the export would recover the rest.

## No estimates (Chase, Dec 13 9:53 AM)
Twists show only real observed fares. `isCompleteRoundTrip` rejects any fare flagged `estimate` and any price that
isn't a finite number above zero, so surprise me and weekend escapes never use half-round-trip sums, ground
costs, stitched rungs, combos or guessed legs: each pick is one observed DC round-trip ticket.
