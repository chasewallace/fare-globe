# Live checks: `POST /api/live`

Release 2 (Audit 4, 3.3; Audit 2, 4.9; Audit 3, 4.3). `Check live` runs one Google Flights search through
Chase's free SerpApi account (250 a month) and shows what came back, with the time SerpApi checked it. It
replaces `api/verify.ts`, which is deleted (C48): nothing answers `/api/verify` any more.

The code is `api/live.ts` (one file, no imports). The phone's side of the body is `ui/src/live/contract.ts`.

## Five layers, in this order (C148)

1. **Vercel Authentication** on all deployments: strangers never reach the code.
2. **One firewall rule** in Vercel: `/api/live`, 20 requests a minute per address.
3. **The passcode** in the `x-antipode-pass` header. `VERIFY_PASSCODE` in Vercel must be five random words,
   20 characters or more; a shorter one counts as none, and every request is refused (C46).
4. **Answers kept in D1** (`live_answers`): the same search is answered from there until its `expires_at`
   (1 hour for `list` and `returns`, 24 for `calendar` and `sweep`; C44), for 0 searches.
5. **A slot in the ledger before every search** (`live_spend`, `reserve()`): one SQL statement counts and
   takes the slot, with every number `CAST`, because Cloudflare's HTTP API sends values as text.

| Who | In any 24 hours | In any 31 days |
|---|---|---|
| `tap` (you) | 20 | 240 |
| `build` (daily sweep, tracked trips: P1) | 5 | 75 |
| `rail` (only if decision 6 becomes yes) | 3 | 20 |
| All together | | 240 |

Rolling windows: there is no renewal day. Don't set `SERPAPI_RESET_DAY` (C41); nothing reads it. Leave
`IGNAV_KEY` unset and never add a card there (C50): it charges after 1,000 requests.

## The request

```
POST /api/live   x-antipode-pass: <passcode>
{ "op": "list", "from": ["BWI", "DCA", "IAD"], "to": ["LIS"], "out": "2027-05-08", "back": "2027-05-16", "adults": 1 }
```

- `op`: `list` (every flight out, with Google's usual range) or `returns` (the flights home for one flight
  out: `next` is that flight's `departure_token`). `sellers`, `calendar` and `sweep` are P1; `rail` needs
  decision 6. Anything else is `bad`.
- `from`, `to`: 1 to 7 airport codes each. All three DC airports go in one search. Never a station key.
- `out` any day from today in Hawaii onward (C51); `back` on or after it.
- `adults` 1 to 9 (sent with every search, C135). `stops: 2` means one stop or fewer. `noBasic: true` only when
  both ends are in the US (C53).
- At most 1,000 characters. Unknown fields are dropped. The key is op, airports in alphabetical order, dates,
  nights, adults and stops, so `IAD,BWI,DCA` and `BWI,DCA,IAD` are the same search.

## The answer (always JSON, C47)

| `status` | HTTP | When |
|---|---|---|
| `live` | 200 | `flights` (every flight, each with its legs), `usual`, `google` (SerpApi's own Google link), `checkedAt` (SerpApi's `processed_at`), `left`, `nextAt` |
| `none` | 200 | Google found no flights. Kept for an hour, and it counted |
| `busy` | 429 | The same search is already running: ask again in 3 seconds, 6 times at most |
| `limit` | 429 | No slot, or SerpApi itself would have fewer than 10 left: `nextAt` says when the next one fits |
| `off` | 503 | No `SERPAPI_KEY` yet |
| `denied` | 401 | Wrong, missing or too short passcode. A 401 that isn't JSON is Vercel's login |
| `bad` | 400 | The body |
| `error` | 5xx | D1 failed (no search), SerpApi failed (the slot goes back) or ran out of time (the slot stays) |

SerpApi takes its key in the address only. No address and no error text is ever logged or answered.

## The build

- `list` answers for one adult become fares in the next build (`src/live-fares.ts`, C36), seen when SerpApi
  checked them: every flight, with the whole-trip price Google showed. `sweep` rows only with both dates.
  Never `calendar` (planner only) or `rail`.
- The build asks D1 for those rows; it never copies `live_spend`, `live_answers` or `watches` (C56).
- A day's `list` from all three airports, compared with that day's calendar price for Washington
  (`/m/0rh6k`), says whether Google's calendar counts BWI. The build keeps it in `edge_state` as
  `metro_has_bwi` (Audit 4, 3.4; `src/calendar.ts`).
- The build's own searches (P1) take their slots on D1 as `build` (`scripts/lib/build-budget.ts`, C38).

## Vercel settings

| Variable | Production | Preview |
|---|---|---|
| `DATA_SOURCE` | `d1` | `d1` |
| `CF_ACCOUNT_ID`, `CF_D1_DATABASE_ID` | Yes | The same |
| `CF_API_TOKEN` | D1, Edit | A second token: D1, Read (C10) |
| `VERIFY_PASSCODE` | Five random words, 20 characters or more | No |
| `SERPAPI_KEY` | **Last**, once Release 2 is live (C49) | Never |
| `SERPAPI_DEEP_SEARCH` | `true` only if the playground check answered in under 12 seconds | No |

After adding `SERPAPI_KEY`: redeploy, run one live check by hand against Google, and check that the searches
left drop by one. `curl -i -X POST https://<your site>/api/live` from any computer must get Vercel's login, not
`"denied"`.
