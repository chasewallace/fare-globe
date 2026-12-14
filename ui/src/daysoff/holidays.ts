// US federal holidays (5 U.S.C. 6103), with the observed-day rule for federal workers: a holiday on a
// Saturday is observed the Friday before, on a Sunday the Monday after. Pure date math, no data file.

export interface Holiday {
  /** observed day, YYYY-MM-DD (the day off) */
  day: string;
  name: string;
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const dow = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).getUTCDay();

/** The nth (1-based) weekday `wd` of month m (0-based); n = -1 for the last one. */
function nthWeekday(y: number, m: number, wd: number, n: number): string {
  if (n > 0) {
    const first = dow(y, m, 1);
    return iso(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const last = dow(y, m, lastDay);
  return iso(y, m, lastDay - ((last - wd + 7) % 7));
}

function observed(y: number, m: number, d: number): string {
  const w = dow(y, m, d);
  return iso(y, m, d + (w === 6 ? -1 : w === 0 ? 1 : 0));
}

/** The eleven federal holidays observed in calendar year `y` (New Year's Day of y+1 can fall on Dec 31 of y). */
export function federalHolidays(y: number): Holiday[] {
  const list: Holiday[] = [
    { day: observed(y, 0, 1), name: "New Year's Day" },
    { day: nthWeekday(y, 0, 1, 3), name: "MLK Day" },
    { day: nthWeekday(y, 1, 1, 3), name: "Presidents' Day" },
    { day: nthWeekday(y, 4, 1, -1), name: "Memorial Day" },
    { day: observed(y, 5, 19), name: "Juneteenth" },
    { day: observed(y, 6, 4), name: "Independence Day" },
    { day: nthWeekday(y, 8, 1, 1), name: "Labor Day" },
    { day: nthWeekday(y, 9, 1, 2), name: "Columbus Day" },
    { day: observed(y, 10, 11), name: "Veterans Day" },
    { day: nthWeekday(y, 10, 4, 4), name: "Thanksgiving" },
    { day: observed(y, 11, 25), name: "Christmas" },
  ];
  const nextNewYear = observed(y + 1, 0, 1);
  if (nextNewYear.startsWith(`${y}-`)) list.push({ day: nextNewYear, name: "New Year's Day" });
  return list.filter((h) => h.day.startsWith(`${y}-`)).sort((a, b) => a.day.localeCompare(b.day));
}

/** Holidays observed from `from` to `to` inclusive, keyed by day. */
export function holidaysBetween(from: string, to: string): Map<string, string> {
  const out = new Map<string, string>();
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) {
    for (const h of federalHolidays(y)) if (h.day >= from && h.day <= to) out.set(h.day, h.name);
  }
  return out;
}
