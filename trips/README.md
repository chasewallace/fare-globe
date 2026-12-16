# Saved trips

**Public repository:** every file here, and the nightly's `public/api/trips/<id>.json`, can be read by
anyone once the repository is public: where you plan to go and when. Save a trip here only if you are fine
with that.

One file per saved trip: `trips/<id>.json`, holding one `TripSpec` (`src/tripbuilder/types.ts`,
docs/trip-builder-spec.md §6.1). The trip builder's "Save & watch" opens GitHub's new-file page with the
file filled in; committing it starts the watch on the next nightly run.

- Pause: set `"watch": false`. Delete: delete the file.
- Alert line: add `"alertBelowUsd": 1500` to alert when the best complete trip is at or under $1,500.
  Without it the default is a drop of 10% or $75 below the saved price, whichever is smaller.
- The nightly re-prices every watched trip from real cached fares only, keeps one history point a night,
  and writes `public/api/trips/<id>.json`. It stops after the latest possible first departure.
- Nothing happens while the trip builder flag is off (`TRIPS.enabled` in `src/config.ts`).
