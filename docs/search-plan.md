# Nightly search plan (factorial search, sweep first, then fill)

Code: `src/planner.ts` + `src/pipeline.ts` (phase 1), `src/search.ts` (phase 2), `src/coverage.ts` (weak rule,
coverage), `scripts/export-snapshot.ts` (runs both, then the export). Constants: `BUDGET`, `SEARCH`, `WEAK` in
`src/config.ts`.

## Why not a per-cell grid

A full grid of {WAS, BWI} x ~1,000 destination cities x 12 months x {RT, OW} is ~50,000 cells, about two
months per pass at 850 calls a night. Two facts make most of it unnecessary:

1. A `prices_for_dates` call with **no destination** returns every destination with a cached fare for that
   origin, month and trip type. 48 such calls cover the whole grid for whatever the cache already holds.
2. A `prices_for_dates` call with a destination and **no `departure_at`** returns every cached date for the
   route, all 12 months at once. So a per-destination cell is {origin} x {city} x {RT, OW}: the month
   dimension costs nothing.

So the night is: sweep everything cheaply, then spend the rest only where the sweep came back empty or weak.

## Phase 1: sweep (and combo legs), capped at `SEARCH.plannedMax` = 250 calls

The existing planner queue, highest priority first:

| Unit | Count | Notes |
|---|---|---|
| Outbound sweep, `prices_for_dates`, origin WAS / BWI, no destination, month, `one_way` true / false, `limit=1000` | 2 x 12 x 2 = **48** | WAS = IAD + DCA; BWI is its own city code. Paged when a response is capped at 1,000 rows (each page is one more call, up to 3 pages); no capped response has been seen (about 30 rows per call). |
| Inbound sweep, `get_latest_prices`, destination WAS / BWI, month | 2 x 12 = **24** | inbound one-ways, for the combo join |
| Catch-alls, `/v2/prices/latest`, origin / destination WAS / BWI, whole year | **4** | |
| Combo legs (`in_route` B->WAS, `out_route` WAS->A) | rest of the 250 | refresh every 3 days each |

Near months (0-5) are due daily, far months (6-11) twice a week, so the sweep is **76 calls** on a night when
everything is due and about **50** on a typical night. Each sweep call is recorded as a `search_cells` row
(`kind='sweep'`).

## Phase 2: fill, everything left (about 600-775 calls a night)

Targets, from the fares in the DB after phase 1 (rejects applied):

- tier 0: a country with a commercial airport and **no fare at all**, both trip types;
- tier 1: a trip type whose best fare is **weak** (see below);
- tier 2: a trip type **missing** while the other one has a fare (e.g. one-way only, no round trip).

Countries already holding a non-weak RT and OW fare are not targets; the sweep re-checks them every night.

A fill cell = origin {WAS, BWI} x destination city x trip type, all cached dates in one call. Cities per
country: hubs (`HUBS` in config) first, then cities already seen in fare data (most rows first), then the
static ranking from `data/commercial-airports.json` (up to 12 cities per country). Within a country the
cells go city by city, WAS before BWI.

Order: tier, then the country checked longest ago (`country_search.last_checked`, never-checked first),
then round-robin: every target gets one cell before any target gets a second. A cell is not asked again for
3 days if it returned fares, 10 days if it was empty (`SEARCH.recheckDays`, `recheckEmptyDays`).

State persisted in SQLite per cell (`search_cells`: last checked, rows, best price and its dates, checks,
empty streak) and per country (`country_search`: last fill check, fill calls so far, best RT / OW after the
last export, weak flags), so the rotation carries across nights.

## Call math

Budget: **850 calls per UTC day** (`BUDGET.dailyScheduled`), 50 reserve, hard cap 900. Both phases count in
`call_ledger`, so a second run on the same UTC day only gets what is left. `--max-calls` can lower it, never
raise it.

| | Calls / night |
|---|---|
| Sweep (seeds + catch-alls) | 50-76 |
| Combo legs | up to 250 - sweep (174-200) |
| Fill | 850 - phase 1, so about 600-775 |

Fill universe today: 226 countries with a commercial airport on the globe, 1,217 searchable cities, so
1,217 x 2 origins x 2 trip types = **4,868 cells** in total. Only the cells of target countries are ever
asked.

- **Every country with a commercial airport checked: night 1.** The sweep asks every destination every
  night; the fill's first round gives every target (at most 2 x 226 = 452 trip types, 230 at the start: 115
  countries with no fare x 2) one per-destination call, which fits in one night's fill budget.
