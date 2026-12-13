# Engine review against Chase's goals (Dec 13, 2026)

Adversarial review of main at 2f2f2f3, checked against the code and the committed snapshot (data/antipode.sqlite, public/api generated 2026-12-13 13:37 UTC). No code changes; each bug is a GitHub issue.

Goals checked: cheapest complete trip home first; fuzzy weighting of distance, cost and countries; ground legs only over land and only if they save $500+; no lone one-ways. Also the agreed rules: stays 3 to 21 days, ±1 day joints, chains capped at 3 cities, separate-ticket totals marked as estimates, "limited data" rule, rare-find gate.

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
