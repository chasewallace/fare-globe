# US states on the globe (flag `usStates`, off by default)

Turn it on with `?flags=usStates` (the flag lives in `FLAGS` in `ui/src/views.ts`, which is where the flags
are on `main`; there is no `src/flags.ts` on main yet).

## What it does

- The 50 states are tappable regions over the US, painted like countries: the fare color when the state has a
  real round trip, grey when it doesn't. Thin lines mark state borders.
- Each priced state gets a pill (ranked after every country pill, so the crowded US never hides a country).
- The home list ranks state fares with the countries in round-trip view, and lists them under "Only
  round-trip fares seen" in one-way view. A "US states" section under the country index lists all 50.
- Tapping a state (on the globe, a pill or a row) opens a state card built from the country card's pieces:
  route line, price row, age line with Check live / Compare, provenance, and the state's other round trips.
- The date filter works for states too: each state shows its cheapest round trip that matches the dates.

## Rules (Chase, Dec 13: "NO ESTIMATES ANYWHERE")

- A state fare is a real, observed **round trip** from DCA / IAD / BWI to a city in the state and back.
- No one-ways, no two one-ways added together, no ground legs, no estimate tag. `estimate` is always false.
- A state with no such fare has `cheapestRoundTrip: null`, stays grey and says "No recent round trip".
- The UI drops anything that is not a complete round trip again (`isShowableStateFare`), as a second check.

## Data

`public/api/states.json`, written by the nightly export (`src/states.ts`, called from `buildSnapshot`):

```
{ generatedAt, asOf, coverage: { states: 50, withRoundTrip, basis },
  states: { [ST]: { name, cheapestRoundTrip: Fare | null, fares: Fare[] } } }
```

`fares` is the cheapest round trip per destination city per departure week (weeks start Monday), like the
date files, so the date filter can match client-side. Each fare carries `state`; `countryCode` stays `US`.

A fare's state is its destination **city's** state (`data/us-city-states.json`, made by
`scripts/build-us-states.ts` from `data/geo.json` city points). A metro counts once at its city point, so
New York (JFK / LGA / EWR) is NY, which leaves New Jersey without its own Newark fares.

## Coverage (snapshot of Dec 13, 2026)

**30 of 50 states** have a real round trip from DC. Examples: Georgia $37 (IAD to Atlanta), Florida $50 (BWI to
Miami), Texas $91 (IAD to Houston), California $157 (IAD to Los Angeles), Hawaii $532 (DCA to Honolulu).

Grey (no fare of any kind from home, one-way or round trip, in the snapshot): AK, CT, DE, ID, KS, MD, MS, MT,
NE, NH, NJ, NM, ND, OK, OR, RI, SD, WV, WI, WY.

Maryland is home (BWI), so a Maryland fare would mean Salisbury or Hagerstown and may never appear.
Delaware has almost no scheduled service.

## Proposal: domestic calls in the nightly pull (not applied here)

The shared plan (`docs/search-plan.md`, `src/search.ts`) is being edited on other branches, so this branch
does not change it. Proposed, within the 850-a-night budget:

- Add the US to the fill targets for round trips only, one fill cell per grey state's main city, from WAS
  (and from BWI on alternate nights): ANC, BDL (HFD), ILG, BOI, ICT, SBY, JAN, BZN, OMA, MHT, ACY, ABQ, FAR,
  OKC, PDX, PVD, FSD, CRW, MKE, JAC.
- That is 20 calls a night (40 on a night with both origins), taken from the fill's share (about 689 calls),
  not on top of the 850. States that get a fare drop out of the list; a state with three empty nights in a
  row moves to weekly, like the fill's empty streak.
- Yield will be low: the Dec 13 fill had 29 of 689 cells return fares, because the fill reads Travelpayouts'
  cache and small domestic routes are rarely cached. Expect a few more states, not all 50.

## Shapes and license

`ui/data/us-states-10m.json` (109 KB) is the 50 states from **us-atlas 3.0.1** `states-10m.json`, trimmed by
`scripts/build-us-states.ts` (DC, territories and the nation outline dropped; ids are postal codes). It is
copied to `/generated/` at build time and only fetched when the flag is on.

- us-atlas: ISC license, Copyright 2013-2019 Michael Bostock (https://github.com/topojson/us-atlas).
- Source data: US Census Bureau cartographic boundary files (2017), a US government work in the public domain.

Rebuild: download the us-atlas package from npm, then
`npx tsx scripts/build-us-states.ts <path>/package/states-10m.json`.
