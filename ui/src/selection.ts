// Which countries the home screen shows, and where. Pure, so the real snapshot can be run through it in a
// test (ui/src/selection.test.ts) exactly as main.ts does.
//
// - Globe: every country with a complete trip (DC back to DC) is painted at the trip's total. Grey means no
//   complete trip, including a country with only a one-way out (no way home).
// - Anywhere list: every country with a complete trip appears, ranked cheapest first, no row cap.
import { NOT_A_DESTINATION } from "./countries";
import { cheapestMatches, rowToFare, type DateFilter, type DateRow, type DatesFile, type RowKeep } from "./dates";
import { etDay } from "./et-day";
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
export function datedShown(globe: GlobeResponse | null, files: (DatesFile | null)[], f: DateFilter, keep?: RowKeep, today: string = etDay()): Map<string, Shown> {
  const names = Object.assign({}, ...files.map((x) => x?.names ?? {}));
  const found = cheapestMatches(files, f, today, keep);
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

/**
 * No dates, with the shared trip-length filter (ui/src/filters): each country's cheapest complete trip that
 * fits. The globe's own trip is used when it fits (it is the cheapest of all, so the cheapest that fits);
 * otherwise the cheapest fitting row in the loaded month files; otherwise grey. Only stored real trips.
 */
export function filteredShown(globe: GlobeResponse | null, files: (DatesFile | null)[], keep: RowKeep, today: string = etDay()): Map<string, Shown> {
  const base = shownMap(globe);
  const names = Object.assign({}, ...files.map((x) => x?.names ?? {}));
  let found: Map<string, DateRow> | null = null;
  const out = new Map<string, Shown>();
  for (const [cc, s] of base) {
    if (s.fare && keep({ depart: s.fare.depart, return: s.fare.return, price: s.fare.price })) {
      out.set(cc, s);
      continue;
    }
    found ??= cheapestMatches(files, null, today, keep);
    const row = found.get(cc);
    out.set(cc, row ? { fare: rowToFare(row, cc, names), noWayHome: false } : { fare: null, noWayHome: s.noWayHome && !s.fare });
  }
  return out;
}
