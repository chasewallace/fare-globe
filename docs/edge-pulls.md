# Edge pulls: a free Cloudflare Worker pulls, Vercel rebuilds

Status (Dec 14): built and tested here, **off**. Nothing runs until Chase does the setup below. Picked by the
architecture debate of Dec 13-14 (the plan doc has the arguments). Replaces the GitHub Actions nightly, which
stopped when the account's Actions minutes ran out.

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
  fares exactly as the nightly did, exports `public/api` the same way, plans the rest of today's calls (planner
  routes, then return legs, then the fill), and writes only the changed rows back to D1. The build never calls
  Travelpayouts and needs no Travelpayouts token. If anything fails, the build fails and Vercel keeps the last
  good site.
- The first build seeds D1 from the committed `data/antipode.sqlite`, so nothing is lost.

- The plan also covers the non-DC pull the nightly ran between phase 1 and the fill: saved trips' route needs
  (`trips/`, through the trip engine) and wishlist hop pairs (`data/extra-pairs.json`, when it says `enabled`),
  under the same cap for the UTC day (120 calls with saved trips or pairs). Cells checked today and non-DC calls
  the Worker already claimed count against it. Edit the pairs file and push: the next build picks it up.

What it does not do yet: the dates pull still only runs in the old nightly (`scripts/export-snapshot.ts`), and
NONDC's own Hawaii origins (off by default) are planned only if `NONDC.enabled` is turned on; rare-find and
trip-watch alerts are not sent from the build. Live checks
(`api/verify.ts`) are separate and unchanged.

Result for Chase: prices pulled through the day instead of once a night, and on the site within about 3 hours
of being pulled, up to 6 times a day, for $0. The Travelpayouts quotes themselves are still cached answers,
0 to 7 days old; pulling more often doesn't make a quote younger, it only gets each new one to the globe sooner.

## Setup (Chase, about 20 minutes)

You need a free Cloudflare account. Run these in the repo on your PC (Node 22).

1. Sign up at dash.cloudflare.com (Free plan, no card).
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
7. In `wrangler.toml` set `EDGE_ENABLED = "true"`, then `npx wrangler deploy`.

Check: `npx wrangler tail` shows one line per run with the calls sent; within about 3 hours Vercel shows a
deployment started by the hook.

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
`scripts/vercel-build.sh`, `migrations/0006_edge.sql`, `test/edge.test.ts` (end to end against a fake D1).
