# Edge pulls: a free Cloudflare Worker pulls, Vercel rebuilds

Status (Dec 14): built and tested here, **off**. Nothing runs until Chase does the setup below. Picked by the
architecture debate of Dec 13-14 (the plan doc has the arguments). Replaces the whole GitHub Actions nightly
(pulls, dates pull, daytime re-checks, rare-find and saved-trip alerts), which stopped when the account's
Actions minutes ran out. With this on, the GitHub workflows can stay off for good.

## What it does

- A Cloudflare Worker (free plan) wakes every 10 minutes, takes the next few calls from a queue in Cloudflare
  D1, fetches them from Travelpayouts with the token in a header, and stores each answer as text. It spreads
  what is left of the day's 850 calls over the rest of the UTC day (about 6 a run, never more than 12, so at
  most 72 an hour, under the 200 an hour per IP that Travelpayouts asks for). It never parses or plans, so it
  stays inside the free plan's 10 ms of CPU a run. A 429 stops it for 30 minutes. Hard cap 900 a UTC day.
- When 24 answers are waiting and 3 hours have passed since the last rebuild (or the queue is done), it calls a
  Vercel deploy hook. At most 6 rebuilds a UTC day. A daily cron at 00:20 UTC rebuilds once more so each new
  UTC day gets its plan.
- The Vercel build (`DATA_SOURCE=d1`, `scripts/vercel-build.sh`) copies D1 into SQLite, files the answers into
  fares exactly as the nightly did, exports `public/api` the same way, runs the nightly's two alert steps on the
  fresh data (below), plans the rest of today's calls, and writes only the changed rows back to D1. The build never calls
  Travelpayouts and needs no Travelpayouts token. If anything fails, the build fails and Vercel keeps the last
  good site.
- The first build seeds D1 from the committed `data/antipode.sqlite`, so nothing is lost.

- Each build plans in the nightly's order, all inside the one 850 for the UTC day:
  1. daytime re-checks of the cheapest trips (the old 3-a-day refresh run), only when `DATES_REFRESH` is `true`
     in Vercel: up to 60 a build and 180 a day, each cell at most every 5 hours;
  2. planner routes;
  3. saved-trip and wishlist hops (below);
  4. the dates pull (dense month sweeps and per-route date fills), when `DATES_PULL.enabled` is on in
     `src/config.ts`, as the nightly: up to 300 a day;
  5. return legs, then the fill with whatever is left.
  Calls the Worker already made today count against each step's own cap, so rebuilds never plan a step twice.
- Alerts: every production build runs the rare-find check (`scripts/alerts.ts`) and the saved-trip watch
  (`scripts/trip-watch.ts`, which also writes `public/api/trips/`), just as the nightly did after its pull. Both
  send only when `ALERTS_ENABLED` is `true` and `NTFY_TOPIC` is set in Vercel. Running them up to 7 times a
  day sends nothing twice: a fare already seen is not new again, and a trip alerts at most once a day. Their
  memory (`alert_finds`, `alert_observations`, `trip_watch`) lives in D1 (`migrations/0007_alerts.sql`). An
  alert error is logged and never fails the build.
- Preview builds (pull requests) read D1 with `--dry-run`: they show today's fares but write nothing back,
  plan nothing and send no alerts. Only the production build does.
- **Previews need their own D1 settings (Audit 4 C10).** Prices hide after 7 days, so a preview built from the
  committed December snapshot is empty. Give Preview `DATA_SOURCE=d1`, `CF_ACCOUNT_ID`, `CF_D1_DATABASE_ID` and a
  **second, read-only** `CF_API_TOKEN` (D1, Read). Never the SerpApi key, the passcode or the writing token.
- **Merging doesn't deploy the Worker (C12).** After a release that touches `src/worker.ts`, `src/edge/` or
  `EDGE`, run `npx wrangler deploy` yourself.
- **Every price is at most 7 days old (C16, C27).** The export builds only from fares found in the last 7 days.
  If none is left, the build fails and Vercel keeps the last good site; the phone hides what has aged since.

- The plan also covers the non-DC pull the nightly ran between phase 1 and the fill: saved trips' route needs
  (`trips/`, through the trip engine) and wishlist hop pairs (`data/extra-pairs.json`, when it says `enabled`),
  under the same cap for the UTC day (120 calls with saved trips or pairs). Cells checked today and non-DC calls
  the Worker already claimed count against it. Edit the pairs file and push: the next build picks it up.

NONDC's own Hawaii origins (off by default) are planned only if `NONDC.enabled` is turned on. Live checks
(`api/live.ts`, [live-checks.md](live-checks.md)) are separate: the build only asks D1 for their `list`
answers, files them as fares and never copies the live tables.

## Dry run (no keys, no account)

`npm run edge:dry-run` runs the whole thing for one simulated UTC day in about 10 seconds: the Worker's real cron
handler every 10 minutes plus the 00:20 backstop, and the real build each time the Worker fires the hook. D1 is
a SQLite file behind a fake Cloudflare API (`scripts/lib/fake-d1.ts`). There are no recorded raw Travelpayouts
responses, so each Travelpayouts URL is answered from the real fares in `data/antipode.sqlite` reshaped into that
endpoint's answer (`scripts/lib/tp-replay.ts`); nothing is invented. The deploy hook and ntfy are captured, never
sent. It exits 1 if a rule breaks: over 850 calls a day, over 6 hook builds, the token in a URL, any host other
than Travelpayouts, the hook and ntfy, or a step over its own cap. Options: `--hours 6`, `--no-dates`,
`--no-refresh`, `--no-alerts`, `--no-wishlist`. The report is in `.edge-dry-run/report.json`.

