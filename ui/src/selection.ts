// Which countries the home screen shows, and where. Pure, so the real snapshot can be run through it in a
// test (ui/src/selection.test.ts) exactly as main.ts does.
//
// - Globe: every country with a fare of either trip type is painted (shownMap: own type, else the other
//   type with a small label). Grey means no fare at all.
// - Anywhere list: every country with a fare appears. Fares of the selected trip type are ranked (no row
//   cap); countries that only have the other type are listed after them, unranked, with the "one-way" /
//   "round trip" label, so a one-way-only country (Argentina in the Dec 13 nightly snapshot) never
//   disappears from the default round-trip list.
import { NOT_A_DESTINATION } from "./countries";
import { cheapestMatches, rowToFare, type DateFilter, type DatesFile } from "./dates";
import { dedupeByCountry } from "./rules";
import { shownMap, type Shown, type TripType } from "./triptype";
import type { Fare, GlobeResponse } from "./types";

export interface HomeList {
  /** fares of the selected trip type, one per country, cheapest first */
  ranked: Fare[];
  /** countries with only the other trip type, cheapest first (shown with the other-type label) */
  otherType: Fare[];
}

/** The home list from each country's shown fare. The globe key is the country (a fare's own code may lag). */
export function homeList(shown: Map<string, Shown>): HomeList {
  const own: Fare[] = [];
  const other: Fare[] = [];
  for (const [cc, s] of shown) {
    if (!s.fare || NOT_A_DESTINATION.has(cc)) continue;
    const f = s.fare.countryCode === cc ? s.fare : { ...s.fare, countryCode: cc };
    (s.otherType ? other : own).push(f);
  }
  return { ranked: dedupeByCountry(own), otherType: dedupeByCountry(other) };
}

/**
 * With a date filter: each country's cheapest matching fare from the loaded date files (`monthsFor(f)`);
 * a country with fares but none in the window is grey (fare null).
 */
export function datedShown(globe: GlobeResponse | null, files: (DatesFile | null)[], f: DateFilter, trip: TripType): Map<string, Shown> {
  const names = Object.assign({}, ...files.map((x) => x?.names ?? {}));
  const found = cheapestMatches(files, f, trip);
  const out = new Map<string, Shown>();
  for (const cc of Object.keys(globe?.countries ?? {})) {
    const m = found.get(cc);
    out.set(cc, m ? { fare: rowToFare(m.row, cc, names), otherType: m.otherType } : { fare: null, otherType: false });
  }
  return out;
}

/** Default filters (no dates): the globe's shown map and the home list for a trip type. */
export function defaultSelection(globe: GlobeResponse | null, trip: TripType = "rt") {
  const shown = shownMap(globe, trip);
  return { shown, list: homeList(shown) };
}
