# Live fare sources (checked Dec 13-14, 2026)

"Live" here means one fresh search for one exact trip (airports and both dates), shown with the time it was
checked. The globe itself still comes from the free Travelpayouts cache (quotes 0-7 days old); live searches
confirm the trips worth acting on. The pipeline plan (where pulls run now that GitHub Actions minutes are out)
is in the architecture plan doc; this page covers the live sources. Release 2 replaced `api/verify.ts` with `api/live.ts`: see [live-checks.md](live-checks.md). It uses SerpApi only; leave `IGNAV_KEY` unset (Audit 4 C50).

## What "all the flights" can and can't mean

A live search prices one route on one pair of dates. One round trip a day to each of the ~226 countries with a
commercial airport is about 6,800 searches a month; every departure day for six months at four trip lengths is
about 160,000 per pass. Nothing free, or near $4.50 a month, comes close. So:

- **Every country, every day**: from the free cache (as now), with each quote's age shown.
- **Live**: the trips you tap, plus (planned) rare finds before they're pushed, watched trips and the top of
  the list. Free: about 12 a day. With $4.50 a month on Ignav: about 75 more a day.

## Ranked

| # | Source | Free | Paid | Live? | Terms for this use | Verdict |
|---|---|---|---|---|---|---|
| 1 | [SerpApi](https://serpapi.com/pricing) (Google Flights results) | 250 a month, 50 an hour; repeats within an hour free | $25 for 1,000 | Yes | Its terms don't limit the free plan to non-commercial use. It collects Google's results itself; Google sued it, and the court dismissed Google's DMCA claims again around Nov 10, 2026 ([MediaPost](https://www.mediapost.com/publications/article/419346/judge-sides-against-google-in-scraping-battle-with.html)); Google may amend | **First in line** (built, PR #35) |
| 2 | [Ignav](https://ignav.com/pricing) | 1,000 requests **once**, no card | **$2 per 1,000**, no minimum, monthly spend limit you set | Yes ("verified" prices; its cheapest-dates calendar is labelled estimates, so not used) | [Terms](https://ignav.com/terms) allow storing and publishing returned fares; source not disclosed; young company | **Second in line** (built here); **the $4.50 pick** |
| 3 | [FlightPowers](https://flightpowers.com/pricing) via RapidAPI (Google Flights) | 50 a month, hard cap, no card | $10 for 2,500 | Yes | Terms page not reviewed; display-string responses (`"Berlin (BER)"`) | Backup, not built |
| 4 | [HasData](https://hasdata.com/prices) (Google Flights) | 1,000 credits a month at 15 per search = ~66 | $49 a month | Yes | Response schema undocumented | Backup, not built |
| 5 | SearchApi / FlightAPI.io / Scrapingdog | 100 once / 20 / ~20 a month | $40+ | Yes | | Too small to matter |
| 6 | [Duffel](https://duffel.com/pricing) | none without bookings | ~$0.005 a search | Yes, airline-direct | **Out**: its services agreement bars use "for metasearch purposes" | Ruled out |
| 7 | [Apify](https://apify.com/pricing) Google Flights actors | $5 of usage a month, no card | per row | Yes | **Flagged**: you run the scraper yourself, against Google's terms | Not built |
| 8 | Open-source Google Flights clients (e.g. fast-flights) | free | | Yes | **Flagged**: direct scraping against Google's terms | Not built |
| 9 | Travelpayouts White Label | free | | Live search pages | Display only on your own subdomain; no data comes back | Not useful for the globe |
| - | Amadeus Self-Service / Kiwi Tequila / Skyscanner / Aviasales real-time | | | | Shut down Jul 17 2026 / invite-only / partners only / needs 50,000 monthly users | Closed |

Free recurring total if every small tier were wired up: about 356 searches a month. Built here: SerpApi (240)
and Ignav (1,000 once, then whatever spend limit you set).

None of these were tested against real DC trips tonight: no keys exist yet, and serpapi.com and ignav.com
aren't reachable from the machine this was built on. Tests use hand-made samples shaped after each vendor's
documented examples.

## What `api/verify.ts` did (deleted in Release 2, Audit 4 C48)

Per ticket, the sources are tried in order (`LIVE_ORDER`, default `serpapi,ignav`):

1. A source out of searches (SerpApi at 240 used this month; Ignav answering 402 "free requests used" or 429
   "spend limit reached") or failing hands the ticket to the next one.
2. "Gone" from the first source is asked again on the next, so one source's miss doesn't hide a trip.
3. The answer is "used up" only when every source is out, and an error only when no source answered.
4. Each answer names its source. An Ignav round trip matches both flights (same airports, same days); a
   SerpApi round-trip price is Google's figure for the outbound shown, and the card says "return flight not
   picked yet".
5. Only USD, "verified" prices count. Anything else is an error, never a converted or estimated price.

## Turning Ignav on (Chase)

These steps make an account in your name, so they're yours.

1. Sign up at https://ignav.com/signup and confirm your email. No card is needed for the first 1,000 requests.
   Copy the API key from your account.
2. In Vercel: project `fare-globe` → Settings → Environment Variables → add `IGNAV_KEY`, tick Production, save,
   then redeploy. (Historical: Release 2 does not use Ignav. See [live-checks.md](live-checks.md).)
3. With both SerpApi and Ignav set, SerpApi goes first. To put Ignav first, add `LIVE_ORDER=ignav,serpapi`.
4. When the 1,000 run out, Ignav answers "free requests used" and the card says the month's checks are used up.
   To keep going for at most $4.50 a month: add a payment method in Ignav and **set its monthly spend limit to
   $4.50 before anything else**. That's about 2,250 checks a month.
