#!/bin/sh
# Every check, in order; stops at the first failure.  sh scripts/gate.sh 1   (Release 1)   sh scripts/gate.sh   (after it)
# No WebKit here?  BROWSER=chromium CHROME_PATH=/usr/bin/google-chrome sh scripts/gate.sh
set -e
npm run typecheck
npx tsc -p tests/e2e/tsconfig.json
npm test
TZ=Pacific/Auckland npm run test:unit
npm run build
npm run secret-scan
C=tests/e2e/playwright.config.ts
if [ "$BROWSER" = "chromium" ]; then C=tests/e2e/chromium.config.ts; export E2E_MIN_FPS=1; fi
SIZES="--project iphone-17-pro-max-home-screen --project iphone-se-home-screen"
if [ "$1" = "1" ]; then # Release 2 fixes the other four
  exec npx playwright test -c $C gate.spec.ts login-wall.spec.ts $SIZES --grep-invert "draws nothing|sideways swipe|a finger on the globe|no WebGL"
fi
# Audit 3's limit, measured as it did: brotli, without the sample data
node -e 'const z=require("zlib"),f=require("fs"),d="dist/assets/";let n=0;for(const x of f.readdirSync(d))if(x.endsWith(".js"))n+=z.brotliCompressSync(f.readFileSync(d+x)).length;console.log("JavaScript",Math.round(n/1000),"KB, limit 380");process.exit(n>380000?1:0)'
npx playwright test -c $C gate.spec.ts login-wall.spec.ts $SIZES
npx playwright test -c $C dates.spec.ts globe.spec.ts new-features.spec.ts no-estimates.spec.ts sheet.spec.ts standalone.spec.ts
