// Date input: matching on stored data only (public/api/dates/YYYY-MM.json); the browser never calls a fare API.
//
// Every row is a complete trip from DC back to DC (a round-trip ticket, or "2 tickets": a real one-way out
// and a real one-way home). Filter: depart date d, optional return date r, flex = 0 (exact), 3 (plus/minus
// 3 days), "month" (whole month) or "window" (d..r is a from/to window).
//   - a trip matches when its depart date is in the window around d, and its return date in the window
//     around r (when r is set);
//   - whole month: any depart in d's month, with any return;
//   - window: depart on or after From (d) and back on or before To (r). With no To yet, the window is the
//     From day alone.
// Rows without a return date (older snapshots' one-way rows) are never a trip and never match.
// Lives in the URL (?d=2027-01-12&r=2027-01-19&flex=3) so it survives a PWA restart. No d = no filter, and
// everything works as before.
import { byFitThenFresh } from "../../src/freshness";
import { shownFor } from "./shown";
import type { Fare, GlobeResponse, TripKind } from "./types";
import { etDay } from "./et-day";

export type Flex = 0 | 3 | "month" | "window";
export interface DateFilter {
  d: string; // YYYY-MM-DD
  r: string | null;
  flex: Flex;
}

export interface DateRow {
  origin: string;
  dest: string;
  depart: string;
  return: string | null;
  /** always "rt" now (a whole trip); older snapshots also had "ow" rows, which are ignored */
  type: "rt" | "ow";
  price: number;
  seenAt: string;
  deepLink: string;
  /** "two-one-ways" rows carry their two tickets */
  kind?: TripKind;
  pieces?: DatePiece[];
}
export interface DatePiece {
  origin: string;
  dest: string;
  depart: string;
  return: string | null;
  price: number;
}
export interface DatesFile {
  generatedAt: string;
  month: string;
  countries: Record<string, DateRow[]>;
  names?: Record<string, string>;
}