Dec 14 run (dates on, re-checks on, wishlist on): 145 Worker runs, 850 calls (180 re-checks, 255 planner routes,
12 wishlist hops, 300 dates, 100 return legs, 3 fill), 5 hook builds plus the backstop, every rule held.

Result for Chase: prices pulled through the day instead of once a night, and on the site within about 3 hours
of being pulled, up to 6 times a day, for $0. The Travelpayouts quotes themselves are still cached answers,
0 to 7 days old; pulling more often doesn't make a quote younger, it only gets each new one to the globe sooner.

## Setup (Chase, about 20 minutes)

You need a free Cloudflare account. Run these in the repo on your PC (Node 22).

1. Sign up at dash.cloudflare.com (Free plan, no card), then open Workers & Pages once. That creates the
   account's workers.dev subdomain. Cloudflare won't register cron schedules without one (error 10063), even
   though this Worker has `workers_dev = false`.
2. `npx wrangler login`, then `npx wrangler d1 create fare-globe`. Paste the `database_id` it prints into
   `wrangler.toml` in place of `REPLACE_ME`.
3. `npx wrangler secret put TRAVELPAYOUTS_TOKEN` and paste the same token the GitHub secret holds.
4. Cloudflare dashboard, My Profile, API Tokens, Create Token, Custom token: permission Account · D1 · Edit,
   your account only. Copy the token.
5. Vercel, fare-globe, Settings, Environment Variables, Production: `DATA_SOURCE` = `d1`, `CF_ACCOUNT_ID` = your
   account id (dashboard sidebar), `CF_D1_DATABASE_ID` = the id from step 2, `CF_API_TOKEN` = the token from step 4.
   Redeploy. The build log should say "D1 has no fares yet: seeding" and "plan YYYY-MM-DD: ... queued".
6. Vercel, Settings, Git, Deploy Hooks: create one for `main`, copy its URL, then
   `npx wrangler secret put DEPLOY_HOOK_URL` and paste it.
7. Optional, same place as step 5: `DATES_REFRESH` = `true` for the daytime re-checks, and `ALERTS_ENABLED` =
   `true` plus `NTFY_TOPIC` = your ntfy topic for rare-find and saved-trip pings (the same values the GitHub
   workflow used).
8. Before turning it on, `npm run edge:dry-run` should end with "edge dry run OK".
9. In `wrangler.toml` set `EDGE_ENABLED = "true"`, then `npx wrangler deploy`. The output must end with
   "Deployed fare-globe-pulls triggers" and the two lines `schedule: */10 * * * *` and `schedule: 20 0 * * *`.
   If it says "Trigger configuration ... was only partially updated", the Worker uploaded but has no schedule
   and will never run: fix the error it names (10063 = step 1's subdomain) and deploy again.

Check: the Worker's Settings, Triggers lists both schedules; `npx wrangler tail` shows one line per run with
the calls sent (`"calls":6,"stored":6,"errors":[]`); within about 3 hours Vercel shows a deployment started by
the hook. Zero invocations and "No cron triggers configured" means step 9 didn't register the schedules.

Turn it off: `EDGE_ENABLED = "false"` and `npx wrangler deploy`. Remove `DATA_SOURCE` in Vercel to build from
the committed snapshot again. Don't run this and the GitHub nightly at the same time: they keep separate call
counts and together could pass the daily cap.

## Free-plan numbers it stays inside

| Limit | Free plan | This uses |
|---|---|---|
| Worker cron runs | 100k requests/day, 5 crons | 145 runs/day, 2 crons |
| Worker subrequests | 50 per run | at most 12 + 1 hook |
| Worker CPU | 10 ms per run | no parsing; about 6 fetches a run |
| D1 rows written | 100k/day | about 2.5k by the Worker + the changed rows of up to 7 builds |
| D1 rows read | 5M/day | about 10k per build + small counts every 10 minutes |
| D1 storage | 5 GB | about 5 MB of fares; answers deleted after each build |
| Vercel deployments | 100/day, 60 hook calls/hour | at most 7/day |
| Travelpayouts | 200/hour per IP (FAQ) | at most 72/hour, 850/day |

## Files

`src/edge/pull.ts` (Worker batch and rebuild rule), `src/worker.ts`, `wrangler.toml`, `src/edge/ingest.ts`,
`src/edge/plan.ts`, `src/edge/jobs.ts`, `scripts/build-edge.ts`, `scripts/lib/d1-rest.ts`,
`scripts/vercel-build.sh`, `migrations/0006_edge.sql`, `migrations/0007_alerts.sql`, `scripts/edge-dry-run.ts`,
`scripts/lib/fake-d1.ts`, `scripts/lib/tp-replay.ts`, `test/edge.test.ts` and `test/edge-full.test.ts` (end to end
against a fake D1).
