// Which countries the home screen shows, and where. Pure, so the real snapshot can be run through it in a
// test (ui/src/selection.test.ts) exactly as main.ts does.
//
// - Globe: every country with a complete trip (DC back to DC) is painted at the trip's total. Grey means no
//   complete trip, including a country with only a one-way out (no way home).
// - Anywhere list: every country with a complete trip appears, ranked cheapest first, no row cap.
import { NOT_A_DESTINATION } from "./countries";
import { cheapestMatches, rowToFare, type DateFilter, type DatesFile } from "./dates";
import { dedupeByCountry } from "./rules";
import { shownMap, type Shown } from "./shown";
import type { Fare, GlobeResponse } from "./types";

/** The ranked list from each country's shown trip. The globe key is the country (a fare's own code may lag). */
export function homeList(shown: Map<string, Shown>): Fare[] {
  const out: Fare[] = [];
  for (const [cc, s] of shown) {
    if (!s.fare || NOT_A_DESTINATION.has(cc)) continue;
    out.push(s.fare.countryCode === cc ? s.fare : { ...s.fare, countryCode: cc });
  }
  return dedupeByCountry(out);
}

/**
 * With a date filter: each country's cheapest complete trip from the loaded date files (`monthsFor(f)`)
 * whose depart and return both fit the filter; a country with trips but none in the window is grey.
 */
export function datedShown(globe: GlobeResponse | null, files: (DatesFile | null)[], f: DateFilter): Map<string, Shown> {
  const names = Object.assign({}, ...files.map((x) => x?.names ?? {}));
  const found = cheapestMatches(files, f);
  const out = new Map<string, Shown>();
  for (const cc of Object.keys(globe?.countries ?? {})) {
    const row = found.get(cc);
    out.set(cc, row ? { fare: rowToFare(row, cc, names), noWayHome: false } : { fare: null, noWayHome: false });
  }
  return out;
}

/** Default filters (no dates): the globe's shown map and the home list. */
export function defaultSelection(globe: GlobeResponse | null) {
  const shown = shownMap(globe);
  return { shown, list: homeList(shown) };
}