export const DEFAULT_FLEX: Flex = 3;
const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const isDay = (s: string | null | undefined): s is string => !!s && ISO_DAY.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`));

// ---- URL ----------------------------------------------------------------------------------------

export function parseFilter(params: URLSearchParams): DateFilter | null {
  const d = params.get("d");
  if (!isDay(d)) return null;
  const r = params.get("r");
  const f = params.get("flex");
  return { d, r: isDay(r) && r >= d ? r : null, flex: parseFlex(f) };
}

/** "0" | "3" | "month" | "window" (URL and the segmented control); anything else is the default. */
export function parseFlex(v: string | null | undefined): Flex {
  return v === "month" ? "month" : v === "window" ? "window" : v === "0" ? 0 : v === "3" ? 3 : DEFAULT_FLEX;
}

/** Writes d / r / flex into the params (or removes them for null). */
export function writeFilter(params: URLSearchParams, f: DateFilter | null): URLSearchParams {
  params.delete("d");
  params.delete("r");
  params.delete("flex");
  if (f) {
    params.set("d", f.d);
    if (f.r && f.flex !== "month") params.set("r", f.r);
    params.set("flex", String(f.flex));
  }
  return params;
}

// ---- matching -----------------------------------------------------------------------------------

const within = (date: string, center: string, days: number) => Math.abs(dayNum(date) - dayNum(center)) <= days;

/** Does a stored trip row fall in the window? Its depart and its return must both fit. */
export function matches(row: Pick<DateRow, "depart" | "return">, f: DateFilter): boolean {
  if (!row.return) return false;
  if (f.flex === "month") return row.depart.slice(0, 7) === f.d.slice(0, 7);
  if (f.flex === "window") {
    const to = f.r ?? f.d;
    return row.depart >= f.d && row.depart <= to && row.return <= to;
  }
  if (!within(row.depart, f.d, f.flex)) return false;
  return !f.r || within(row.return, f.r, f.flex);
}

const addMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** Departure months whose files can hold a match. */
export function monthsFor(f: DateFilter): string[] {
  if (f.flex === "month") return [f.d.slice(0, 7)];
  if (f.flex === "window") {
    const out = [f.d.slice(0, 7)];
    const last = (f.r ?? f.d).slice(0, 7);
    while (out[out.length - 1] < last && out.length < 13) out.push(addMonth(out[out.length - 1]));
    return out;
  }
  const lo = new Date((dayNum(f.d) - f.flex) * DAY_MS).toISOString().slice(0, 7);
  const hi = new Date((dayNum(f.d) + f.flex) * DAY_MS).toISOString().slice(0, 7);
  return lo === hi ? [lo] : [lo, hi];
}

/** A trip row the shared filters keep (trip length, price); defaults to every row. */
export type RowKeep = (row: Pick<DateRow, "depart" | "return" | "price">) => boolean;

/** Cheapest matching complete trip per country (f null = any dates), among the rows `keep` lets through. */
export function cheapestMatches(files: (DatesFile | null)[], f: DateFilter | null, today: string = etDay(), keep: RowKeep = () => true, now: number = Date.now()): Map<string, DateRow> {
  const out = new Map<string, DateRow>();
  for (const file of files) {
    if (!file) continue;
    for (const [cc, rows] of Object.entries(file.countries)) {
      for (const row of rows) {
        if (row.type === "ow" || !row.return || row.depart <= today || (f && !matches(row, f)) || !keep(row)) continue; // a trip that has left isn't a price
        const cur = out.get(cc);
        if (!cur || byFitThenFresh(row, cur, now) < 0) out.set(cc, row); // C22: fit, then fresh first, then price
      }
    }
  }
  return out;
}

// ---- display ------------------------------------------------------------------------------------

const AVIASALES = "https://www.aviasales.com";

/** A date row as a UI Fare (for the list, pills and the country card). */
export function rowToFare(row: DateRow, cc: string, names: Record<string, string> | undefined, now = Date.now()): Fare {
  const seen = Date.parse(row.seenAt);
  const seenDaysAgo = isNaN(seen) ? 0 : Math.max(0, Math.floor((now - seen) / DAY_MS));
  const name = (c: string) => names?.[c] ?? c;
  const f: Fare = {
    price: row.price,
    depart: row.depart,
    return: row.return,
    oneWay: false,
    originAirport: row.origin,
    destAirport: row.dest,
    destCity: row.dest,
    destCityName: name(row.dest),
    countryCode: cc,
    airline: "",
    stops: -1,
    market: "us",
    seenDaysAgo,
    stale: false,
    deepLink: row.deepLink,
  };
  if (row.kind === "two-one-ways" && row.pieces?.length) {
    f.trip = {
      kind: "two-one-ways",
      googleFlightsUrl: row.deepLink,
      pieces: row.pieces.map((p) => ({
        price: p.price,
        depart: p.depart,
        return: p.return,
        oneWay: true,
        originAirport: p.origin,
        destAirport: p.dest,
        destCity: p.dest,
        destCityName: name(p.dest),
        countryCode: cc,
        airline: "",
        stops: -1,
        market: "us",
        seenDaysAgo,
        stale: false,
      })),
    };
  } else if (row.deepLink.startsWith(AVIASALES + "/")) f.link = row.deepLink.slice(AVIASALES.length);
  return f;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const md = (d: string) => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;

/** "Jan 12–19, ±3d", "Jan 30–Feb 4, exact", "Jan 12, ±3d", "January 2027, whole month", "Mar 20–Apr 5, window". */
export function chipText(f: DateFilter): string {
  if (f.flex === "month") return `${MONTHS_LONG[+f.d.slice(5, 7) - 1]} ${f.d.slice(0, 4)}, whole month`;
  if (f.flex === "window") {
    const to = f.r ?? f.d;
    const span = to === f.d ? md(f.d) : to.slice(0, 7) === f.d.slice(0, 7) ? `${md(f.d)}–${+to.slice(8, 10)}` : `${md(f.d)}–${md(to)}`;
    return `${span}, window`;
  }
  let dates = md(f.d);
  if (f.r) dates += f.r.slice(0, 7) === f.d.slice(0, 7) ? `–${+f.r.slice(8, 10)}` : `–${md(f.r)}`;
  return `${dates}, ${f.flex === 0 ? "exact" : `±${f.flex}d`}`;
}

/** "Nothing these dates, cheapest in March: $412" (null when the country has no fare at all). */
export function nothingText(cheapest: Fare | null): string | null {
  if (!cheapest) return null;
  return `Nothing these dates, cheapest in ${MONTHS_LONG[+cheapest.depart.slice(5, 7) - 1]}: $${cheapest.price.toLocaleString("en-US")}`;
}

/** A country's undated complete trip (for the "cheapest in <Month>" line). */
export function undatedCheapest(g: GlobeResponse | null, cc: string): Fare | null {
  return shownFor(g?.countries[cc]).fare;
}
