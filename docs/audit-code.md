# Code audit: failed runs, main and open PRs (Dec 13, 2026)

Audited `main` at `4c44580` and the open PR branches as of 15:50 UTC. Read-only. No live Travelpayouts calls. Tests, typecheck and build were run on every branch at 18:30 UTC (section 5). CI facts come from the GitHub Actions logs.

## 1. Failed GitHub Actions runs

Every failed run is the `e2e-iphone` workflow on PR #17 (`duet/iphone-qa`). `nightly-export` has run once (manual dispatch, success). No other branch has CI.

| Run | Commit | Failed | Cause | Kind |
|---|---|---|---|---|
| [49125883819](https://github.com/chasewallace/fare-globe/actions/runs/49125883819) | 8ebf841 | globe fps, globe context-loss, sheet drag, notch layout, no-estimates (all 4 projects) | First run of a new suite: test thresholds, the sheet bug below, estimates in main's data | Tests + app + data |
| [49127836084](https://github.com/chasewallace/fare-globe/actions/runs/49127836084) | f2fbde4 | Same set, plus the new "No-estimates guard" step | As above | Tests + app + data |
| [49128847499](https://github.com/chasewallace/fare-globe/actions/runs/49128847499) | a263962 | Sheet drag (3 of 4 projects); no-estimates guard | See A and B | App + data |
| [49129844959](https://github.com/chasewallace/fare-globe/actions/runs/49129844959) | a41111d | Sheet drag (3 of 4 projects) | See A | App |
| [49131041281](https://github.com/chasewallace/fare-globe/actions/runs/49131041281) | 99c92ef | No-estimates guard only (sheet drag now passes, 58 passed) | See B | Data |

None of the failures come from a missing secret or the runner environment.

**A. Sheet drag from full to half fails (app bug, mouse path only).** `tests/e2e/sheet.spec.ts` first drags up by `vh*0.5`, which ends the pointer about 60 px above the viewport on iPhone 15 Safari, SE Safari and SE home screen. On iPhone 15 home screen it stays inside, and that's the only project that passes. The next drag's log in run 49129844959 shows `mousedown` then a single `mousemove` and nothing more, so the page stops getting mouse events mid-drag. That fits WebKit starting a native text drag: `ui/src/sheet.ts:39-41` never calls `preventDefault()` on `mousedown`, and `.sheet` has no `user-select: none`. Real iPhones use the touch path and aren't affected, but desktop mouse users are.
Fix: `e.preventDefault();` in the mousedown handler right after the `closest("button, a, input, label")` return. Optionally clamp `dragSheet` targets in `tests/e2e/fixtures.ts` to `[1, vh-1]`.
Update: 99c92ef clears the text selection in the test helper before each drag, and the sheet test now passes on all four projects. That confirms the cause, but the fix is in the test, so a desktop mouse user can still hit it. The app fix above is still worth making.

**B. No-estimates guard fails (correct failure, data on main).** `tests/e2e/no-estimates.spec.ts` finds 1,084 estimate paths in main's `public/api` (for example `combos/BE.json .combos[0].options[0] estimate: true, structure rt-b-ground-start`) and "Estimate"/"~$" on the MX, CA, CO, SV, DO, BZ, GT and BS cards. Re-running the same walk on `duet/complete-trips` data gives 0.
Fix: none to the guard. Merge #24 (complete-trips) first. The `pull_request` run tests the merge with main, so the guard clears by itself. Don't add `continue-on-error`.

**C. Nightly schedule never fired.** `nightly.yml` landed on main around 02:35 UTC Dec 13 with `cron: "0 9 * * *"`. No scheduled run exists, only the 02:52 manual one. That run also used the older step (`npm run export` without `--max-calls 850`) and made 0 calls, because its pull cursor was already at 161/161. GitHub doesn't say why it skipped; new workflows sometimes miss their first slots. Check that tonight's 09:00 run appears. If it doesn't, re-save the workflow or dispatch it by hand.

## 2. Findings, ranked

### Critical

1. **main `.github/workflows/nightly.yml:46-61`, `scripts/export-snapshot.ts:93`: the 900-call hard cap can be broken.** The day's call ledger lives only in the committed SQLite. If anything fails after the export (build, or `git push origin HEAD:main` rejected because main moved during the up-to-45-minute run), the spent calls are never committed. A same-day rerun reads the old ledger (`report.ledgerBefore = (await getLedger(d, utcDay(now()))).scheduled`) and can spend another 850. With many PRs merging into main, a rejected push is likely. *Fix open in #36 (Dec 13): today's call count is kept in an Actions cache as well as the ledger, the next run takes the larger of the two and stops at 900, and the SQLite is pushed even when a later step fails.*
   Fix: `git pull --rebase` before the push and commit the SQLite in an `if: always()` step. Or keep the per-day count outside git (Actions cache keyed by UTC day) and refuse to pull at 850 or more.

2. **main: estimates and lone one-way prices are live (rules 1 and 2).** `src/trips.ts:80,93,104,112` produce `"est., two one-ways"`, `open-jaw-estimate` and `bus back (~$… est.)`. `src/export.ts:143` writes `cheapestOneWay`, and `cheapest` can be a one-way. 130 committed `public/api/combos/*.json` files carry `"estimate": true`. Only #24 removes this.
   Fix: merge #24 before any feature PR.

### High

3. **main `nightly.yml:36`: a data-dependent test can lock the nightly in permanent failure.** `npm test` runs before the export and includes tests that read the committed snapshot: `ui/src/selection.test.ts:33-34` (`toContain("AR")`, `> 100`), `test/ground.test.ts:100` (`> 50`), `ui/src/window.test.ts` (`> 10`). In #24, `test/complete-trips.test.ts:54` needs `> 90` priced trips (the snapshot has 101) and `:98` dereferences `globe.countries.SX.cheapestTrip!`. One thin night makes the next night's tests fail. The export then never runs, so the data never recovers. *Fix open in #36 (Dec 13): unit tests run before the export, tests that read the snapshot run after it.*
   Fix: run unit tests before the export and the snapshot checks after it, against the new snapshot.

4. **#22 nondc-prices `src/config.ts:103`: the flag is on by default (rule 5).** `NONDC = { enabled: true, nightlyMax: 60 }` spends up to 60 calls a night even with the trip builder off. #26 inherits it. **Resolved (checked Dec 13 at f0446e7, merged to main through #29): `NONDC.enabled` is now `false`.**
   Fix: `enabled: false`.

5. **#14 rare-find `src/alerts.ts:138` and `nightly.yml`: alerts on one-ways and non-DC routes, and has no flag (rules 1 and 5).** `candidatesFromFares` keys every route with no check for a DC origin or a return date, and the push text can say "one-way". The step turns on whenever `NTFY_TOPIC` exists. **Resolved (checked Dec 13 at f6695de, merged to main through #29): alerts sit behind the `ALERTS_ENABLED` repo variable, off by default, cover only DC round trips (`returnDate !== null` and a DC origin), compare within the same route and departure month, and fire on new fares only.**
   Fix: filter to `HOME_CITIES.has(originCity) && returnDate !== null` (better: complete-trip totals) and add an off-by-default flag.

6. **#21 surface-routes: estimates survive, and operator prices can count as fares (rules 2 and 4).** `src/trips.ts:90,177` still emit `"est., two one-ways"` with `estimate: true`. Its own `test/ground.test.ts:116` asserts `!o.estimate`, so it fails once a combo is priced. `src/surface/combos.ts:27` accepts `priceKind: "fare"`, but `SurfaceRoute` has no travel-date field, so an undated "from" price passes.
   Fix: build pairs as `estimate: false` with the 3-21 day rule, and require a dated fare on ground legs.

7. **#25 tb-engine `src/tripbuilder/engine.ts:54-72`: arrival dates can read a day early.** `arrivalOf` uses the origin's clock, so DC→Europe or HNL→Tokyo lands "the same day". The next ticket can then be allowed on the real arrival day, which is the same-day self-transfer the spec forbids, and "arrive by" checks can pass a late trip.
   Fix: without a destination time zone, take the date at UTC+14, or add a day for flights over 8 h.

8. **#27 tb-ui `ui/src/tripbuilder/engine.ts:14-24`: the UI is never wired to the engine.** No branch calls `setTripPricer` or `setPlaceLookup`, so with the flag on (outside `?fixtures=1`) every search throws `NoPricerError`.
   Fix: call both in `main.ts` with tb-engine's `staticLegSource` + `priceTrip` and the tb-airports index.

9. **Most feature branches break once #24 lands.** #24 deletes `ui/src/trip.ts`, `ui/src/triptype.ts`, `Combo`/`CombosResponse`, `setTrip`, `.seg-trip` and `public/api/combos/*`, and narrows `Structure`. Code that depends on them:
   - leaderboard: `rank.ts:21-33`, `load.ts:59`
   - twists: `surprise.ts:23`, `main.ts:859`
   - us-states: `state-views.ts:9`, `states.ts:87`
   - date-heatmap: `main.ts:695`
   - price-history: `views.ts`
   - integration: inherits leaderboard and twists, and keeps `FLAGS.stitched: true`

   Fix: rebase each branch on #24 after it merges. The leaderboard needs rebuilding on two-ticket rows.

10. **#2 twists `weekends.ts:41`: two-ticket trips show as one round trip (rule 3).** After #24, 80 of 413 dated rows are `kind: "two-one-ways"` with `type: "rt"`. Weekend escapes would show them as `IAD ⇄ VKO` with no "2 tickets" label.
    Fix: read `row.kind` and label them.

### Medium

11. **Three flag registries.** #21 and #16 each add `src/flags.ts` with incompatible APIs (`FLAGS/flagOn` vs `FEATURES/applyFlagParam`). #30 adds `ui/src/flags.ts`. #2, #19, #18, #31, #23 and #27 append to the old block in `ui/src/views.ts`. Every pairing conflicts.
    Fix: pick one registry (integration's `src/flags.ts`) and rebase the flag lines onto it.
12. **Backend features with no flag (rule 5).** #20 coverage: `src/planner.ts:45` round-trip catch-all seed, `src/config.ts:56` `returnMax: 100`. #16: `scripts/export-snapshot.ts:162` always writes `public/api/history/*`. #29 integration inherits all three plus the ntfy step.
    Fix: gate each behind an off-by-default flag.
13. **#16 price-history `ui/src/history/model.ts:13`.** After #24, a "2 tickets" total is rated against single round-trip-ticket history under the same `DC-X-rt` key.
    Fix: skip the rating for `two-one-ways`.
14. **#27, #26 `?flags=+tripBuilder` doesn't turn the flag on.** `URLSearchParams` decodes `+` as a space and the name isn't trimmed, so the ntfy alert link opens the page with the builder off.
    Fix: trim, or use `?flags=tripBuilder`.
15. **#26 tb-watches `src/tripbuilder/plan.ts:85`: legs that start or end in DC are dropped from targeted pulls.** Saved DC trips never trigger a call, so their blank grid cells stay blank.
    Fix: send them to the per-route fill.
16. **#25 `engine.ts:197-200`: `includeOptional` is ignored**, so optional airports such as HOU are never priced. **`engine.ts:470-481`: flex-grid rows are matched on departure but built from arrival dates**, so one row is always blank.
17. **#25 with #28 `engine.ts:417-425`: islands and region cities count as "alternate airports" with a 0 h drive.** For example, "Fly from OGG instead of HNL · save $X after 0m drive".
    Fix: apply the rule only to cities with a `drive` entry.
18. **#26 `scripts/trip-watch.ts:115-119`: one bad trip file wipes that trip's watch state and history.**
    Fix: keep ids from bad filenames too.
19. **#14 `scripts/alerts.ts`: the +3h/+8h follow-up pings are cancelled only at the next nightly (~24 h later)**, so a fare that's gone still gets pinged.
20. **#17 iphone-qa: two checks that can no longer fail.** The workflow sets `E2E_MIN_FPS: "1"`, and `globe.spec.ts:30,51,81` `test.skip(!hasWebGL)` would let the globe suite pass green with no WebGL.
    Fix: under `CI`, assert WebGL instead of skipping, and say in the test name that fps is recorded only.
21. **#2 twists: on iPhone SE Safari the 4th map button sits about 18 px under the half sheet.** `.map-buttons` has no z-index.

### Low

22. **#17 guard:** `\bestimated\b` probably matches #24's own copy "Nothing is estimated." (`views.ts:348`) on no-way-home cards. Unverified.
23. **#18 offline `snapshot.ts:104-108`:** deletes `standard-4096.jpg` from every cache on each save, so iPhones re-download it and never have it offline.
    Fix: limit the delete to `offline-snapshot-*` caches.
24. **#21 with its flag off:** `saveTopCombos([])` empties the `combos` table and drops the planner's per-route pulls, so the off flag still changes what gets pulled.
25. **#14 `scripts/alerts.ts:76`:** writes the alert table to the SQLite even with no topic set.
26. **#26 `trip-watch.ts:161`:** with no `NTFY_TOPIC` the baseline still moves down, so a missed drop never alerts later. The export's `rmSync(public/api)` wipes `trips/*.json` if the continue-on-error watch step fails (inferred).
27. **#28 `places.ts:253,313`:** copy says "Fly into SAT", while the spec says "Fly from SAT". The engine re-implements `checkAlternateAirport` instead of using it.
28. **#27 `parse.ts:452-466`:** the UI allows an explore-only trip that the nightly's `validateSpec` rejects.
29. **#24 `src/join.ts:15-19`:** `arrivalDate` uses the UTC date. The 3-day minimum absorbs the off-by-one. `wrangler.toml:16` has a stale `NIGHTLY_CRON` comment.
30. **Spec vs code (#15 vs #25/#26):** migration number (0004 vs 0005), `search_cells kind` ('trip' vs 'nondc'), and the grid built only for single-place event trips.
31. **Two ntfy senders:** `src/notify.ts` (#26) and `src/ntfy.ts` (#29).
32. **Both workflows run actions on Node 20**, which GitHub is deprecating. Bump `actions/checkout` and `actions/setup-node` when v5 is available.

## 3. Checked and clean

- No tokens or secrets in any branch or committed data. The 32-hex strings in `public/api` are booking-link hashes.
- #24 data: 101 trips, none one-way, all with return dates. "2 tickets" pieces add up and end at a DC airport.
- Flags on all UI features default to off: twists, leaderboard, offline, usStates, antipodeProgress, dateGrid, tripBuilder.
- Within a single run, call accounting adds up in main, #20 and #22. Trip-watch re-pricing makes no calls of its own.
- No `.only` tests. The only skips are fixture-based `skipIf`s, plus finding 20.
- Typecheck is clean on #25, #26, #27 and #28, alone and with #25 merged in.

### Added after running the tests

33. **`test/search.test.ts:99` and `test/ground.test.ts:104` run close to vitest's 5 s default timeout.** Each takes about 1.7 s alone. With four branches testing in parallel, they timed out at 5.0-5.8 s on 7 branches and passed on a serial rerun. A slow GitHub runner could fail the nightly's test step the same way, and finding 3 means that stops the export. *Fix open in #36 (Dec 13): test timeout raised to 20 s.*
    Fix: give both tests an explicit timeout (for example `, 20_000`) or set `testTimeout` in `vitest.config.ts`.

## 4. Suggested merge order

1. Merge #24 complete-trips.
2. Rebase everything on it, onto one flags registry.
3. Fix findings 1, 3, 4 and 5 before the next nightly that includes them.
4. Merge #17 once the sheet fix is in.

## 5. Test, typecheck and build results (Dec 13, 18:30 UTC)

`npm ci` from each branch's own lockfile (linked to main's packages when the lockfile matches), then `vitest run`, `npm run typecheck` and `npm run build`, with no Travelpayouts token set. Every branch passes all three. Docs-only branches (#13, #15, #32, #33) are left out.

| PR | Branch @ commit | Tests | Typecheck | Build |
|---|---|---|---|---|
| main | 4c44580 | 195 passed, 9 skipped | pass | pass |
| #1 | ui @ 3727253 | 103 passed, 1 skipped | pass | pass |
| #2 | twists @ 0b25498 | 213 passed, 9 skipped | pass | pass |
| #14 | rare-find @ f6695de | 221 passed, 9 skipped* | pass | pass |
| #16 | price-history @ 33f1854 | 207 passed, 9 skipped | pass | pass |
| #17 | iphone-qa @ 99c92ef | 199 passed, 9 skipped | pass | pass |
| #18 | offline @ 69ddbd4 | 211 passed, 9 skipped | pass | pass |
| #19 | leaderboard @ 821a2b1 | 215 passed, 9 skipped | pass | pass |
| #20 | coverage @ 15f071f | 203 passed, 9 skipped | pass | pass |
| #21 | surface-routes @ 76936c0 | 205 passed, 13 skipped | pass | pass |
| #22 | nondc-prices @ f0446e7 | 205 passed, 9 skipped | pass | pass |
| #23 | us-states @ 532ce72 | 212 passed, 9 skipped* | pass | pass |
| #24 | complete-trips @ 4a8259d | 164 passed, 7 skipped | pass | pass |
| #25 | tb-engine @ c6c5ead | 212 passed, 9 skipped | pass | pass |
| #26 | tb-watches @ 5d4efe9 | 238 passed, 9 skipped* | pass | pass |
| #27 | tb-ui @ 212c5ad | 249 passed, 9 skipped* | pass | pass |
| #28 | tb-airports @ f700b57 | 223 passed, 9 skipped* | pass | pass |
| #29 | integration @ 670e0e1 | 471 passed, 7 skipped | pass | pass |
| #30 | antipode-progress @ 03a8cb8 | 215 passed, 9 skipped* | pass | pass |
| #31 | date-heatmap @ 2e679ef | 216 passed, 9 skipped* | pass | pass |
| #34 | dates-anywhere @ 817e6f1 | 494 passed, 7 skipped | pass | pass |

\* Failed 1-2 tests on the parallel run (timeouts, finding 33) and passed on a serial rerun.

Green unit tests don't clear the findings above. Most are rule or merge-order problems that no current test covers, and several (findings 6, 9, 13) only show up once #24 is merged under the branch.
