// Date grid files (docs/api-contract.md "Date grid"): public/api/grid/CC.json, one per destination country,
// built from fares already in SQLite (no API calls). Feeds the per-destination calendar grid in the UI
// (ui/src/date-grid/), which is behind FLAGS.dateGrid.
//
//   { generatedAt, country, cells: [depart, return, price, seenDay, dest, origin, pieces?][], names: { [code]: cityName } }
//
// One cell per distinct (depart, return) pair: the cheapest complete trip from DC back to DC for those dates
// to any city in the country (tie: the fresher one), with the same two kinds as src/complete.ts:
//   - a real round-trip ticket (return = its return date), or
//   - "2 tickets": a real one-way out plus a real one-way home from the same city that leaves 3-21 days after
//     the outbound arrives (STAY_DAYS). Return = the day the one-way home leaves; price = the two real fares
//     added; seenDay = the older piece; `pieces` = [[origin, dest, depart, price], [origin, dest, depart, price]].
// No estimates: every cell is the sum of real stored fares. Cells are compact tuples sorted by depart then
// return. No Aviasales links (they are ~500 bytes each); the UI builds a Google Flights search for the same
// route and dates.
//
// Why a new file: dates/YYYY-MM.json keeps only the cheapest fare per departure week per trip type, about one
// round trip a week per country, which is too thin for a day-by-day depart x return grid.
import { byFitThenFresh } from "./freshness";
import { COMPLETE_TRIPS, DOMESTIC_COUNTRIES, HOME_CITIES, STAY_DAYS } from "./config";
import type { Geo } from "./geo";
import { arrivalDate, daysBetween, type LegIndex } from "./join";
import type { Fare } from "./types";

/** One ticket of a "2 tickets" cell: [origin, dest, depart YYYY-MM-DD, price USD (rounded)]. */
export type GridPiece = [string, string, string, number];
/**
 * [depart YYYY-MM-DD, return YYYY-MM-DD, price USD (rounded), seenDay YYYY-MM-DD, dest airport or city,
 * origin airport or city, pieces (2 tickets only)]
 */
export type GridCell = [string, string, number, string, string, string] | [string, string, number, string, string, string, [GridPiece, GridPiece]];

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

interface Cell {
  depart: string;
  ret: string;
  total: number;
  /** newest found_at among the pieces (tie-break) */
  seen: string;
  /** oldest found_at among the pieces (shown as the cell's age) */
  oldest: string;
  fares: Fare[];
}

const fitOfCell = (c: Cell) => Math.max(...c.fares.map((f) => f.fit ?? 1)) as 0 | 1 | 2;
/** C22: fit, then fresh first (the cell's age is its oldest piece's), then cheapest. */
const better = (a: Cell, b: Cell | undefined, now: number) =>
  !b || byFitThenFresh({ price: a.total, seenAt: a.oldest, fit: fitOfCell(a) }, { price: b.total, seenAt: b.oldest, fit: fitOfCell(b) }, now) < 0;
const code = (airport: string | undefined, city: string) => airport ?? city;
const stayOk = (o: Fare, i: Fare) => {
  const stay = daysBetween(arrivalDate(o), i.departDate);
  return stay >= Math.max(1, STAY_DAYS.min) && stay <= STAY_DAYS.max;
};

/**
 * `byCountry` = valid international outbound fares from home by country (rejects already applied). `idx` (the
 * one-way index the export already builds) adds "2 tickets" cells; without it the grid has round trips only.
 */
export function buildGridFiles(byCountry: Map<string, Fare[]>, geo: Geo, generatedAt: string, idx?: LegIndex): Map<string, GridFile> {
  const out = new Map<string, GridFile>();
  const now = Date.parse(generatedAt);
  for (const [cc, fares] of [...byCountry].sort(([a], [b]) => a.localeCompare(b))) {
    if (DOMESTIC_COUNTRIES.has(cc)) continue;
    const best = new Map<string, Cell>();
    const offer = (c: Cell) => {
      const k = `${c.depart}|${c.ret}`;
      if (better(c, best.get(k), now)) best.set(k, c);
    };
    const owCities = new Set<string>();
    for (const f of fares) {
      if (f.returnDate === null) owCities.add(f.destCity);
      else if (isCompleteRoundTrip(f)) offer({ depart: f.departDate, ret: f.returnDate, total: f.priceUsd, seen: f.foundAt, oldest: f.foundAt, fares: [f] });
    }
    if (idx && COMPLETE_TRIPS.oneWayPairs) {
      for (const city of owCities) {
        const ins = idx.inOW.get(city) ?? [];
        for (const o of idx.outOW.get(city) ?? []) {
          for (const i of ins) {
            if (!stayOk(o, i)) continue;
            const [older, newer] = o.foundAt < i.foundAt ? [o.foundAt, i.foundAt] : [i.foundAt, o.foundAt];
            offer({ depart: o.departDate, ret: i.departDate, total: o.priceUsd + i.priceUsd, seen: newer, oldest: older, fares: [o, i] });
          }
        }
      }
    }
    if (!best.size) continue;
    const names: Record<string, string> = {};
    const name = (c: string, city: string) => (names[c] ??= geo.city(c)?.name ?? geo.city(city)?.name ?? c);
    const cells: GridCell[] = [...best.values()]
      .map((c): GridCell => {
        const [f, back] = c.fares;
        const dest = code(f.destAirport, f.destCity);
        name(dest, f.destCity);
        const head: [string, string, number, string, string, string] = [c.depart, c.ret, Math.round(c.total), c.oldest.slice(0, 10), dest, code(f.originAirport, f.originCity)];
        if (!back) return head;
        const back0 = code(back.originAirport, back.originCity);
        name(back0, back.originCity);
        const piece = (x: Fare): GridPiece => [code(x.originAirport, x.originCity), code(x.destAirport, x.destCity), x.departDate, Math.round(x.priceUsd)];
        return [...head, [piece(f), piece(back)]];
      })
      .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    out.set(cc, { generatedAt, country: cc, cells, names });
  }
  return out;
}
