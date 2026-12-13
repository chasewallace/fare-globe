# Engine review against Chase's goals (Dec 13, 2026)

Adversarial review of main at 2f2f2f3, checked against the code and the committed snapshot (data/antipode.sqlite, public/api generated 2026-12-13 13:37 UTC). No code changes; each bug is a GitHub issue. The no-estimates rule (next section) came in after the first pass and supersedes part of it.

Goals checked: cheapest complete trip home first; fuzzy weighting of distance, cost and countries; ground legs only over land and only if they save $500+; no lone one-ways. Also the agreed rules: stays 3 to 21 days, ±1 day joints, chains capped at 3 cities, separate-ticket totals marked as estimates, "limited data" rule, rare-find gate.

## Rule change, Dec 13 9:53 AM: no estimates anywhere

Chase's update overrides the earlier goals: show only real observed fares; remove "estimate · check live", stitched estimates, and every unpriced or guessed leg, including bus and ferry legs with no real price. A trip that can't be fully priced from real fares is not shown.

The engine has no source of real bus, train or ferry prices, so under this rule **every ground option goes away**, and the combo files would be empty until a real ground-price source exists.

### Estimate paths still in the engine (main 2f2f2f3)

Nothing was removed on this branch (review is docs only). Each path below has to go, or be changed as noted, wherever the engine is being rebuilt (duet/complete-trips owns trip pricing).

