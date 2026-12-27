// The US state card (FLAGS.usStates). The same fare sheet as a country (fare-sheet.ts): a state only ever shows
// one of its own real round trips, seen within 7 days, with its age; with none it says so and stays grey. No
// estimates, no sums of one-ways. States on Amtrak's corridor also get `By train` rows (Audit 4, 2.5).
import { esc } from "./dom";
import { nothingText, type DateFilter } from "./dates";
import { formatDateRange, formatPrice } from "./format";
import { ageHtml, showable } from "./age";
import { fareSheetHtml, tripOf } from "./fare-sheet";
import { isShowableStateFare } from "./states";
import { byTrainHtml } from "./trains";
import type { Fare, StatesResponse } from "./types";
import { cardHeader, fareLinks } from "./views";
import { usStateName } from "../../src/us-states";
import { byFitThenFresh } from "../../src/freshness";

/** The exact days a train row can fill in: a picked day (Exact or ±3), never a whole month or a window. */
export function trainDates(f: DateFilter | null): { out: string | null; back: string | null } {
  return f && (f.flex === 0 || f.flex === 3) ? { out: f.d, back: f.r } : { out: null, back: null };
}

export interface StateModel {
  st: string;
  doc: StatesResponse | null;
  /** the fare the globe shows for this state (already date-matched), or null */
  shown: Fare | null;
  filter: DateFilter | null;
  loading: boolean;
}

export function stateHtml(m: StateModel): string {
  const e = m.doc?.states?.[m.st];
  const name = e?.name || usStateName(m.st);
  let html = cardHeader(name, "United States", null);
  const now = Date.now();
  const all = (e?.fares ?? []).filter((f) => isShowableStateFare(f) && showable(f, now));
  const any = isShowableStateFare(m.shown) ? m.shown : null;
  const fare = any && showable(any, now) ? any : null;
  if (any || !m.loading) {
    html += fareSheetHtml(
      { fare, trip: tripOf(any), why: fare ? null : any ? "old" : "never", rare: false, now },
      { name: fare?.destCityName ?? name, code: fare?.destAirport ?? null },
    );
    if (!fare && m.filter && all.length) {
      const cheapest = all.reduce((a, f) => (f.price < a.price ? f : a));
      html += `<div class="footnote muted">${esc(nothingText(cheapest) ?? "Nothing these dates")}</div>`;
    }
  } else {
    html += `<div class="skeleton card-sk"><div class="sk-row"><i></i><i></i></div><div class="sk-row"><i></i><i></i></div></div>`;
  }
  // Trains go under the flights, never among them, and never with a price (Audit 4, 2.5).
  const t = trainDates(m.filter);
  html += byTrainHtml(m.st, t.out, t.back);

  // Other real round trips in the state: other cities and weeks, trips you'd take first (C22).
  const rest = all
    .filter((f) => f !== m.shown && !(fare && f.destAirport === fare.destAirport && f.depart === fare.depart && f.price === fare.price))
    .sort((a, b) => byFitThenFresh(a, b, now));
  if (rest.length) {
    html += `<section class="block"><div class="caption">More round trips</div><ol class="rank-list more-trips">${rest
      .slice(0, 12)
      .map((f) => moreTripRow(f, now))
      .join("")}</ol></section>`;
  }
  return html;
}

/**
 * One "More round trips" row: the trip, its price, and its own Check live / Compare links for that exact
 * route and dates (a row used to look tappable and do nothing). Each link is a 44 px tap target.
 */
export function moreTripRow(f: Fare, now: number = Date.now()): string {
  const l = fareLinks(f);
  const route = `${f.originAirport} to ${f.destAirport}, ${formatDateRange(f.depart, f.return)}`;
  const action = (url: string | null | undefined, text: string, cls: string) =>
    url && /^https:\/\//.test(url)
      ? `<a class="trip-action ${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(`${text}: ${route}`)}">${esc(text)}<span class="ta-chev" aria-hidden="true">›</span></a>`
      : "";
  // `Check live` means a check inside the app now (C57); these open the two sites for this exact trip.
  const av = l.url && /aviasales\.com/.test(l.url);
  const actions = action(l.url, av ? "Aviasales" : "Google Flights", "ta-check") + action(l.compare, "Google Flights", "ta-compare");
  return `<li class="more-trip" data-dest="${esc(f.destAirport)}"><div class="mt-top"><span class="main"><span class="name">${esc(f.destCityName)} (${esc(
    f.destAirport,
  )})</span><span class="sub">${esc(f.originAirport)} · ${esc(formatDateRange(f.depart, f.return))}</span></span><span class="right"><span class="price">${esc(
    formatPrice(f.price),
  )}</span>${ageHtml(f, now)}</span></div>${actions ? `<div class="trip-actions">${actions}</div>` : ""}</li>`;
}
