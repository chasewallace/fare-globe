#!/bin/sh
# Vercel's build command (vercel.json). With DATA_SOURCE=d1 the data comes from Cloudflare D1 first
# (scripts/build-edge.ts, docs/edge-pulls.md); otherwise the build is exactly `npm run build` from the
# committed snapshot, as before.
set -e
if [ "$DATA_SOURCE" = "d1" ]; then
  npx tsx scripts/build-edge.ts
fi
npm run build
