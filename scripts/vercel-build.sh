#!/bin/sh
# Vercel's build command (vercel.json). With DATA_SOURCE=d1 the data comes from Cloudflare D1 first
# (scripts/build-edge.ts, docs/edge-pulls.md); otherwise the build is exactly `npm run build` from the
# committed snapshot, as before.
# Only the production build writes back to D1 and sends alerts. Preview builds (pull requests) read D1
# with --dry-run, so a preview shows today's fares but never plans the queue twice or pings twice.
set -e
if [ "$DATA_SOURCE" = "d1" ]; then
  if [ -n "$VERCEL_ENV" ] && [ "$VERCEL_ENV" != "production" ]; then
    npx tsx scripts/build-edge.ts --dry-run
  else
    npx tsx scripts/build-edge.ts
  fi
fi
npm run build
