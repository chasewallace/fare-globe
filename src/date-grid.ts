// Date grid files (docs/api-contract.md "Date grid"): public/api/grid/CC.json, one per destination country,
// built from fares already in SQLite (no API calls). Feeds the per-destination calendar grid in the UI
// (ui/src/date-grid/), which is behind FLAGS.dateGrid.
//
//   { generatedAt, country, cells: [depart, return, price, seenDay, dest, origin][], names: { [dest]: cityName } }
//
// One cell per distinct (depart, return) pair: the cheapest complete round trip from home for those dates to
// any city in the country (tie: the fresher one). Cells are compact tuples sorted by depart then return, so
// a country is a few hundred bytes. No Aviasales links (they are ~500 bytes each); the UI builds a Google
// Flights search for the same route and dates, as dates/YYYY-MM.json does for fares without a link.
//
// Why a new file: dates/YYYY-MM.json keeps only the cheapest fare per departure week per trip type, about one
// round trip a week per country, which is too thin for a day-by-day depart x return grid.
import { HOME_CITIES } from "./config";
import type { Geo } from "./geo";
import type { Fare } from "./types";

/** [depart YYYY-MM-DD, return YYYY-MM-DD, price USD (rounded), seenDay YYYY-MM-DD, dest airport or city, origin airport or city] */
export type GridCell = [string, string, number, string, string, string];

export interface GridFile {
  generatedAt: string;
  country: string;
  cells: GridCell[];
  names: Record<string, string>;
}

/** Airports and city codes a complete round trip may start from and come back to. */
export const HOME_AIRPORTS = new Set(["DCA", "IAD", "BWI", "WAS"]);

/**
 * Last arrival airport of an Aviasales link's itinerary, when the link carries one. The `t=` parameter lists
 * the segments as carrier + times + duration + FROM + TO, so its last three letters are where the trip ends.
 * undefined = no itinerary in the link (Google Flights search, a bare search path, no link).
 */
export function linkEndAirport(link: string | undefined): string | undefined {
  if (!link) return undefined;
  const t = link.match(/[?&]t=([^&]+)/)?.[1]?.split("_")[0];
  if (!t || !/[A-Z]{6}$/.test(t)) return undefined;
  return t.slice(-3);
}

/**
 * A complete round trip from DC: leaves from home, has a return date on or after the depart date, and, when
 * the link shows the itinerary, comes back to DCA, IAD or BWI. A link that ends anywhere else (a return to
 * another city) is not a complete trip. Matches the complete-trips rule of the parallel duet/complete-trips
 * branch (merge note in the PR).
 */
export function isCompleteRoundTrip(f: Pick<Fare, "originCity" | "originAirport" | "departDate" | "returnDate" | "link">): boolean {
  if (!f.returnDate || f.returnDate < f.departDate) return false;
  if (!HOME_CITIES.has(f.originCity) && !HOME_AIRPORTS.has(f.originAirport ?? "")) return false;
  if (f.originAirport && !HOME_AIRPORTS.has(f.originAirport)) return false;
  const end = linkEndAirport(f.link);
  return end === undefined || HOME_AIRPORTS.has(end);
}

const better = (a: Fare, b: Fare | undefined) => !b || a.priceUsd < b.priceUsd || (a.priceUsd === b.priceUsd && a.foundAt > b.foundAt);

/** `byCountry` = valid international outbound fares from home by country (rejects already applied). */
export function buildGridFiles(byCountry: Map<string, Fare[]>, geo: Geo, generatedAt: string): Map<string, GridFile> {
  const out = new Map<string, GridFile>();
  for (const [cc, fares] of [...byCountry].sort(([a], [b]) => a.localeCompare(b))) {
    const best = new Map<string, Fare>();
    for (const f of fares) {
      if (!isCompleteRoundTrip(f)) continue;
      const k = `${f.departDate}|${f.returnDate}`;
      if (better(f, best.get(k))) best.set(k, f);
    }
    if (!best.size) continue;
    const names: Record<string, string> = {};
    const cells: GridCell[] = [...best.values()]
      .map((f) => {
        const dest = f.destAirport ?? f.destCity;
        names[dest] ??= geo.city(dest)?.name ?? geo.city(f.destCity)?.name ?? dest;
        return [f.departDate, f.returnDate!, Math.round(f.priceUsd), f.foundAt.slice(0, 10), dest, f.originAirport ?? f.originCity] as GridCell;
      })
      .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    out.set(cc, { generatedAt, country: cc, cells, names });
  }
  return out;
}
