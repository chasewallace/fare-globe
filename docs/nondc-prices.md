# Real prices for origins outside DC (Dec 13, 2026)

Goal: real observed fares that start outside DC (Honolulu -> Tokyo for the trip builder's case 1), so a whole
trip that starts and ends in DC can be priced from real fares only. Code: `src/nondc.ts`, `NONDC` in
`src/config.ts`, wiring in `scripts/export-snapshot.ts`, one-off probe `scripts/nondc-probe.ts`, tests in
`test/nondc.test.ts`.

**Rule (Chase, Dec 13): no estimates anywhere.** Nothing here makes a price. Every stored row is a fare
Travelpayouts returned. A non-DC fare is never shown on its own: it is a piece of a whole DC trip, and only
the trip builder (behind its flag) will chain such pieces. The existing exports (globe, country, combos,
dates, cheapest) ignore every fare without DC at one end; `test/nondc.test.ts` checks that their files are
byte-identical with and without non-DC fares in the DB.

## Where the data stands [measured on the committed `data/antipode.sqlite`]

- 3,607 fares, **every one starts or ends in DC** (WAS/BWI). Zero fares from HNL, OGG, KOA or LIH to
  anywhere, and zero non-DC pairs at all. Nothing has ever asked a non-DC origin.
- DC <-> West Coast and Hawaii legs exist: WAS/BWI -> HNL (9 fares, from $288), -> OGG (3), -> LAX/SFO/SEA,
  and LAX/SFO/SEA -> WAS/BWI inbound. So DC -> HNL and Asia -> DC are already pulled; **HNL -> Asia is the
  missing piece.**
- Whether the Travelpayouts cache holds HNL -> Asia at all is unknown until a call is made. The cache is
  built from what Aviasales users searched, and direction matters (coverage found AMS -> DC cached and
  DC -> AMS not). The first nightly run after this lands answers it (see "What to read" below).

## Sources checked

| Source | Real observed prices? | Non-DC origins | Sign-up / cost | Verdict |
|---|---|---|---|---|
| **Travelpayouts Data API** (in use) | Yes, cached from Aviasales user searches, kept 2-7 days | Any IATA city as `origin` | Token already in Actions secrets; no new sign-up | **Built** (below) |
| Aviasales Flights Search API (real-time) | Yes, live | Yes | Needs 50,000 monthly active users, 100 requests/hour per IP, booking links only on click | Not available to this project |
| Amadeus Self-Service | Was live | Yes | Self-Service portal decommissioned in 2026; enterprise access on request only | Gone |
| Kiwi Tequila | Was live | Yes | Public access ended May 30, 2024; invitation-only partners | Gone |
| **Duffel** | Yes, live airline offers | Yes | **Sign-up + payment details.** Searches are free up to 1,500 per booking; with no bookings every search is "excess" at about $0.005 each (their example), so ~30 searches a night is ~$4.50 a month. Storage/display terms not checked (behind sign-up) | **Chase decides** |
| **SerpApi Google Flights** | Yes (Google Flights results) | Yes | **Sign-up + API key.** Free plan 250 searches/month (~8 a day), Starter $25/month for 1,000. It scrapes Google; whether that fits Google's terms is SerpApi's position, not verified here | **Chase decides** |

Sources: [Travelpayouts Data API](https://support.travelpayouts.com/hc/en-us/articles/203956163),
[Data API access](https://support.travelpayouts.com/hc/en-us/articles/203956083-Requirements-for-Aviasales-data-API-access),
[rate limits](https://support.travelpayouts.com/hc/en-us/articles/4402565416594),
[Flights Search API](https://support.travelpayouts.com/hc/en-us/articles/30565016140434),
[Amadeus shutdown](https://ignav.com/docs/amadeus-self-service-shutdown),
[Kiwi Tequila](https://ignav.com/docs/kiwi-tequila-alternative),
[Duffel excess search](https://help.duffel.com/hc/en-gb/articles/4412912264466-What-is-Excess-Search),
[SerpApi pricing](https://serpapi.com/pricing). Read Dec 13, 2026.

Travelpayouts terms: the Data API page asks for a token and recommends the data "to inform users and generate
content pages", which is how Antipode already uses it; asking another origin is the same use. The network's
general terms do not mention the Data API. Rate limits are **per minute** (600/min for `prices_for_dates`),
not per day, so **850 a night is this project's own cap**, not Travelpayouts'. It stays as is.

### Travelpayouts options for non-DC origins

- **Endpoints already used for DC work for any origin.** `prices_for_dates` with no destination returns every
  cached destination for an origin and month; with a destination and no `departure_at` it returns every
  cached date for the route; `/v2/prices/latest` with `period_type=year` returns one row per destination.
- **Markets.** The Part 1 probe found us / gb / ar / cl byte-identical for DC routes. For Hawaii -> Asia the
  people searching are more likely on the Japanese or Korean sites, so `market=jp` / `kr` might hold rows
  `us` does not. Untested, so not nightly: `scripts/nondc-probe.ts` asks HNL -> TYO in us and jp, HNL -> SEL
  in kr, and TYO's catch-all in jp.
- **Untested endpoints.** `/v1/prices/cheap`, `/v1/city-directions`, `/aviasales/v3/get_latest_prices`
  grouped by direction, and `/aviasales/v3/grouped_prices` (cheapest per day for a route). [hypothesis] they
  read the same cache. The probe asks each once for HNL.
- **Denser nightly batch.** Fits without touching `BUDGET`: the outbound fill is the lowest-yield phase (29 of
  689 cells returned fares on Dec 13), so non-DC calls come out of it.

## What this branch builds

A non-DC phase in the nightly export, after phase 1 (sweep + combo legs) and before the fill, capped at
`NONDC.nightlyMax` = **60** calls. **It sits behind a feature flag that is off by default** (`NONDC.enabled =
false`): until it is turned on, the nightly makes no non-DC calls and the fill keeps its full budget. It only calls Travelpayouts with the existing token and client (request
cap, throttle, `currency=usd`, explicit `market=us`, token only in the header), records every call in
`call_ledger`, and stores cells in `search_cells` (`kind='nondc'`) so the rotation survives in the committed
SQLite.

| Cell | Call | Origins (default) | Re-asked |
|---|---|---|---|
| catch-all | `/v2/prices/latest`, origin, year, one-way: one row per destination | HNL, OGG, KOA, LIH, LAX, SFO, SEA | daily |
| sweep | `prices_for_dates`, origin, one month, no destination, `unique=false` (every cached date) | HNL, 12 months | near months (0-5) daily, far months twice a week |
| route | `prices_for_dates`, origin + destination, no `departure_at` (all dates) | HNL -> TYO, OSA, SEL, TPE, MNL, SGN, HAN | 3 days after rows, 10 after empty (same as the fill) |

Order within the cap: catch-alls, near-month sweeps, routes (never asked first, then least recently asked),
far-month sweeps. One-ways only: each trip-builder leg is its own ticket, and a non-DC round trip would also
be picked up by the stitched rungs on the country cards (`src/stitched.ts`), which would change what the
site shows. Fares are stored with `source='nondc'`.

LAX/SFO/SEA are the via-hub fallback the trip-builder spec (§6.2) names for Hawaii -> Asia; one catch-all
each is the cheapest way to have those pieces ready. OGG/KOA/LIH get a catch-all only (one call shows every
destination they have).

**Call math** (simulated over 28 nights with `planNonDc` and the default config):

| | Calls |
|---|---|
| First night | 26 (7 catch-alls + 12 sweeps + 7 routes) |
| Typical night | 13-20, average 15 (all empty) to 17 (all with rows) |
| Worst night | 26 |
| Cap | 60 (`NONDC.nightlyMax`), headroom for trip-builder needs |

### How it fits next to PR #20 (duet/coverage) within 850 a night

| Phase | Calls / night | Branch |
|---|---|---|
| Sweep: seeds + catch-alls (incl. the new RT catch-all) | up to 78 | coverage |
| Combo legs | rest of the planner's 250 | unchanged |
| **Non-DC origins** | **up to 60, typically 15** | **this branch** |
| Return-leg fill | up to 100 | coverage |
| Outbound fill | everything left: at least 440 (about 485 when phase 1 uses its full 250 and non-DC its typical 15) | coverage (was "at least 500") |
| **Total** | **850**, hard cap 900 and reserve 50 untouched | |

No constant in `BUDGET` or `SEARCH` changes. The fill's budget is already computed from what is left in the
ledger (`scheduledRemaining`), so it shrinks by exactly what the non-DC phase spent; nothing in coverage's
code has to change. Merge note: both branches edit `scripts/export-snapshot.ts` next to the phase-2 block.
This branch only inserts a block after the phase-1 loop and adds lines elsewhere, so the second to land
should rebase cleanly or with a one-hunk fix; the new phase stays between phase 1 and coverage's
`runFillPhase`.

### Trip builder (PR #15 spec)

The spec's §6.2 plans origin sweeps, targeted routes and via-hub sweeps for saved trips, with its own
`TRIPS.nightlyMax` = 120 out of the fill. Recommendation: tb-watches passes its `routeNeeds` to
`runNonDc(..., { needs })` (an origin sweep is `{ from }`, a route is `{ from, to }`) instead of building a
second puller, and the two share one cap (raise `NONDC.nightlyMax` to 120 then, not 60 + 120). `needs` are
deduplicated against the config's cells. tb-engine's legs export (§5.1) should include `source='nondc'`
fares, which are already in `fares` and pass `src/rejects.ts` like any other.

## What Chase decides

1. **Duffel or SerpApi** (sign-up, payment or API key): only if the first nights show the Travelpayouts cache
   has no HNL -> Asia. Neither is wired; nothing here calls them.
2. **The probe** (`TRAVELPAYOUTS_TOKEN=... npx tsx scripts/nondc-probe.ts`, 12 calls, capped at 16, prints
   rows per endpoint and market, writes nothing). Optional: the nightly answers the main question anyway;
   the probe answers whether `jp` / `kr` markets or the untested endpoints add rows.
3. **Turning it on**: it is off by default. Set `NONDC.enabled = true` in `src/config.ts`, or add `--nondc`
   to the export command in `.github/workflows/nightly.yml`. `--no-nondc` always turns it off. The call math
   and budget table above apply once it is on.

## What to read after the next nightly run

- Export log line `non-DC: N calls (budget B), X/Y cells with fares, F fares, origins with fares: ...` and
  `nondc` in the export report JSON.
- `SELECT origin_city, dest_city, count(*), min(price_usd) FROM fares WHERE source = 'nondc' GROUP BY 1, 2`.
- `SELECT cell_key, rows, best_price FROM search_cells WHERE kind = 'nondc' ORDER BY cell_key`: which
  catch-alls, months and routes came back empty.
- If HNL comes back empty on every cell for a week, the Travelpayouts cache does not cover it and item 1
  above is the decision.
