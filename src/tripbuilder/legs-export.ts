// Leg export (docs/trip-builder-spec.md §5.1): public/api/legs/<FROM>.json = every non-rejected cached fare from
// that city code, domestic included, departing today or later, as CachedLeg[]. Written by the nightly export
// only when TRIPS.enabled (the backend half of the trip-builder flag). Not used by the globe.
import type { Geo } from "../geo";
import { rejectReason } from "../rejects";
import type { Fare } from "../types";
import { fareToLeg } from "./legs";
import type { CachedLeg } from "./types";

/** A file over this size is split by departure month (legs/<FROM>/<YYYY-MM>.json + an index in legs/<FROM>.json). */
export const LEG_FILE_MAX_BYTES = 500_000;

/** `fares` should already be limited to the retention window (loadFares does that). */
export function buildLegFiles(fares: Fare[], geo: Geo, now: number): Map<string, unknown> {
  const today = new Date(now).toISOString().slice(0, 10);
  const byOrigin = new Map<string, CachedLeg[]>();
  for (const f of fares) {
    if (f.departDate < today || rejectReason(f, geo, now) !== null) continue;
    const l = fareToLeg(f, now);
    (byOrigin.get(l.from) ?? byOrigin.set(l.from, []).get(l.from)!).push(l);
  }
  const files = new Map<string, unknown>();
  for (const [origin, legs] of [...byOrigin].sort(([a], [b]) => a.localeCompare(b))) {
    legs.sort((a, b) => a.to.localeCompare(b.to) || a.depart.localeCompare(b.depart) || a.priceUsd - b.priceUsd);
    if (JSON.stringify(legs).length <= LEG_FILE_MAX_BYTES) {
      files.set(`legs/${origin}.json`, legs);
      continue;
    }
    const months = new Map<string, CachedLeg[]>();
    for (const l of legs) {
      const m = l.depart.slice(0, 7);
      (months.get(m) ?? months.set(m, []).get(m)!).push(l);
    }
    const keys = [...months.keys()].sort();
    files.set(`legs/${origin}.json`, { origin, months: keys });
    for (const m of keys) files.set(`legs/${origin}/${m}.json`, months.get(m));
  }
  // The browser fetches only origins listed here, so a region of 200 cities doesn't fire 200 requests for missing files.
  files.set("legs/index.json", { origins: [...byOrigin.keys()].sort() });
  return files;
}
