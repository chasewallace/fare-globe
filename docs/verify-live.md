# Verify live

A **Verify live** button on a trip's card. One tap runs one fresh Google Flights search for the same airports
and the same dates (two one-way searches for a "2 tickets" trip) through Chase's free SerpApi account, and the
card shows what came back:

- **Still there:** "Live $612, same as shown · checked 2:14 PM"
- **Changed:** "Live now $655 · checked 2:14 PM" (the cached price and its age stay on the row above it)
- **Gone:** "Gone: no flights for these dates now · checked 2:14 PM"
- **Used up:** "This month's live checks are used up. Check live still works."

Since Dec 14 it can also use **Ignav** as a second source (key `IGNAV_KEY`), tried when SerpApi is out of
searches, fails or finds nothing: see [live-sources.md](live-sources.md) for the ranking and setup. With SerpApi
the card adds "return flight not picked yet" (its round-trip price is Google's figure for the outbound shown);
an Ignav answer matches both flights. Every answer names its source.

It is off by default (`FLAGS.verifyLive`), and it stays hidden until it is set up: without the key, the passcode
in Vercel, or the passcode on the device, the card shows only "Check live" (the Google Flights hand-off from
PR #34). Research and the comparison of free live sources are in [dates-anywhere.md §7](dates-anywhere.md#7-a-live-check-when-you-tap-a-trip-deeper-pass-dec-13).

## What Chase does (once)

These steps are Chase's: they make an account in his name and put his key and passcode in his Vercel project.
Nothing in the repo holds either value.

1. **Make the free SerpApi account.** Go to https://serpapi.com/users/sign_up?plan=free (the free plan's link on
   https://serpapi.com/pricing), sign up, and confirm the email. The free plan is 250 searches a month; the
   pricing page doesn't say whether it asks for a card. Read the terms before agreeing to them. Then sign in at
   https://serpapi.com/dashboard, find your **API key** in your account, and copy it.
2. **Add the two settings in Vercel.** In the Vercel dashboard open the project `fare-globe` → **Settings** →
   **Environment Variables**, and add:
   - `SERPAPI_KEY` = the key from step 1.
   - `VERIFY_PASSCODE` = a passphrase you make up: at least 4 random words or 20 characters, not one you use
     anywhere else. It stops anyone else who opens the site from spending your 250 searches. The code that
     checks it is in this repository, and `/api/verify` has no rate limit, so the passphrase's length is the
     only thing that slows a guesser (Vercel Authentication on the deployment is the other lock).

   Tick **Production** only (a preview build can run code from a pull request), save, then **Redeploy** the latest
   deployment so the function sees the new settings.
3. **Put the passcode on your phone, once.** Open
   `https://fare-globe.vercel.app/?flags=verifyLive#verify=YOUR-PASSCODE` on the phone (spaces as `%20`).
   The page keeps the passcode on that device and wipes it from the address bar at once; a `#` part is never
   sent to any server. Every device needs this once.
4. **Turn it on.** `?flags=verifyLive` turns it on for that visit. To have it on for good, change
   `verifyLive: false` to `true` in `src/flags.ts` (a one-line PR).

To turn it off again, delete `SERPAPI_KEY` in Vercel and redeploy: the button disappears and nothing is spent.

## How it works

- `ui/src/verify-live.ts` builds the trip from the card (round trip: airports + both dates; "2 tickets": the two
  one-ways), shows the button, and `POST`s `{ passcode, trip }` to `/api/verify`. It uses POST because the
  offline service worker caches `GET /api/*`.
- `api/verify.ts` is a Vercel function. It holds the key; the browser never sees it. In order:
  1. No `VERIFY_PASSCODE`, or neither `SERPAPI_KEY` nor `IGNAV_KEY` set → `off` (the page then hides the button).
  2. Wrong passcode → `denied`, and the page forgets the passcode on that device.
  3. Checks the trip: three-letter airport codes, real days, not in the past, home on or after the day out, and
     a "2 tickets" trip's second ticket leaves from where the first lands.
  4. A result for the same trip in the last hour → returned again, no search.
  5. Asks SerpApi's Account API (free, doesn't count as a search) how many searches were used this month.
     If this check would go past **240**, it stops with `limit` and searches nothing. That keeps 10 of the free
     250 in hand, so the free plan is never exceeded.
  6. Runs one `google_flights` search per ticket, in USD: `type=1` with `return_date` for a round trip,
     `type=2` for each one-way. For "2 tickets", if the first ticket is gone the second isn't searched.
  7. Keeps only results that are the same trip: the search ran for the same dates, the first flight leaves the
     same airport on the same day, and the last flight lands at the same airport. A flight from DCA when the
     card says IAD, a flight the next day, or one landing in Porto when the card says Lisbon is ignored. The
     cheapest of what is left is the live price; for "2 tickets" the two are added.
  8. Nothing left → `gone`. A failed call → `error` with **Try again**; errors are never cached or shown as a
     price.
- Each answer is kept for an hour on the device (localStorage) and in the warm function; SerpApi also answers a
  repeat of the same search within an hour from its own cache at no cost.
- `vercel.json` sends `/api/verify` to the function before the catch-all rule that serves the static
  `/api/*.json` snapshot.

What a month buys: about 8 round-trip checks a day, or 4 "2 tickets" checks.

## Tests

`test/verify.test.ts` and `ui/src/verify-live.test.ts` run against sample SerpApi answers in
`test/fixtures/serpapi/`. **Those samples were written by hand in the shape of SerpApi's documented example
answers; they are not recordings of live calls** (no key was available, and none was used). Prices in them are
made up. The tests check: the decoy results (other airport, next day, other city) are ignored; the sum for
"2 tickets"; `gone` on no results; the 240 stop at 240 used and for "2 tickets" at 239; the hour cache; off,
denied and errors; and the key only ever going to serpapi.com.

## Check after setup

The first real check is worth comparing against Google Flights by hand ("Check live" on the same card), to
confirm two things the samples can't: that a round-trip search's price is the whole round trip (SerpApi's
example labels each result "Round trip", which suggests it is), and that airport codes and times come back in
the shape the matching expects. If the first answer is `gone` for a trip Google Flights clearly shows, the
matching is too strict and needs a look before relying on it.
