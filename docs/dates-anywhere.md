# Date selection, "anywhere" mode and fresher fares

Dec 13, 2026. Branch `duet/dates-anywhere`, based on `duet/integration` (PR #29).

Chase's asks: date selection and an "anywhere" mode without paying for API keys, and live enough data that
cheap fares aren't days old. The rules stay as they are: **no estimates anywhere**. Only real observed fares,
every price a complete trip from DC back to DC (one round-trip ticket, or "2 tickets": a real one-way out and a
real one-way home), operator "from" fares don't count, and every price says how old it is.

## Short version

- **Date selection and Anywhere already exist** on #29: the Anywhere / Country / Dates views, a date filter
  (exact day, ±3 days, whole month, window) that filters the globe and the list, and per-month date files
  (`public/api/dates/YYYY-MM.json`). What's missing is **data**: the sweep returns one date per destination per
  month, so most date choices show nothing.
- **There is no free live fare source.** Every free API is a cache of other people's searches (Travelpayouts),
  and every live search API is paid, invite-only or needs a big audience. So the live check is a one-tap
  hand-off: the same trip and dates opened as a new search on Google Flights.
- This PR adds, each behind its own switch and **all off by default**:
  1. `DATES_PULL` (backend): a dense sweep plus per-route date calendars for countries that already have
     fares, inside the nightly cap.
  2. Daytime refresh runs (`DATES_REFRESH` repo variable): three short runs a day re-read the cheapest
     countries from the cache.
  3. `FRESH` (backend): build trips only from fares found in the last N days (3 suggested).
  4. `monthPicker` (UI): month chips on the Anywhere list, "Any time · Dec 26 · Jan 27 …", each with the
     number of countries that have a complete trip that month.
  5. `liveCheck` (UI): every list row shows its age ("seen 2 days ago") and a "Check live" link that opens
     the same trip and dates on Google Flights.

## 1. What #29 already has

| Piece | Where | State |
|---|---|---|
| Anywhere list (cheapest complete trip per country, ranked) | `ui/src/views.ts` home, view `anywhere` | works |
| Date filter (`?d=&r=&flex=`: exact, ±3, month, window) | `ui/src/dates.ts` | works; filters globe and list |
| Date files per month | `scripts/export-snapshot.ts` → `public/api/dates/YYYY-MM.json` | written nightly |
| Card: "seen N days ago", Check live (Aviasales), Compare (Google Flights) | `ui/src/views.ts` card | works; per-ticket links for 2 tickets |
| List rows | `rowHtml` | price and dates only; no age, no live link |

Measured on the committed snapshot (pulled Dec 13, 02:34–06:22 UTC, one night):

| Measure | Value |
|---|---|
| Dates per route-month from the sweeps (out_seed, in_seed, catch-alls) | exactly 1.0 (the `unique=true` artifact) |
| Dates per route-month from per-route calls, one-way | 2.67 on average, 24 at most |
| Dates per route-month from per-route calls, round trip | 1.33 on average, 4 at most |
| Countries with a complete trip, by departure month | Dec 65 · Jan 59 · Feb 45 · Mar 33 · Apr 23 · May 14 · Jun 16 · Jul 14 · Aug 10 · Sep 9 · Oct 8 · Nov 6 |
| ±3-day departure window, Jan–Jun 2027 | 9.5 countries on average (0 to 33) |
| A one-week trip, ±3 days at both ends | 3.8 countries on average (0 to 17) |

So a whole month works today for the next three or four months, and a specific week mostly doesn't.

## 2. Free sources, and whether any is live

| Source | Live? | Free? | Verdict |
|---|---|---|---|
| Travelpayouts Data API (`prices_for_dates`, `grouped_prices`, `get_latest_prices`, month/week matrix, calendar) ([docs](https://support.travelpayouts.com/hc/en-us/articles/203956163)) | No: a cache of searches made on Aviasales. Quotes are kept about 7 days; ours were 0–7 days old, about 4 on average | Yes, with the token we have | What we use. Limits are per minute only ([rate limits](https://support.travelpayouts.com/hc/en-us/articles/4402565416594)): 600/min for v3, 300/min for latest and month matrix, 60/min for week matrix. No daily cap is documented, so 850/900 a night is our own budget |
| Aviasales real-time search API ([docs](https://support.travelpayouts.com/hc/en-us/articles/30565016140434)) | Yes | Free, but only for partners with 50,000 monthly users | Out of reach |
| Amadeus Self-Service | Was | Had a free tier | Shut down July 17, 2026 |
| Kiwi Tequila | Yes | Was free | Invite-only since May 2024 |
| Skyscanner partner API | Yes | Free for partners | Partners with over 100k monthly users only |
| Duffel | Yes | No: searches are charged when bookings are rare (about $0.005 a search under 1 booking per 1,500 searches) | Paid; Chase said no paid keys |
| Google Flights | Yes | No public API | Scraping excluded; we only link to it |

**No free live source exists today.** The best we can do is read the free cache more often and more widely, hide
old quotes if Chase wants, and make the live price one tap away.

## 3. What this PR adds

### Backend: `DATES_PULL` (src/config.ts, src/datespull.ts)

- **Dense sweep** (`denseSweep`): the outbound sweep asks `unique=false`, so the cache returns every cached date
  per destination, not one. Same number of calls.
- **Per-route date calendars**: for each country that already has a DC fare, cheapest first, its two busiest
  cities get up to four calls each, every cached date in one call (no `departure_at`):
  round trip WAS→city, one-way city→WAS (the ticket home for "2 tickets"), one-way WAS→city, and round trip
  BWI→city where a BWI fare was seen. Round-robin, one call per country per round, so the budget spreads over
  countries before it goes deep.
- **Rotation** (`search_cells`, kind `dates`): a call with fares is repeated after 20 hours, an empty one after
  7 days.
- Fares go into the same `fares` table; complete trips are built from them by `src/complete.ts` exactly as
  before. Nothing new is shown that isn't a real quote.

### Daytime refresh (`.github/workflows/refresh.yml`, `--refresh`)

Runs at 03:00, 15:00 and 21:00 UTC (10 PM, 10 AM, 4 PM in DC) when the repo variable `DATES_REFRESH` is `true`.
Each run only re-reads the cheapest 30 countries' cells that are at least 5 hours old, at most 60 calls, then
rebuilds and commits `public/api`. With the variable on, the nightly run drops to 670 calls, so a day stays at
850.

### Freshness filter: `FRESH` (`--fresh`)

With `FRESH.enabled`, trips are built only from fares found in the last `maxAgeDays` days (3 suggested). Older
quotes stay in SQLite (price history keeps them) but are not shown. From the Dec 13 snapshot, countries with a
round trip from DC by the age of the quote:

| Max age | 2 days | 3 days | 4 days | 7 days |
|---|---|---|---|---|
| Countries | 56 | 71 | 77 | 99 |

Without `FRESH`, a fare stays on the globe until it departs or is 120 days old (`RETENTION_DAYS`), with its age
shown.

### UI: `monthPicker` and `liveCheck` (src/flags.ts, ui/src/when.ts)

- `monthPicker`: month chips above the Anywhere list. A chip sets the date filter to that whole month, so the
  globe and list show each country's cheapest complete trip departing that month, ranked. The number on a chip
  is how many countries have one. "Any time" clears it.
- `liveCheck`: every list row gets "seen N days ago" and a "Check live" link: a new Google Flights search for
  the same airports and dates (a multi-city search for the two tickets of a "2 tickets" trip). That search is
  the live price. The row's own price is still the cached quote it was built from.

Try them on the live site with `?flags=+monthPicker,+liveCheck`.

## 4. Call plan

The nightly cap stays 850 (hard cap 900). With `DATES_PULL` on:

| Phase | Calls | Change |
|---|---|---|
| Sweep + combo legs (phase 1) | ≤ 250 | same count, now `unique=false` |
| Non-DC (PR #22), when on | ≤ 60 | unchanged |
| Dates calendars | ≤ 300 | new, taken from the fill |
| Return legs (PR #20) | ≤ 100 | unchanged |
| Fill | the rest | smaller |
| Daytime refresh (if `DATES_REFRESH`) | 3 × ≤ 60 | nightly drops to 670 |

About 99 countries × 2 cities × 3–4 calls is roughly 700 dates cells, so 300 a night asks every cell every two to
three nights.

## 5. What to expect

These are estimates from one night of data, not measurements.

- **After 1 night**: one-way dates per route roughly double or triple (2.7 against 1.0 measured for per-route
  calls); round-trip dates rise less (1.3 against 1.0). Whole months fill in first; a ±3-day window goes from
  about 9.5 countries to perhaps 15–20 in the next few months.
- **After 7 nights**: every dates cell has been asked two or three times. Because quotes expire from the cache
  after about a week, this is roughly the steady state: no more countries appear just from waiting.
  More "2 tickets" trips appear, since both one-ways now have several dates to pair.
- **After 30 nights**: about the same as a week if `FRESH` is on. Without it, old quotes pile up (up to 120
  days), so more dates show but more of them are stale, each with its age.
- **Freshness**: a quote is as old as the last time someone searched that route on Aviasales, usually 0–7
  days. Refresh runs pick up a new quote for the cheapest countries within about 6 hours of it landing in the
  cache, but nothing free can make the cache search again. With `FRESH` at 3 days, every price shown is at most
  3 days old. For the live price, tap "Check live".

Far months stay thin whatever we do: the cache had 230 round-trip quotes for December and 18 for November 2027.

## 6. Decisions for Chase

1. Turn on `DATES_PULL.enabled` (more dates, smaller fill for countries with no fare yet).
2. Turn on `FRESH`, and pick the age: 3 days keeps about 71 countries, 7 days about 99.
3. Set the `DATES_REFRESH` repo variable: three more bot commits a day to `main`, and the repo grows faster.
4. Whether to raise the self-imposed 850 a night: Travelpayouts only documents per-minute limits.
5. Turn on `monthPicker` and `liveCheck` in `src/flags.ts` once the data looks right.

## 7. A live check when you tap a trip (deeper pass, Dec 13)

A nightly sweep needs hundreds of calls; checking one trip when Chase taps it needs one or two. That opens up
free tiers that are far too small for the sweep. Checked Dec 13, 2026:

| Option | Free quota | Live, with dates? | Open to sign-up? | Verdict |
|---|---|---|---|---|
| [SerpApi Google Flights](https://serpapi.com/google-flights-api) ([pricing](https://serpapi.com/pricing), [terms](https://serpapi.com/legal)) | 250 successful searches a month, 50 an hour; failed and cached searches are free; repeats of the same query within an hour come from its cache at no cost | Yes: a fresh Google Flights search, round trip (`type=1`), one-way (`type=2`), multi-city (`type=3`), USD | Yes, self-serve | **Best fit.** Terms don't limit free plans to non-commercial use. Its "Legal Shield" is not on the free plan |
| FlightPowers (Google Flights data, via RapidAPI) ([guide](https://flightpowers.com/guides/google-flights-api)) | 50 searches a month, hard cap, no card (its own page also says 10 in one place) | Yes, round trip in one request | Yes | Backup; a fifth of SerpApi's quota |
| [SearchApi](https://www.searchapi.io/pricing) | 100 free searches at sign-up, no card; the page doesn't say they renew | Has a Google Flights engine | Yes | Likely one-time; not enough to rely on |
| [FlightAPI.io](https://www.flightapi.io/) | 20 free calls, no card | Round trip supported | Yes | One-time trial |
| Aviasales real-time search ([docs](https://support.travelpayouts.com/hc/en-us/articles/30565016140434)) | Free | Yes | Only with 50,000 monthly users | Out of reach |
| Duffel ([excess search](https://help.duffel.com/hc/en-gb/articles/4412912264466-What-is-Excess-Search)) | Free searches = bookings × 1,500 | Yes (test mode is fake data) | Yes | With no bookings every live search looks chargeable at about $0.005: paid |
| Amadeus Self-Service | n/a | n/a | Shut down July 17, 2026 | Gone |
| Kiwi Tequila | n/a | n/a | Invite-only | Out |
| Skyscanner | n/a | n/a | Partners only | Out |

Scraping Google Flights or Aviasales ourselves stays ruled out. SerpApi and FlightPowers are third-party
services that collect Google Flights results themselves; using their API is covered by their terms, not by
anything we run against Google.

### What it allows

One round-trip check = 1 search. A "2 tickets" trip = 2 one-way searches. 250 a month is about 8 round-trip
checks a day, or 4 "2 tickets" checks. A second tap on the same trip within the hour is free (SerpApi's cache).

### What Chase would sign up for

1. A free SerpApi account (no card was mentioned on the pricing page).
2. In Vercel, an environment variable `SERPAPI_KEY` with that key, set by Chase; it never goes in the repo.
3. A second variable `VERIFY_PASSCODE`, so the public site can't spend his 250 searches: the button only works
   on a device where he has entered the passcode once.

### "Verify live" flow (historical: replaced by `POST /api/live` in Release 2, see [live-checks.md](live-checks.md))

1. On a trip's card, Chase taps **Verify live**.
2. The page calls a Vercel serverless function `/api/verify` with the trip's airports and dates, plus the
   passcode from his device. The function checks the passcode and the inputs (IATA codes, real dates, a return
   date for a round trip) and keeps a monthly count, refusing at 240 so the free tier is never exceeded.
3. It makes one SerpApi `google_flights` search (`type=1`, `currency=USD`) for the same airports and dates, or
   two one-way searches for "2 tickets", and takes the cheapest result.
4. The card shows one of three answers:
   - **Still there:** "Live $612 · checked 2:14 PM" (the confirmed price and the time).
   - **Changed:** "Now $780 live · checked 2:14 PM", next to the cached $612 and its age.
   - **Gone:** "No flights found for these dates now."
5. "Check live" (Google Flights) stays as the free fallback when the month's searches are used up.

The live answer is a real price from a fresh search, so it fits "no estimates". Nothing is shown that the
search didn't return.

Before building: confirm in SerpApi's playground that a round-trip search's price is the whole round trip
(its example labels each result "Round trip", which suggests it is).

Not done here: `grouped_prices` (cheapest per day for a route) could give a full calendar per call, but its
response shape is untested with our token; worth a one-call probe before relying on it.
