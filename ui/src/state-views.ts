// The US state card (FLAGS.usStates). Built from the country card's pieces (cardHeader, routeLine, the
// price row, ageLine, provenance). A state only ever shows one of its own real round trips; with no real
// round trip it says so and stays grey. No estimates, no sums of one-ways.
import { esc } from "./dom";
import { nothingText, type DateFilter } from "./dates";
import { asOfText, formatDateRange, formatPrice, nights, nightsLabel, provenanceText } from "./format";
import { bandFor } from "./scale";
import { isShowableStateFare } from "./states";
import type { Fare, StatesResponse } from "./types";
import { ageLine, cardHeader, dot, fareLinks, kmLine, routeLine, weakTag } from "./views";
import { usStateName } from "../../src/us-states";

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
  const all = (e?.fares ?? []).filter(isShowableStateFare);
  const fare = isShowableStateFare(m.shown) ? m.shown : null;
  const asOf = m.doc?.asOf ?? null;

  if (fare) {
    html += routeLine(fare);
    const band = bandFor(fare.price);
    html += `<div class="price-row"><div class="pr-left"><div class="dates">${esc(formatDateRange(fare.depart, fare.return, true))}</div><div class="nights">${esc(
      nightsLabel(nights(fare.depart, fare.return)),
    )}${fare.airline ? ` · ${esc(fare.airline)}` : ""}${fare.stops < 0 ? "" : fare.stops ? ` · ${fare.stops} stop${fare.stops > 1 ? "s" : ""}` : " · nonstop"}</div></div>
      <div class="pr-right"><div class="hero-price">${esc(formatPrice(fare.price))}</div><div class="band">${dot(fare.price)}${esc(band?.label ?? "")}</div></div></div>`;
    html += ageLine(asOf, fare.seenDaysAgo, fareLinks(fare));
    const km = kmLine(fare);
    html += `<div class="prov">${weakTag(fare)}${esc(provenanceText(fare))}${km ? ` · <span class="kmgo">${esc(km)}</span>` : ""}</div>`;
    if (fare.unusual) html += `<div class="soft-flag">Unusually cheap, check live before you plan around it</div>`;
  } else if (m.loading) {
    html += `<div class="skeleton card-sk"><div class="sk-row"><i></i><i></i></div><div class="sk-row"><i></i><i></i></div></div>`;
  } else if (m.filter && all.length) {
    const cheapest = all.reduce((a, f) => (f.price < a.price ? f : a));
    html += `<div class="nofare"><div class="nofare-title">${esc(nothingText(cheapest) ?? "Nothing these dates")}</div><div class="sub">Clear the dates to see it, or widen the window.</div></div>`;
  } else {
    html += `<div class="nofare"><div class="nofare-title">No recent round trip</div><div class="sub">No complete round trip from Washington seen lately${
      asOf ? ` (${esc(asOfText(asOf).replace("Indicative · ", ""))})` : ""
    }.</div></div>`;
  }

  // Other real round trips in the state: other cities and weeks, cheapest first.
  const rest = all.filter((f) => f !== m.shown && !(fare && f.destAirport === fare.destAirport && f.depart === fare.depart && f.price === fare.price));
  if (rest.length) {
    html += `<section class="block"><div class="caption">More round trips</div><ol class="rank-list more-trips">${rest
      .slice(0, 12)
      .map(moreTripRow)
      .join("")}</ol></section>`;
  }
  return html;
}

/**
 * One "More round trips" row: the trip, its price, and its own Check live / Compare links for that exact
 * route and dates (a row used to look tappable and do nothing). Each link is a 44 px tap target.
 */
export function moreTripRow(f: Fare): string {
  const l = fareLinks(f);
  const route = `${f.originAirport} to ${f.destAirport}, ${formatDateRange(f.depart, f.return)}`;
  const action = (url: string | null | undefined, text: string, cls: string) =>
    url && /^https:\/\//.test(url)
      ? `<a class="trip-action ${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(`${text}: ${route}`)}">${esc(text)}<span class="ta-chev" aria-hidden="true">›</span></a>`
      : "";
  const actions = action(l.url, "Check live", "ta-check") + action(l.compare, "Compare", "ta-compare");
  return `<li class="more-trip" data-dest="${esc(f.destAirport)}"><div class="mt-top"><span class="main"><span class="name">${esc(f.destCityName)} (${esc(
    f.destAirport,
  )})</span><span class="sub">${esc(f.originAirport)} · ${esc(formatDateRange(f.depart, f.return))}</span></span><span class="right">${dot(
    f.price,
  )}<span class="price">${esc(formatPrice(f.price))}</span></span></div>${actions ? `<div class="trip-actions">${actions}</div>` : ""}</li>`;
}
