# Coverage gaps (Dec 13, 2026)

What is missing from the globe, why, and what the pull now does about it. Numbers come from the committed
`data/antipode.sqlite` after the first factorial-search run (Dec 13: 161 phase-1 calls + 689 fill calls).
Reproduce with no API calls:

    npx tsx scripts/coverage-report.ts --today 2026-12-13

Labels used below: **[cache]** = shown by the stored fares, search cells and route state. **[hypothesis]** = a
guess the nightly run will confirm or reject; each one says what to look at.

## Denominator

Coverage is measured against **226** countries on the globe that have a commercial airport (`src/coverage.ts`,
`data/commercial-airports.json`), not the ~195 sovereign states. The extra ~30 are territories with airports
(Guernsey, Réunion, Cook Islands...), and most of them are in the no-fare list below.

## Outbound: 115 of 226 have a fare from DC

| Cause | Countries | Label |
|---|---|---|
| Has an outbound fare | 115 | [cache] |
| No fare out, but fares from the country into DC exist | 6 | [cache] source |
| Every city the fill searches asked from WAS, both trip types, all empty | 64 | [cache] source |
| Hub asked from WAS both ways and empty, smaller cities still queued | 41 | [cache] hub; [hypothesis] the rest |
| First city not asked both ways yet | 0 | |
| Rows came back but no valid fare survived the rejects | 0 | [cache] |

- **Inbound only (6):** Gabon, Liberia, Mauritius, Netherlands, Norway, Réunion. The cache holds X -> WAS
  quotes but nothing WAS -> X on any endpoint (sweep, both catch-alls, per-destination calls from WAS and BWI).
  Amsterdam is the striking one: AMS -> DC has 7 rows (4 into WAS, 3 into BWI), DC -> AMS has none. The Travelpayouts cache is built
  from what travellers searched, so direction matters. Source gap; nothing to fix on the pull side.
- **Source, fully checked (64):** mostly one-city islands and microstates (Antigua, Barbados, Malta,
  Luxembourg, Montenegro, Kosovo, Pacific islands...). Every searched city came back empty from WAS both ways,
  and from BWI too for most. Empty cells are re-asked every 10 days, so a fare that appears later is picked up.
- **Hub empty, rest queued (41):** includes **Uruguay**: MVD was asked from WAS and BWI, round trip and
  one-way, all empty; MVD is not in any sweep or catch-all row, and nothing flies MVD -> DC in the cache either.
  PDP (Punta del Este) has not been asked. Also Denmark (CPH empty, AAL asked once), Romania, Ukraine,
  Paraguay, Tunisia, Slovenia, Slovakia, Estonia and 32 more. [hypothesis] smaller cities rarely have a fare
  when the hub has none; the WAS-first ordering below gets through them in about two nights.

**Endpoint overlap [cache].** Of the 115 countries with a fare, 23 came only from the outbound sweep, 10 only
from the one-way catch-all (`/v2/prices/latest`, year, one-way: Honduras, Aruba, Latvia, Trinidad, New
Zealand, Burkina Faso, Oman, Ecuador, Venezuela, Abkhazia) and 5 only from per-destination calls (Zimbabwe,
Israel, Jordan, Nepal, Panama). Each endpoint shows a different slice of the cache, so a missing variant is
worth a few calls. The round-trip catch-all had never been asked.

**Fill yield [cache].** 29 of 689 fill cells returned fares: WAS 27 of 387, **BWI 2 of 302**. WAS route
queries return IAD and DCA departures only, so BWI still has to be asked on its own (its 2 hits, Port of Spain
one-way and Harare round trip, were not in any WAS row), but it is a tenth as productive.

## Return legs: 72 of 115 have a fare home

A country with a fare out and no fare home cannot show a complete trip (the duet/complete-trips work needs
country -> WAS/BWI legs).

| Cause | Countries | Label |
|---|---|---|
| Has a fare into WAS/BWI | 72 | [cache] |
| Asked per route home (combo leg X -> WAS) and empty | 14 | [cache] source, for the cities asked |
| Never asked per route home | 29 | [cache] fixable |

- Asked and empty (14): Australia (SYD, MEL), Bolivia, Chile, Costa Rica, Cuba, Ecuador, Hong Kong, Jamaica
  (KIN, MBJ), Malaysia, Panama, Peru, Philippines, Senegal, Taiwan.
- Never asked (29): Afghanistan, Albania, Aruba, Bangladesh, Burkina Faso, Bulgaria, Bermuda, Côte d'Ivoire,
  Cape Verde, Algeria, Greenland, Gambia, Guinea, Honduras, Croatia, Iraq, Cambodia, Latvia, Saint Martin,
  North Macedonia, Nicaragua, Oman, Seychelles, Sierra Leone, Turks and Caicos, Trinidad, Tanzania, Uganda,
  Zimbabwe.
- [cache] X -> WAS route queries do return BWI arrivals (14 stored rows land at BWI), so one call per city
  covers both home airports.