| # | File · function | What it estimates | Under the new rule |
|---|---|---|---|
| E1 | src/trips.ts · `comboOptions` (structure `open-jaw-estimate`) | Open-jaw price as ½ RT(home-A) + ½ RT(home-B); no such ticket was ever quoted | Remove |
| E2 | src/trips.ts · `comboOptions` (structures `rt-a-ground-back`, `rt-b-ground-start`) with `groundCost`, `GROUND_USD_PER_KM` (0.07), `GROUND_MIN_USD` (15) | Bus cost from distance, added to a real round trip | Remove (no real ground price) |
| E3 | src/trips.ts · `groundHint`, `GROUND_KMH` (60) | Bus hours from distance | Remove with E2 |
| E4 | src/export.ts · `applyGroundRule`, `GROUND_IN_TOTAL`, `buildCombos` | Adds `groundCost` to two-one-ways and open-jaw totals to compute `savings`; the $500 gate runs on that guess | Remove; combos/CC.json has nothing real to show without a ground price |
| E5 | src/trips.ts · `comboOptions`, `buildCityOptions` (`missingLeg` options, `defaultDates`) | Unpriced placeholder options, total null, "no recent fare for this leg", with made-up dates (the 10th, home 10 days later) in the Google Flights link | Remove: a trip that isn't fully priced isn't shown |
| E6 | src/trips.ts · `comboOptions`, `buildCityOptions` (`two-one-ways` via `withEstimate`) | Two real one-way fares, but labelled "est., two one-ways" and `estimate: true` | Keep the trip (both fares are real), drop the estimate label and flag; still enforce 3 to 21 days ([#11](https://github.com/chasewallace/fare-globe/issues/11)) |
| E7 | src/trips.ts and src/join.ts · `bestPair(…, 1, FLEX_MAX_STAY_DAYS)` fallback | "Flexible dates": pairs one-ways from monthly-cheapest data with a 1 to 45 day stay | Remove the fallback ([#11](https://github.com/chasewallace/fare-globe/issues/11)) |
| E8 | src/stitched.ts · `findRungs`, `buildStitched` | Two separate round trips summed into one "2 separate tickets" total | Remove (Chase named stitched estimates) |
| E9 | src/join.ts · `joinPair` (`kind: "estimate"`, `kind: "none"`), src/pipeline.ts · `runNightly`, src/db.ts · `replaceCombos` | Legacy Worker path: ½ RT + ½ RT estimate combos and unpriced "none" combos, stored in D1 | Remove the whole path ([#10](https://github.com/chasewallace/fare-globe/issues/10)) |
| E10 | scripts/export-snapshot.ts · `saveTopCombos`; src/export.ts · `plannerCombos` | Writes the top ground combos (all but two-one-ways marked `estimate`) to SQLite so the planner keeps pulling their legs | Remove with E2 and E4, or keep only real two-one-ways |

Outside the engine (UI, for whoever owns it): `ui/src/format.ts` `formatPrice` "~" prefix, `ui/src/views.ts` `ageLine` "Estimate" tag and `positioningHtml`, `ui/src/rules.ts` `FOUR_STRUCTURES` and the "estimate" tag, `ui/src/types.ts` `Positioning.groundCost`, `Structure` values `open-jaw-estimate`, `rt-a-ground-back`, `rt-b-ground-start`.

Not estimates (derived from real fares, nothing priced): `weak` ("limited data"), `pctBelowUsual`, `stale` and `seenDaysAgo`, km-to-go. The date files (src/dates.ts) contain only real fares.

### What the rule does to the issues below

- Moot once E2 to E4 are removed: [#3](https://github.com/chasewallace/fare-globe/issues/3), [#4](https://github.com/chasewallace/fare-globe/issues/4), [#5](https://github.com/chasewallace/fare-globe/issues/5), [#6](https://github.com/chasewallace/fare-globe/issues/6). They stay true of main until then.
- Moot once E8 is removed: [#12](https://github.com/chasewallace/fare-globe/issues/12).
- Still open: [#7](https://github.com/chasewallace/fare-globe/issues/7) score, [#8](https://github.com/chasewallace/fare-globe/issues/8) chains (only from real fares; land legs need a real price), [#9](https://github.com/chasewallace/fare-globe/issues/9) limited-data rule, [#10](https://github.com/chasewallace/fare-globe/issues/10) legacy path, [#11](https://github.com/chasewallace/fare-globe/issues/11) stays 3 to 21 days.
- The closed-border pushback below no longer matters while there are no ground legs.

## Bugs, ranked

| # | Severity | Goal | Issue |
|---|---|---|---|
| 1 | High | Ground $500 rule | [#3](https://github.com/chasewallace/fare-globe/issues/3) Savings measured against limited-data baselines: 38 of 118 shown combos (Kenya claims $1,459 saved vs the weak $2,097 RT) |
| 2 | High | Ground $500 rule | [#4](https://github.com/chasewallace/fare-globe/issues/4) RT + ground options charge one bus leg, the trip needs two; 28 of 118 combos fall under $500 when counted |
| 3 | High | Ground legs, never hide a fare | [#5](https://github.com/chasewallace/fare-globe/issues/5) No flight fare means no ground option: 15 combo files empty (NL, DK, NO, PA, UY, ...) |
| 4 | Medium | Cheapest first (list quality) | [#6](https://github.com/chasewallace/fare-globe/issues/6) Every ground trip listed twice (118 shown = 59 trips) |
| 5 | Medium | Fuzzy weighting | [#7](https://github.com/chasewallace/fare-globe/issues/7) Score formula not implemented; everything ranks by price only (may belong to duet/twists) |
| 6 | Medium | Stays 3 to 21 days | [#11](https://github.com/chasewallace/fare-globe/issues/11) Paired one-ways fall back to 1 to 45 days: 58 of 118 outside the window (duet/complete-trips) |
| 7 | Medium | Chains capped at 3 | [#8](https://github.com/chasewallace/fare-globe/issues/8) UI renders chains, engine never builds one (may belong to duet/twists) |
| 8 | Low | Limited-data rule | [#9](https://github.com/chasewallace/fare-globe/issues/9) Single observation checked per country, not per fare |
| 9 | Low | Joints, estimates | [#12](https://github.com/chasewallace/fare-globe/issues/12) Stitched rungs: none generated, zero-buffer joints, no estimate flag (duet/complete-trips) |
| 10 | Low | One engine | [#10](https://github.com/chasewallace/fare-globe/issues/10) Legacy Worker path mixes one-ways into country best and prefers "real" over cheaper |

## Known and in progress (no new issue)

- **Lone one-way prices** (duet/complete-trips). 16 countries headline a one-way on the globe (AW, BE, BF, CY, EC, HN, LV, NI, NZ, OM, PA, SE, SG, TT, TW, VE). The top three of cheapest.json are one-ways: SE $200, HN $208, AW $223. 16 of 115 entries in that list are one-ways.
- **Headline is not the cheapest complete trip** (duet/complete-trips). Vietnam's headline is the $1,283 RT while two one-ways for $1,150 exist (combos/VN.json `allFlight`).
- **Rare-find gate** (duet/rare-find). The gate code (alerts.ts) is not on main; it lives on the ui branch (PR #1). price_history holds one day (2026-12-13, 1,776 routes), so nothing can meet "10+ observations over 21+ days" for at least three weeks.
- **Coverage** (duet/coverage). No fare at all from DC to NL, DK or NO is suspicious; 115 of 226 countries with a commercial airport have a fare.

## Checked and fine

- Ground pairs need the same landmass or a listed fixed link, at most 2,000 km, and a land path within 1.5x the straight line + 50 km. None of the 59 shown pairs crosses open water (BRU-LON goes by the Channel Tunnel as train).
- Open-jaw half-RT sums, two one-ways and RT + ground options all carry `estimate: true`. No output says "verified".
- The weak rule's threshold and neighbours match the agreement (40% over the median of the 5 nearest countries, at least 3 needed). 25 countries are flagged.
- Fares are never hidden for age; `stale` is informational only.

## Pushback (not bugs, worth a decision)

- **Land is not the same as passable.** The land-path check is pure geography. Shown pairs include Minsk-Rovaniemi (only by land through Russia; the Finland-Russia border is closed) and Istanbul-Minsk (through Ukraine). A short list of closed borders in config would stop these.
- **What "the same trip" means for the $500 rule.** The baseline is the cheapest flight to one country, but an open-jaw visits two. It works for "get me to Belgium cheaper" and overstates savings for "see Belgium and Spain". I'd keep it and say "vs flying to Belgium" on the card.

## Test, typecheck, build (main 2f2f2f3, Node 22)

- `npm test`: 26 files passed, 1 skipped; 195 tests passed, 9 skipped. The 9 skipped need spike-output/ probe fixtures, which are not committed.
- `npm run typecheck`: pass.
- `npm run build`: pass (main bundle 2,207 kB, 618 kB gzipped).
