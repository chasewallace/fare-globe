# Multi-country trips

Trips that visit two or three countries, priced only from real observed fares. Every trip starts
and ends in DC, and its price is the sum of its tickets. Nothing is estimated: a trip with any
unpriced leg is never built.

## What gets pulled

`data/hop-clusters.json` lists two clusters where short hops between countries are cheap and common:

- Western Europe: London, Dublin, Paris, Amsterdam, Brussels, Madrid, Barcelona, Lisbon, Rome,
  Milan, Zurich, Vienna, Berlin, Prague
- Southeast Asia: Bangkok, Phuket, Singapore, Kuala Lumpur, Ho Chi Minh City, Hanoi, Phnom Penh,
  Manila, Bali, Jakarta

Every ordered pair of cities in a cluster that are in different countries and at most 3,000 km apart
is a hop pair (258 pairs: 178 in Europe, 80 in Asia). Each pair is one `prices_for_dates` one-way call
for all dates, stored like the other non-DC routes (`nondc:route-A:B:-:-:ow`) and re-checked every
3 days when it has fares, 10 days when it has none. Wishlist pairs keep coming from the non-DC phase.

## Budget

The edge planner (`src/edge/plan.ts`) adds a `hops` phase after the non-DC phase and before return
legs and the fill. It uses at most `HOPS.dailyMax` (90) calls a day inside the 850-call daily budget,
so planner routes, re-checks and the saved-trip pairs are untouched; the calls come out of the fill.
Pairs whose two cities are cheapest to reach from DC go first. 258 pairs on a 3-day rotation need
about 86 calls a day, so the whole list is covered in about three days and then refreshed.

Intra-region one-ways under $50 used to be rejected as suspicious. A hop between two non-DC cities
at most 3,000 km apart now only needs to be at least `HOPS.shortHopMinUsd` ($10), so a real $25
Madrid to Lisbon fare counts. Anything touching DC keeps the $50 floor.

## Trip shapes

`src/multi.ts` builds, at snapshot time:

- Open jaw: DC to A, A to B, B to DC (and DC to A to B to C to DC), all one-ways.
- Side trip: a DC round trip to A, with A to B and B back to A in between.

Each stop is 2 to 10 nights, the last leg into the return at least 1 night, the whole trip at most
30 nights. The best trip for each set of cities is kept per length band (7, 14, 21, 30 nights), so
the trip-length filter still finds a short version. Stops must be in different countries.

The snapshot writes `api/multi.json` (up to 300 trips, split between 2-country and 3+-country trips).
The leaderboard checks each trip again (starts and ends in DC, every leg priced, total equals the
sum of its legs, legs in date order) and shows it on Countries per dollar, where the
countries-per-trip filter applies. Trips appear once the Worker has pulled hop fares and the next
Vercel build has run.
