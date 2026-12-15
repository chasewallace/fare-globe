// Days-off planner: every stored whole trip from DC (public/api/grid/CC.json, all depart/return pairs) with
// the vacation days it costs, counting weekdays away that aren't federal holidays. Only stored fares; a
// date pair with nothing stored never appears, and nothing is estimated.
import type { GridFile } from "../date-grid";
import { holidaysBetween } from "./holidays";

export interface OffTrip {
  cc: string;
  dest: string;
  destName: string;
  origin: string;
  depart: string;
  return: string;
  price: number;
  seenDay: string;
  nights: number;
  /** "2 tickets": two real one-ways */
  twoTickets: boolean;
  /** vacation days needed */
  daysOff: number;
  /** names of federal holidays inside the trip that save a day */
  holidays: string[];
}

/** "value" = most nights away per vacation day (Dec 15: a $953 trip is no deal at 59 nights). */
export type OffSort = "cheapest" | "value" | "soonest";
/** Max days off; null = any */
export type OffCap = number | null;

export interface OffOptions {
  /** don't count the departure day (an evening flight after work) */
  leaveAfterWork: boolean;
}

export const CAPS: OffCap[] = [0, 1, 2, 3, 5, null];
export const SORTS: { id: OffSort; label: string }[] = [
  { id: "cheapest", label: "Cheapest" },
  { id: "value", label: "Nights per day off" },
  { id: "soonest", label: "Soonest" },
];

const DAY_MS = 86_400_000;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const dayAt = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Vacation days for a trip: weekdays from depart to return inclusive that aren't holidays. */
export function daysOffFor(depart: string, ret: string, holidays: Map<string, string>, opts: OffOptions = { leaveAfterWork: false }) {
  let off = 0;
  const names: string[] = [];
  const start = dayNum(depart) + (opts.leaveAfterWork ? 1 : 0);
  for (let n = dayNum(depart); n <= dayNum(ret); n++) {
    const day = dayAt(n);
    const wd = new Date(n * DAY_MS).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const h = holidays.get(day);
    if (h) {
      if (!names.includes(h)) names.push(h);
      continue;
    }
    if (n >= start) off++;
  }
  return { off, names };
}

/** All usable trips in the loaded grid files, departing on or after `today`. */
export function tripsFromGrids(files: GridFile[], today: string, opts: OffOptions): OffTrip[] {
  const out: OffTrip[] = [];
  let last = today;
  for (const f of files) for (const c of f.cells) if (c[1] > last) last = c[1];
  const holidays = holidaysBetween(today, last);
  for (const f of files) {
    const seen = new Map<string, OffTrip>();
    for (const [depart, ret, price, seenDay, dest, origin, pieces] of f.cells) {
      if (!ISO_DAY.test(depart) || !ISO_DAY.test(ret) || depart <= today || ret <= depart) continue;
      if (!Number.isFinite(price) || price <= 0) continue;
      const { off, names } = daysOffFor(depart, ret, holidays, opts);
      const t: OffTrip = {
        cc: f.country,
        dest,
        destName: f.names?.[dest] ?? dest,
        origin,
        depart,
        return: ret,
        price,
        seenDay,
        nights: dayNum(ret) - dayNum(depart),
        twoTickets: !!pieces,
        daysOff: off,
        holidays: names,
      };
      const k = `${depart}|${ret}`;
      const cur = seen.get(k);
      if (!cur || price < cur.price) seen.set(k, t);
    }
    out.push(...seen.values());
  }
  return out;
}

/** Nights away per vacation day; a trip that needs no days off ranks first. */
export const perDayOff = (t: Pick<OffTrip, "nights" | "daysOff">) => (t.daysOff > 0 ? t.nights / t.daysOff : Number.POSITIVE_INFINITY);

const cmp: Record<OffSort, (a: OffTrip, b: OffTrip) => number> = {
  cheapest: (a, b) => a.price - b.price || a.daysOff - b.daysOff || b.nights - a.nights || a.depart.localeCompare(b.depart),
  value: (a, b) => perDayOff(b) - perDayOff(a) || a.price - b.price || a.depart.localeCompare(b.depart),
  soonest: (a, b) => a.depart.localeCompare(b.depart) || a.price - b.price,
};

/** Trips within the cap, best one per country by the sort, in sort order. */
export function pickTrips(trips: OffTrip[], cap: OffCap, sort: OffSort): OffTrip[] {
  const best = new Map<string, OffTrip>();
  for (const t of trips) {
    if (cap != null && t.daysOff > cap) continue;
    const cur = best.get(t.cc);
    if (!cur || cmp[sort](t, cur) < 0) best.set(t.cc, t);
  }
  return [...best.values()].sort(cmp[sort]);
}

export interface HolidayPick {
  day: string;
  name: string;
  trip: OffTrip;
}

/**
 * For each upcoming holiday, the cheapest trip that spans it, costs at most `cap` days off (3 when the cap
 * is "any") and lasts at least 3 nights. Holidays with no such trip are left out.
 */
export function holidayPicks(trips: OffTrip[], today: string, cap: OffCap): HolidayPick[] {
  const max = cap ?? 3;
  const last = trips.reduce((m, t) => (t.return > m ? t.return : m), today);
  const out: HolidayPick[] = [];
  for (const [day, name] of holidaysBetween(today, last)) {
    let pick: OffTrip | null = null;
    for (const t of trips) {
      if (t.depart > day || t.return < day || t.daysOff > max || t.nights < 3) continue;
      if (!pick || t.price < pick.price || (t.price === pick.price && t.nights > pick.nights)) pick = t;
    }
    if (pick) out.push({ day, name, trip: pick });
  }
  return out;
}
