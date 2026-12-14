// Anywhere by month and the live check on every row (docs/dates-anywhere.md). Two flags, both off by default:
//
// - monthPicker: a row of month chips on the Anywhere list ("Any time", "Dec 26 · 65", ...). A chip sets the
//   date filter to that whole month (flex "month"), so the globe and the list show each country's cheapest
//   complete DC round trip departing that month, ranked cheapest first. The count is the number of countries
//   with at least one such trip in the month's date file. "Any time" clears the filter.
// - liveCheck: every row of the Anywhere / Dates list shows how old its fare is ("seen 2 days ago") and gets a
//   "Check live" link that opens a new live search for the same trip and dates on Google Flights (a round
//   trip, or a multi-city search for the two tickets of a "2 tickets" trip). That search is the live price:
//   nothing on the row is an estimate, and the row's price is the cached quote it was built from.
//
// Pure helpers, so the tests run them without a DOM. Rendering hooks live in views.ts and main.ts.
import { esc } from "./dom";
import { googleFlightsLink, googleFlightsMultiCity, seenText } from "./format";
import type { DateFilter, DatesFile } from "./dates";
import type { Fare } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** YYYY-MM for this month and the next n-1 (local calendar). */
export function upcomingMonths(now: Date = new Date(), n = 12): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
}

/** Countries with at least one complete trip (a row with a return date) in a month's date file. */
export function countriesInMonth(file: DatesFile | null | undefined): number {
  if (!file) return 0;
  let n = 0;
  for (const rows of Object.values(file.countries)) if (rows.some((r) => r.type === "rt" && !!r.return)) n++;
  return n;
}

/** The date filter a month chip sets: the whole month. */
export function monthFilter(ym: string): DateFilter {
  return { d: `${ym}-01`, r: null, flex: "month" };
}

/** The month chip that matches the current filter, if the filter is a whole month. */
export function activeMonth(f: DateFilter | null): string | null {
  return f && f.flex === "month" ? f.d.slice(0, 7) : null;
}

/** "Dec 26" */
/** "Jan ’27": the apostrophe keeps the year from reading as a day of the month ("Jan 27"). */
export const monthLabel = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ’${ym.slice(2, 4)}`;

export interface MonthChip {
  ym: string;
  /** countries with a complete trip that month; null while the file is loading */
  count: number | null;
}

/** "Any time" + one chip per month. Months with no trip are shown dimmed but still tappable (it may fill tonight). */
export function monthChipsHtml(chips: MonthChip[], active: string | null): string {
  const chip = (ym: string, label: string, count: number | null) => {
    const on = active === ym || (!active && ym === "");
    const sub = count == null ? "" : `<span class="mc-n">${count}</span>`;
    return `<button type="button" class="mchip${on ? " on" : ""}${count === 0 ? " empty" : ""}" data-action="when-month" data-ym="${esc(ym)}" aria-pressed="${on}">${esc(label)}${sub}</button>`;
  };
  return `<div class="mchips" role="group" aria-label="When">${chip("", "Any time", null)}${chips.map((c) => chip(c.ym, monthLabel(c.ym), c.count)).join("")}</div>`;
}

/**
 * A new live search for the same trip and dates (Google Flights): the round trip with its dates, or the two
 * one-way tickets of a "2 tickets" trip as one multi-city search. Null when the dates are missing.
 */
export function liveSearchUrl(f: Pick<Fare, "originAirport" | "destAirport" | "depart" | "return" | "trip">): string | null {
  const pieces = f.trip?.kind === "two-one-ways" ? f.trip.pieces : null;
  if (pieces && pieces.length >= 2) {
    if (pieces.some((p) => !p.depart || !p.originAirport || !p.destAirport)) return null;
    return googleFlightsMultiCity(pieces);
  }
  if (!f.depart || !f.return || !f.originAirport || !f.destAirport) return null;
  return googleFlightsLink({ originAirport: f.originAirport, destAirport: f.destAirport, depart: f.depart, return: f.return });
}

/** The age text and live link added to a list row (liveCheck). */
export function rowLiveHtml(f: Pick<Fare, "originAirport" | "destAirport" | "depart" | "return" | "trip" | "seenDaysAgo">): { age: string; link: string } {
  const seen = seenText(f.seenDaysAgo);
  const url = liveSearchUrl(f);
  return {
    age: seen ? `<span class="row-age">${esc(seen)}</span>` : "",
    link: url ? `<a class="row-live" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Check live</a>` : "",
  };
}