Also: 16 countries with a fare have no round trip and 32 have no one-way (the fill's tier 2 keeps asking).

## Changes in this branch (pull side only)

1. **Round-trip catch-all.** `seedRoutes` adds `out_catchall:{WAS,BWI}:rt` (`/v2/prices/latest`, year,
   `one_way=false`). +2 calls a night. [hypothesis] adds countries the way the one-way catch-all did (10 of
   its own). Check: countries whose only rows are `out_catchall` round trips.
2. **WAS before BWI in the fill.** A target's cells now go WAS city by city, then BWI city by city (was:
   WAS, BWI per city). Same cells, different order: on tomorrow's plan this moves about 100 calls a night
   from BWI to untried WAS cities. [hypothesis] faster answers for the 41 "hub empty" countries.
3. **Return-leg fill.** Before the outbound fill, `runFillPhase` (src/search.ts) asks city -> WAS one-way,
   every cached date (no `departure_at`), for countries with an outbound fare and no fare home. Cities: the
   ones the outbound fares land in first, then the fill's ranking. Cities a combo leg already asked home in
   the last 10 days are skipped. Cells are stored as `kind='return'` in `search_cells` with the same 3 / 10 day
   recheck, and do not move the outbound fill's country rotation. Capped at `SEARCH.returnMax` = **100**
   calls a night. Dry run on the committed data (empty mocked answers): 43 target countries, 100 cells over 42
   countries on the first night. [hypothesis] some of the 29 never-asked countries gain a fare home.
4. **Gap report.** `src/gaps.ts` (classifier) + `scripts/coverage-report.ts` produce the tables above from
   the SQLite, so the nightly result can be checked without calls.

All of it stays inside the existing budget: `BUDGET` is unchanged (850 a day, hard cap 900, reserve 50), and
every call still goes through `call_ledger` and the client's request cap.

## Call budget split (per UTC day)

| Phase | Calls | Notes |
|---|---|---|
| Sweep: outbound seeds, inbound seeds, catch-alls | up to 78 | 48 outbound + 24 inbound seeds when every month is due, fewer when some are still fresh; catch-alls 6 (was 4) |
| Combo legs (planner) | the rest of the planner's 250 | unchanged |
| Return-leg fill | up to 100 | 100 on the first nights; falls as cells wait 3 / 10 days |
| Outbound fill | everything left, at least 500 | was everything left after phase 1 |
| **Total** | **850** | hard cap 900 untouched; reserve 50 never used by the scheduler |

## Not worth calls (yet)

- **Other markets [cache + earlier probe].** Every stored fare is `market=us`, so the cache cannot show a
  difference. The Part 1 probe compared us with gb (inbound latest, LON -> WAS), ar (BUE -> WAS) and cl
  (SCL -> WAS): byte-identical every time, and SCL -> WAS had no data on any endpoint in either market (code
  comments in `src/config.ts` and `scripts/probe.ts`; the probe report itself is not committed). Four
  identical pairs, including two local markets, say the market does not split this cache. Recommendation: no
  nightly market calls. If Uruguay stays empty after PDP is asked, a one-off of 2 calls (WAS -> MVD round trip
  with `market=uy` and `market=br`) would settle it for outbound routes, which the probe never tested.
- **Nearby airports.** Destination side: the fill already asks every commercial city of a country (up to 12),
  and `nearest-places-matrix` returned nothing for WAS -> BUE in the Part 1 probe (`scripts/analyze.ts`).
  Origin side (PHL, NYC, RIC): those fares would be a second ticket plus a way to get there, which the export
  does not price today and which the no-estimates rule (Dec 13) rules out unless both legs are real fares.
  Needs export and UI work first; parked.
- **Date grid.** Months are not the gap: per-destination calls without `departure_at` return every cached
  date for the route, and the sweep already asks all 12 months. Far months are thin in the cache itself
  (seed fares from DC reach 153 destinations departing in December 2026 but only 19-29 a month for Aug-Nov 2027 [cache]). Per-month destination calls would add dates for
  countries that already have a fare, not new countries.
- **Untested endpoints.** `/v1/prices/cheap` (origin only), `/v1/city-directions` and `/v2/prices/week-matrix`
  were never probed. [hypothesis] they read the same cache. A one-off probe of about 4 calls (WAS origin, each
  endpoint, plus `cheap` WAS -> MVD) would show whether any returns countries the sweep and catch-alls miss;
  only then would they earn a nightly slot.

## What to read after the next nightly run

- `scripts/coverage-report.ts` output: "Never asked per route home" should drop from 29 toward 0; "Hub empty"
  should move into "Every searched city empty" or "Has an outbound fare".
- Export report: `callsByPhase.returns` and `returns.withRows` (return-leg yield), `fill.withRows` (WAS-first
  yield), and any country whose only fares are `out_catchall` round trips.

## Estimates (Dec 13 rule: real observed fares only)

None of the changes above create a price. Two estimate paths exist in the pull area and were left alone,
listed here:

- `scripts/export-snapshot.ts` `saveTopCombos` stores the cheapest combos (including ones whose structure is
  not two real one-ways, marked `kind='estimate'`) in the `combos` table. The planner only uses that table to
  decide which outbound calendars to pull (`desiredRoutes`); nothing from it is shown. Pulling those legs is
  how such a trip gets real fares, so it stays. The combos come from `src/export.ts`, which the complete-trips
  work owns.
- `src/pipeline.ts` `runNightly` (Cloudflare Worker path, not deployed; v1 is the static snapshot) keeps
  `estimate` combos from `src/join.ts`. It is not used by the site. Removing it belongs with the join changes.