- **Every city of every no-fare country checked: about 3 nights.** Before this change 115 countries had no
  fare; their cities make 1,532 cells, at about 650 fill calls a night = 2.4 nights. Tier-2 cells (the RT of
  one-way-only countries, about 75) add about one night of cells at the start and shrink as RT fares appear.
- A cell that came back empty waits 10 days, so a country with nothing anywhere is re-asked city by city
  about every 10 days, and a country that keeps getting fares drops out of the targets entirely.

Compare: the per-cell grid with months would be 4,868 x 12 = 58,000 cells, about 70 nights per pass.

## Weak prices

`weak: true` on a country's best fare of a trip type only when BOTH hold (Duet's rule):

1. **single observation**: every fare seen for that country and trip type was found on one search day
   (the fare's `found_at` / `search_date` day). One search that quoted two holiday-week itineraries is one
   observation; the same itinerary quoted on two different days is two. Nights of price history do not
   count: the sweep re-reads the same cached quote every night, and the first real fill showed
   per-destination calls returning the very quotes the sweep already had; and
2. it is **>= 40% above the median** of the same-trip best fares of the **5 nearest countries** with a fare
   (distance between the best fares' destination airports; needs at least 3 such countries).

A single observation alone is not weak, so the first weeks of data are not muted. Weak fares are never
hidden; the UI adds a muted "limited data" tag. Kenya's $2,097 RT meets both conditions: after the first
fill its fares are that itinerary (quoted from WAS and BWI) plus a $2,895 Dec 18-31 one, all from one
Dec 8 search, against a neighbour median well under $1,500.

## Measured: first real run (Dec 13, 2026)

The sweep had already run at 02:34 UTC that day (161 calls: 48 outbound sweep, 24 inbound, 4 catch-alls,
85 combo legs), so the ledger left 850 - 161 = **689** calls, all spent on the fill (173 countries, 302
targets, 689 cells). Today's total: 850.

| | Before | After |
|---|---|---|
| Countries with any fare (of 226) | 111 | 115 |
| with a round trip | 96 | 99 |
| with a one-way | 81 | 83 |
| weak | 26 | 25 |

Only **29 of 689 fill cells returned fares** (38 fares). The per-destination calls mostly returned the same
cached quotes the sweep already had, and countries the sweep missed mostly have nothing in the
Travelpayouts cache from WAS or BWI at all. The fill is limited by the cache, not by the budget: 1,532 cells
for the no-fare countries will be worked through in about 2-3 more nights, then empty cells wait 10 days.
If yield stays this low, the better use of the fill budget is more itineraries for countries that already
have a fare (more dates for the date input), which would need the target rule widened.

## Coverage

Coverage is measured against countries with a commercial airport, not all 242 countries on the globe
(many are territories with no scheduled service). The list (`data/commercial-airports.json`) is built by
`scripts/build-commercial.ts` from the Travelpayouts static `airports.json` (the same source as
`data/geo.json`): rows with `iata_type == "airport"` and `flightable == true` (Travelpayouts marks an airport
flightable when airline schedules it sells use it), whose city resolves in `data/geo.json`. Heliports, rail
and bus stations and harbours are excluded. That gives 237 countries; minus the US and its territories and
codes not on the globe (AB, AX, KX, NY, SJ), **226** countries form the denominator. The 16 globe countries
without one: AD, AQ, BL, GS, HM, IO, LI, MC, PN, PS, SM, TF, TK, VA, XP, ZZ.

The export writes the counts to `globe.json` (`coverage`) and prints them in the export report.

## Storage: keep the committed SQLite on main

The nightly workflow commits `data/antipode.sqlite` (about 2 MB after VACUUM) to main, which is how fares,
price history, the planner state and now the fill rotation survive between runs. Duet suggested the Actions
cache or a separate data branch instead. Assessment:

- **Is the current approach broken? No.** It works, it is atomic with the JSON it produced (one commit), and
  every night's state is recoverable from git.
- **Its real cost** is repository growth: one ~2 MB binary blob per night, roughly 0.7 GB a year of history,
  and a bot commit on main each night.
- **Actions cache**: entries are evicted after 7 days without access and under the 10 GB per-repo limit, are
  scoped per branch, and a cache miss silently starts from an empty DB. That would reset the fill rotation,
  the 14-day price history behind the deal flag and the weak rule's history check. Not worth that risk.
- **Separate data branch**: keeps binary churn off main, but still grows the repo the same way unless it is
  force-pushed as a single commit, and splits one atomic commit into two pushes. It also needs a new branch,
  which this change does not create.

Recommendation: keep committing to main for now. Revisit when the repo passes ~500 MB; the cheapest fix then
is a data branch force-pushed with a single commit each night (no history growth), with the JSON still
committed to main.
