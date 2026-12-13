// Date input: matching on stored data only (public/api/dates/YYYY-MM.json); the browser never calls a fare API.
//
// Filter: depart date d, optional return date r, flex = 0 (exact), 3 (plus/minus 3 days), "month" (whole
// month) or "window" (d..r is a from/to window).
//   - a fare matches when its depart date is in the window around d;
//   - round trip: its return date must also be in the window around r (when r is set);
//   - whole month: any depart in d's month, with any return;
//   - window: depart on or after From (d) and, for a round trip, back on or before To (r); a one-way must
//     depart inside the window. With no To yet, the window is the From day alone.
// Lives in the URL (?d=2027-01-12&r=2027-01-19&flex=3) so it survives a PWA restart. No d = no filter, and
// everything works as before.
import type { TripType } from "./triptype";
import type { Fare, GlobeResponse } from "./types";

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
  type: TripType;
  price: number;
  seenAt: string;
  deepLink: string;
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

/** Does a stored fare row fall in the window? `trip` = the trip type being matched (decides whether r applies). */
export function matches(row: Pick<DateRow, "depart" | "return">, f: DateFilter, trip: TripType): boolean {
  if (f.flex === "month") return row.depart.slice(0, 7) === f.d.slice(0, 7);
  if (f.flex === "window") {
    const to = f.r ?? f.d;
    if (row.depart < f.d || row.depart > to) return false;
    if (trip === "ow") return true;
    return !!row.return && row.return <= to;
  }
  if (!within(row.depart, f.d, f.flex)) return false;
  if (trip === "ow" || !f.r) return true;
  return !!row.return && within(row.return, f.r, f.flex);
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

export interface DateMatch {
  row: DateRow;
  /** a fare of the other trip type, shown with a small label because none of the selected type matched */
  otherType: boolean;
}

/**
 * Cheapest matching row per country, selected trip type first; a country with no match of that type falls
 * back to a matching row of the other type (labelled in the UI), same as the undated view.
 */
export function cheapestMatches(files: (DatesFile | null)[], f: DateFilter, trip: TripType): Map<string, DateMatch> {
  const own = new Map<string, DateRow>();
  const other = new Map<string, DateRow>();
  for (const file of files) {
    if (!file) continue;
    for (const [cc, rows] of Object.entries(file.countries)) {
      for (const row of rows) {
        const m = row.type === trip ? own : other;
        if (!matches(row, f, row.type)) continue;
        const cur = m.get(cc);
        if (!cur || row.price < cur.price) m.set(cc, row);
      }
    }
  }
  const out = new Map<string, DateMatch>();
  for (const [cc, row] of own) out.set(cc, { row, otherType: false });
  for (const [cc, row] of other) if (!out.has(cc)) out.set(cc, { row, otherType: true });
  return out;
}

// ---- display ------------------------------------------------------------------------------------

const AVIASALES = "https://www.aviasales.com";

/** A date row as a UI Fare (for the list, pills and the country card). */
export function rowToFare(row: DateRow, cc: string, names: Record<string, string> | undefined, now = Date.now()): Fare {
  const seen = Date.parse(row.seenAt);
  const f: Fare = {
    price: row.price,
    depart: row.depart,
    return: row.return,
    oneWay: row.type === "ow",
    originAirport: row.origin,
    destAirport: row.dest,
    destCity: row.dest,
    destCityName: names?.[row.dest] ?? row.dest,
    countryCode: cc,
    airline: "",
    stops: -1,
    market: "us",
    seenDaysAgo: isNaN(seen) ? 0 : Math.max(0, Math.floor((now - seen) / DAY_MS)),
    stale: false,
    estimate: false,
    deepLink: row.deepLink,
  };
  if (row.deepLink.startsWith(AVIASALES + "/")) f.link = row.deepLink.slice(AVIASALES.length);
  return f;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const md = (d: string) => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;

/** "Jan 12–19, ±3d", "Jan 30–Feb 4, exact", "Jan 12, ±3d", "January 2027, whole month", "Mar 20–Apr 5, window". */
export function chipText(f: DateFilter, trip: TripType): string {
  if (f.flex === "month") return `${MONTHS_LONG[+f.d.slice(5, 7) - 1]} ${f.d.slice(0, 4)}, whole month`;
  if (f.flex === "window") {
    const to = f.r ?? f.d;
    const span = to === f.d ? md(f.d) : to.slice(0, 7) === f.d.slice(0, 7) ? `${md(f.d)}–${+to.slice(8, 10)}` : `${md(f.d)}–${md(to)}`;
    return `${span}, window`;
  }
  let dates = md(f.d);
  if (trip === "rt" && f.r) dates += f.r.slice(0, 7) === f.d.slice(0, 7) ? `–${+f.r.slice(8, 10)}` : `–${md(f.r)}`;
  return `${dates}, ${f.flex === 0 ? "exact" : `±${f.flex}d`}`;
}

/** "Nothing these dates, cheapest in March: $412" (null when the country has no fare at all). */
export function nothingText(cheapest: Fare | null): string | null {
  if (!cheapest) return null;
  return `Nothing these dates, cheapest in ${MONTHS_LONG[+cheapest.depart.slice(5, 7) - 1]}: $${cheapest.price.toLocaleString("en-US")}`;
}

/** Undated fare of the trip type for a country (for the "cheapest in <Month>" line). */
export function undatedCheapest(g: GlobeResponse | null, cc: string, trip: TripType): Fare | null {
  const e = g?.countries[cc];
  if (!e) return null;
  const own = trip === "rt" ? e.cheapestRoundTrip : e.cheapestOneWay;
  if (own !== undefined) return own ?? (trip === "rt" ? e.cheapestOneWay : e.cheapestRoundTrip) ?? null;
  return e.cheapest;
}
