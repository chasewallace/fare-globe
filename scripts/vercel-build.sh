#!/bin/sh
# Vercel's build command (vercel.json). With DATA_SOURCE=d1 the data comes from Cloudflare D1 first
# (scripts/build-edge.ts, docs/edge-pulls.md); otherwise the build is exactly `npm run build` from the
# committed snapshot, as before.
# Only the production build writes back to D1 and sends alerts. Preview builds (pull requests) read D1
# with --dry-run, so a preview shows today's fares but never plans the queue twice or pings twice.
# GitHub Actions is off, so a pull request is checked here: a failure turns its preview red. Production skips the
# tests on purpose. A failing test must never stop the fare refresh.
set -e
if [ "$VERCEL_ENV" = "preview" ]; then
  npm run typecheck
  npx tsc -p tests/e2e/tsconfig.json
  npm run test:unit
  TZ=Pacific/Auckland npm run test:unit
fi
if [ "$DATA_SOURCE" = "d1" ]; then
  if [ -n "$VERCEL_ENV" ] && [ "$VERCEL_ENV" != "production" ]; then
    npx tsx scripts/build-edge.ts --dry-run
  else
    npx tsx scripts/build-edge.ts
  fi
fi
npm run build
if [ "$VERCEL_ENV" = "preview" ] && [ -d .git ]; then npm run secret-scan; fi # last, because it reads dist/ too
