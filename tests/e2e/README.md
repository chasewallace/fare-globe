# iPhone e2e suite

Playwright WebKit at iPhone sizes, against the production build (`vite preview`) and the committed
snapshot in `public/api`. No network calls beyond the local server.

```
npx playwright install --with-deps webkit   # once per machine
npm run test:e2e                            # all four iPhone projects
npm run test:e2e -- --project=iphone-se-safari
```

Projects: iPhone 15 in a Safari tab (393×659), iPhone 15 home-screen app (393×852, insets 59/34),
iPhone SE in a Safari tab (375×548), iPhone SE home-screen app (375×667, inset 20).

Knobs: `E2E_MIN_FPS` (default 10), `E2E_MAX_LOAD_MS` (default 10000), `E2E_PORT` (default 4173).
Load time and frame rate are written to each test's annotations in the HTML report.

## What this can't prove

Playwright's WebKit on Linux or macOS is not iOS Safari. A real iPhone still has to check:

- Real standalone launch from the home screen (here it is faked: `display-mode`, `navigator.standalone`
  and the safe-area insets are stubbed), the launch image, and the status bar style.
- GPU frame rate. Numbers here come from software or desktop GL and are indicative only.
- The iOS date picker UI itself. Tests set the field's value; they don't drive the wheel or calendar.
- WebGL context loss under real memory pressure or after backgrounding. Tests force it with
  `WEBGL_lose_context`, which exercises the restore and rebuild paths but not iOS's timing.
- Touch: the sheet is dragged with the mouse path, which shares the gesture code with touch.

## In CI

`.github/workflows/e2e-iphone.yml` runs this suite on every pull request (ubuntu, WebKit installed with
`npx playwright install --with-deps webkit`). CI has no GPU, so WebGL runs in software at a few frames a
second: the workflow sets `E2E_MIN_FPS=1` (catches a frozen globe only) and the waits in `fixtures.ts`
count animation frames, not wall-clock time. The no-estimates checks run as their own step, so a red
guard doesn't hide the rest of the suite. On failure the HTML report and traces are uploaded as an artifact.
