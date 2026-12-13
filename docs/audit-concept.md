# Concept audit (Dec 13, 2026)

A fresh-eyes audit of what Antipode is trying to be, not of the code. Question asked: do the goals, Chase's
rules and the data source hold up together, and where is the concept weak?

Evidence comes from the committed `data/antipode.sqlite` (blob 873a8ab, identical on `main` and
`duet/integration`; fares pulled Dec 13 02:34-06:22 UTC), `public/api` on `main`, the docs on the open PR
branches (#13 review, #15 trip-builder spec, #14 rare-find, #16 price history, #20 coverage, #21 surface routes,
#22 non-DC prices, #24 complete trips) and the code they reference. No live Travelpayouts calls, no npm
install. The numbers below can be reproduced with a few SQLite queries; each one says what it counts.

Rules this audit treats as fixed (Chase's): every price is a whole trip starting and ending in DC; no lone
one-ways; no estimates, only real observed fares; two real one-ways paired into one DC trip count as
"2 tickets"; operator "from" fares don't count; every new feature behind its own flag, off by default.

## Summary

| # | Risk | Severity | One-line recommendation |
|---|---|---|---|
| 1 | The cache holds about **one date per route per month**, but the trip builder, watches, flex grid and date heatmap all assume many dates | High | Position Antipode as a flexible-date "where and when is cheap" tool; park fixed-date features until a live source is chosen |
| 2 | "Real observed fare" is a quote 0-7 days old that nobody has checked is still bookable, and the return leg of every "2 tickets" trip has no booking link | High | Measure the Check-live hit rate before trusting any price; add a verification link for every ticket; tighten the age shown on the globe |
| 3 | Rare-find alerts and the deal flag compare the wrong things: all months mixed in one route, re-reads counted as new observations, and one-way candidates that break the no-lone-one-ways rule | High | Key history by route, trip type and departure month; count distinct quotes; only complete trips can alert; one ping, not three |
| 4 | The fuzzy score is almost a price sort and buries the antipode direction | Medium | Decide what the ranking is for; if "good deal for how far", rank price against distance, and drop the country term until multi-country trips exist |
| 5 | Grey countries come from the cache, not the no-estimates rule, and ~600 calls a night go to cells that return 4% of the time | Medium | Keep the rule; label grey honestly; move fill calls to return legs and dates for countries that already have fares |
| 6 | Feature sprawl: 20 open PRs and ~14 flags, several for features that have no data under the rules | Medium | Merge the core, park the rest, and delete v1 flags whose features the rules emptied |

## 1. The source has one date per route per month; several features need many

**Evidence**

- Of every WAS round-trip route and departure month in `fares`, **99% have exactly one cached date pair**
  (median 1). The cache returns roughly "the cheapest itinerary seen this month", not a calendar.
- Trip-builder acceptance cases, against the same data:
  - Case 1, Hawaii then Asia: **0 fares** from HNL, OGG, KOA or LIH to anywhere. WAS→HNL has one cached
    date in June 2027 (the case needs arrival Jun 14 ±2). `docs/nondc-prices.md` (#22) adds up to 60 calls a
    night for HNL→Asia, but whether the cache holds that direction at all is unknown.
  - Case 2, Vegas wedding: WAS/BWI→LAS has **2 date pairs in May 2027**. The spec's flex grid is 4 departure
    rows × 5 stay columns = 20 cells; with 1-2 cached dates a month, expect 0-2 filled cells.
  - Case 3, Central Texas: AUS has **2 fares, both one-ways in December 2026**. SAT has 1 date in May, DFW and
    HOU none after January.
- Domestic fares never reach `public/api` (`DOMESTIC_COUNTRIES` is dropped in `src/export.ts`; trip-builder
  spec §0), so the browser has nothing to price cases 2-3 with until tb-engine's legs export lands.
- Weekend escapes (twists, #2) found 9 weekend round trips in the export and 36 in SQLite across all of next
  year. That is the same thinness seen from another feature.

**Why it matters.** A wedding, a June Hawaii trip and a "Jun 12-21" watch are fixed-date questions. A cache
that keeps one quote per month can only answer them by luck: a ±3-day window hits the month's one cached
date about a fifth of the time, and a specific stay length almost never. Re-pricing a watched trip nightly
against the same thin cache will mostly report "waiting for a real fare" for months. The trip builder is
the flagship of the open work (4 PRs: #25-#28) and it rests on the part of the data that is weakest.

The cache is good at the other question: "where can I go cheaply from DC, and roughly when". 101 countries
have a complete trip, and the cheapest date of the month is exactly what that question wants.

**Recommendation**

1. Say what Antipode is in one line and hold features to it: *a flexible-date map of the cheapest complete
   trips from DC, and how close each gets to the antipode.* That is what the source can support today.
2. Keep the trip builder flag off and pause tb-watches and the flex grid (#26, #27 parts) until fixed-date
   prices have a source. Keep tb-engine (#25) and tb-airports (#28): they are pure logic and cost nothing idle.
3. For fixed-date trips, a live source is the honest fix, and it is small: a handful of watched trips a
   night, not the whole globe. `docs/nondc-prices.md` already priced it: Duffel at roughly $0.005 a search
   (about $4.50 a month for 30 searches a night) or SerpApi's free 250 searches a month. **Chase decides**;
   both need a sign-up. Until then, the trip builder should say up front "Fixed dates: the cache rarely has
   your exact dates" instead of showing a mostly empty grid.
4. Measure before building: after a week of nightly runs with #22 merged, count HNL→Asia fares and distinct
   LAS dates. If both are still near zero, the free source has answered the question.

## 2. "Real observed fare" is not the same as "a price you can book"

**Evidence**

- Every fare is a cached quote from someone else's search. In the snapshot, quote age (today minus
  `found_at`) runs 0-7 days, **median 4**. Only **1,490 of 3,607 fares (41%)** were found within 3 days.
- On the globe (`public/api/globe.json`, `main`), **51 of 115 headline prices were seen 5-7 days ago**, and
  none is marked stale.
- Nothing in the repo measures how often a cached price is still there when Chase clicks Check live. The
  rejects (`src/rejects.ts`) and the "unusually cheap" flag catch impossible fares, not expired ones.
- Booking links: Aviasales deep links exist only on `out_seed` and `route` rows. **All 1,245 inbound
  one-ways (`in_seed`, `in_catchall`) and all 629 `out_catchall` one-ways have no link.** So the home leg of
  every "2 tickets" trip (13 countries after #24, and 11 where it beats the round trip) has nothing to click
  but a search.
- The Aviasales link carries `expected_price` and a `search_date` from the original quote (see the DXB
  headline link in `globe.json`), so it re-runs an old search. It does not hold the fare.
- `docs/antipode-v1.md` asks "does the Google q= link respect both dates and RT; does the Aviasales link
  carry the return date". No answer is committed.

**Why it matters.** The no-estimates rule protects against made-up prices, which is right. It does not
protect against stale ones, and a stale price misleads in the same way: Chase plans around $834 to Tokyo,
taps through, and sees $1,100. "Real observed" is true of the quote and says nothing about today. Rare-find
alerts (risk 3) make this worse because a push implies urgency.

**Recommendation**

1. Measure the hit rate once, by hand. Tap Check live on 20 headline trips across ages 0-7 days and note
   "same price", "within 10%", "gone or higher". Fifteen minutes gives the one number the whole concept
   rests on. Put the result in this doc.
2. Pick the age cutoffs from that number. A starting point: show 0-3 days normally, dim 4-7 days with the
   age in the price line, and drop anything older (retention already caps at 7). Alerts only on 0-2 days.
3. Give every ticket a verification link, including the return leg of "2 tickets" (a Google Flights one-way
   link with the exact date and airports needs no cached link). The trip builder spec already does this per
   leg (`checkLiveUrl`); the globe and country card should match.
4. Answer the two open link questions from `antipode-v1.md` and write the answer down.

## 3. Rare-find alerts and the deal flag measure the wrong thing

**Evidence** (`src/history.ts` on `main`, `src/alerts.ts` and `scripts/alerts.ts` on `duet/rare-find`)

- **All dates in one route.** The history key is `origin-dest-ow|rt`, with no month. `price_history` keeps
  the cheapest price per key per pull day across every departure date in the next 12 months. When a cheap
  February date enters or leaves the cache, the route's "price" moves with no fare changing. A rare find
  can be a season showing up, not a drop.
- **Re-reads count as observations.** `recordHistory` writes one row per route per *pull* day. The sweep
  re-reads the same cached quote every night (`docs/search-plan.md` says so for the weak rule, which handles
  it). History does not: one quote seen on 10 nights is 10 observations, so the "10+ observations over 21+
  days" gate can be passed by a single stale quote, and the median collapses onto it.
- **One-ways and inbound legs can alert.** `candidatesFromFares` takes the cheapest fare per history key with
  no trip-type filter, and `scripts/alerts.ts` passes every valid fare. **1,326 of 1,776 history keys (75%)
  are one-way**, and 673 are inbound (X→WAS/BWI). A push about a lone one-way breaks Chase's
  no-lone-one-ways rule.
- **Escalation repeats old data.** Each find pings at 0, +3 h and +8 h. The data only changes once a night,
  so the second and third pings resend the same unverified price. Cancellation only happens at the next
  nightly run.
- **The source is structurally late for true mistake fares.** Those usually last hours. Quotes here are up
  to 7 days old when pulled and pulled once a night. The 3-day freshness gate helps, but the alert can
  only ever fire after the fact.
- The v1 `deals` flag (on by default) and price history's rating (#16) use the same per-route,
  all-months history, so they share the first two problems.

**Recommendation**

1. Key history by origin, destination, trip type **and departure month** (for example `DC-TYO-rt-2027-03`),
   and for complete trips by the trip's own key, as `docs/price-history.md` already proposes.
2. Count an observation only when the quote is new: dedupe by (`found_at`, dates, price), not by pull day.
3. Only complete trips can be candidates: a real round trip, or "2 tickets" priced from two real fares.
   Never a one-way, never an inbound leg alone.
4. One ping per find, worded "seen N hours ago, check live". Drop the +3 h and +8 h pings until the data
   refreshes more than once a day.
5. Re-run `scripts/backtest-alerts.ts` with the new keys once 3 weeks of history exist, and set the bar from
   that. Until then, the honest product is a weekly "unusually cheap for that month" list, not a push.

## 4. The fuzzy score is a price sort and ignores the antipode

**Evidence** (`ui/src/leaderboard/score.ts` on `duet/integration`:
`S = (100/price) × (1 + 0.15 × (countries − 1)) × (km/5000)^0.25`, applied to the 99 headline round trips on
`main`)

- Top 10 by S and top 10 by price share **8 of 10** countries. Top by S: Colombia $248, Mexico $227,
  El Salvador $263, Dominican Republic $273, Spain $348.
- Distance barely bends it: going 4× farther adds 41%. Australia, the **closest priced trip to the antipode**
  (IAD-MEL $1,144, 3,631 km to go), ranks **68th**; it would need to cost $361 to tie Colombia. Japan $834
  ranks 48th, Thailand $569 ranks 19th.
- The country term never fires. Under the rules there are no priced multi-country trips: #24 reports 0
  open jaws and loops, and #21 reports 0 priced ground legs.

**Why it matters.** The app is named for the antipode and its progress meter (#30) measures km to go, while
the ranking that decides what Chase sees first rewards staying close. Those pull in opposite directions.
A score that is a price sort with extra steps also adds nothing the "cheapest first" list doesn't already show.

**Recommendation.** Chase decides what "best" means; three clear options:

1. **Cheapest**: just sort by price and drop the score.
2. **Good deal for the distance**: rank each trip by its price against what trips that far usually cost in
   the same snapshot (for example price ÷ the median price of trips within ±2,000 km). This is a ranking of
   real fares, not a price, so it fits the no-estimates rule. It would surface "Australia at $1,144 is cheap
   for Australia".
3. **Antipode push**: keep km-to-go as its own axis (the #30 meter and the v1 ladder already do this) and do
   not mix it into a single number.

Either way, drop the `countries` term until a real multi-country trip can be priced.

## 5. Grey countries come from the cache, not the rule

**Evidence**

- Complete trips: **101 of 226** countries with a commercial airport (45%), per #24 and recomputed here.
  The no-estimates and no-lone-one-ways rules take away only **14** headlines (countries with a one-way out
  and no way home). The other ~111 grey countries have no fare from DC in the cache at all.
- By continent (roughly; denominators from `data/commercial-airports.json`), complete trips cover Asia 33 of 52, Europe 26 of 45, Africa 20 of 58, North America 15 of 37,
  South America 6 of 14 and **Oceania 1 of 20** (only Australia). New Zealand, Taiwan and Singapore are grey
  for lack of a way home. The region around the antipode is the emptiest on the map.
- Fill yield on Dec 13: **29 of 689 cells returned fares (4%)**; BWI 2 of 302 (`docs/coverage.md`).
  The 64 countries whose every city came back empty are mostly one-city islands and microstates.
- Netherlands, Denmark and Norway are grey because the cache has their inbound but not their outbound
  (Amsterdam: 7 rows AMS→DC, 0 DC→AMS). That is a source gap, not a pull bug.

**Recommendation**

1. Keep the no-estimates rule. It costs 14 countries, and those 14 are exactly the ones where a bare one-way
   would mislead.
2. Make grey honest and specific on the card: "No fare from DC in the cache" (searched, empty, re-asked every
   10 days) versus "One-way out found, no way home yet" (#24 already has this one).
3. Move budget from the outbound fill to what yields: return legs for countries with a fare out (#20's
   100-call phase) and more dates for countries that already have one. After the first 2-3 nights clear the
   never-asked cells, the outbound fill is mostly re-asking known empties.
4. Decide whether the 64 islands and microstates belong in the denominator. Measuring against "countries
   Chase might fly to" would show real progress; 226 makes the map look half empty forever.
5. If the antipode region matters most, this is where a live source (risk 1) would add the most countries.

## 6. Feature sprawl versus the core use

**Evidence**

- 20 open PRs (#1, #2, #13-#31) and about 14 flags (9 v1 flags on, plus leaderboard, offline, twists,
  priceHistory, tripBuilder, surfaceRoutes, usStates, dateGrid).
- Features with no data under the rules today:
  - **Surface routes (#21)**: 0 priced ground legs; operator pages publish only "from" prices, which don't count.
  - **Trip builder (#25-#28)**: see risk 1.
  - **US states (#23)**: domestic fares are dropped from the export.
  - **Price-history rating (#16)** and **rare-find (#14)**: need 14-21 days of history; there is 1 day.
  - **v1 flags `stitched`, `positioning`, `chains`** are still on by default in `src/flags.ts`, but #24
    removes every estimate path behind them, so they will render nothing.
- The integration train (#29) merges 8 feature PRs on one branch, and the code audit is separately looking
  at failed runs.

**Why it matters.** Each feature adds export code, UI states and tests to the nightly path that has to keep
working for the core map to update. Features with no data still cost maintenance and make the nightly more
likely to fail.

**Recommendation**

1. Core to merge first: complete trips (#24), coverage (#20), iPhone QA (#17), offline (#18), and rare-find
   (#14) only after the fixes in risk 3.
2. Park, unmerged, until data exists: surface routes, us-states, tb-watches, tb-ui, date heatmap (#31, same
   one-date-a-month problem). Leaderboard after risk 4 is decided.
3. Delete the `stitched`, `positioning` and `chains` flags once #24 lands, so the flags list says what the
   app can actually show.
4. One rule for new work: a feature lands only when the committed snapshot can fill it.

## What is working and should stay

- **Honesty in the wording.** Prices say "seen N days ago", never "verified"; the provenance line, the
  "unusually cheap, check live" flag and the hard rejects (`src/rejects.ts`) are the right instincts.
- **The no-estimates rule, applied consistently.** #22 tests that non-DC fares leave every existing export
  byte-identical; #16 refused a synthetic "sum of legs" history; #24 removes all ten estimate paths found
  in #13. The rule now has tests behind it, not just intent.
- **Complete trips as the unit.** #24's definition (one real round trip, or two real one-ways 3-21 days
  apart) is clear and testable, and greys out the 14 one-way-only countries instead of hiding the problem.
- **Budget discipline.** One ledger, 850 a night, hard cap 900, every phase counted; nobody has quietly
  raised it.
- **Evidence labels.** `docs/coverage.md` marks each claim [cache] or [hypothesis] and says what to check
  after the next run. Keep that habit in every doc.
- **The weak rule.** It already treats repeated re-reads as one observation; the same idea fixes risk 3.
- **km-to-go and the antipode pin.** Real geometry, no price involved, and the one thing only this app does.
- **Flags off by default for new work**, with `?flags=` to try them, so unfinished features never reach the
  live site.

## Decisions for Chase

1. What Antipode is for: flexible-date map (cache fits) or fixed-date planner (needs a live source).
2. Whether to sign up for a live source for a few watched trips (Duffel or SerpApi; costs in
   `docs/nondc-prices.md`).
3. What "best" means for the ranking (risk 4, three options).
4. Whether the 64 empty islands and microstates stay in the coverage denominator.
