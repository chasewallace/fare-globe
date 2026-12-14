// Weekend escapes from DC (FLAGS.twists): complete round trips that leave Friday and return Sunday, or
// leave Thursday and return Monday. Built from the dated fares the export already keeps
// (public/api/dates/YYYY-MM.json, the cheapest fare per departure week per trip type), so a weekend
// itinerary that wasn't its week's cheapest is not seen here. Every row is one observed round-trip ticket
// (seenAt); a row without a real price, or flagged estimate, is dropped.
import { isCompleteRoundTrip } from "./complete";
import type { DateRow, DatesFile } from "../dates";

export type WeekendKind = "fri-sun" | "thu-mon";

export interface WeekendEscape {
  cc: string;
  kind: WeekendKind;
  origin: string;
  dest: string;
  destName: string;
  depart: string;
  return: string;
  price: number;
  seenAt: string;
  deepLink: string;
}

const DAY_MS = 86_400_000;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay(); // 0 = Sunday

/** Fri -> Sun (2 nights) or Thu -> Mon (4 nights); dates are local calendar days. */
export function weekendKind(depart: string, ret: string): WeekendKind | null {
  const nights = dayNum(ret) - dayNum(depart);
  const wd = weekday(depart);
  if (wd === 5 && nights === 2) return "fri-sun";
  if (wd === 4 && nights === 4) return "thu-mon";
  return null;
}

export const KIND_LABEL: Record<WeekendKind, string> = { "fri-sun": "Fri–Sun", "thu-mon": "Thu–Mon" };

function escapeOf(cc: string, row: DateRow, names: Record<string, string> | undefined): WeekendEscape | null {
  if (row.type !== "rt") return null;
  if (!isCompleteRoundTrip({ origin: row.origin, depart: row.depart, return: row.return, oneWay: false, price: row.price, estimate: (row as { estimate?: boolean }).estimate })) return null;
  const kind = weekendKind(row.depart, row.return!);
  if (!kind) return null;
  return {
    cc,
    kind,
    origin: row.origin,
    dest: row.dest,
    destName: names?.[row.dest] ?? row.dest,
    depart: row.depart,
    return: row.return!,
    price: row.price,
    seenAt: row.seenAt,
    deepLink: row.deepLink,
  };
}

/**
 * Every weekend escape departing on or after `today`, cheapest first. The same trip appearing in two
 * month files is listed once.
 */
export function weekendEscapes(files: (DatesFile | null)[], today: string, exclude: Set<string> = new Set()): WeekendEscape[] {
  const seen = new Map<string, WeekendEscape>();
  for (const file of files) {
    if (!file) continue;
    for (const [cc, rows] of Object.entries(file.countries ?? {})) {
      if (exclude.has(cc)) continue;
      for (const row of rows) {
        const e = escapeOf(cc, row, file.names);
        if (!e || e.depart <= today) continue; // a trip leaving today has gone
        const key = `${cc}|${e.dest}|${e.depart}|${e.return}`;
        const cur = seen.get(key);
        if (!cur || e.price < cur.price) seen.set(key, e);
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.price - b.price || a.depart.localeCompare(b.depart));
}
