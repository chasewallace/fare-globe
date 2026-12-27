// Days-off planner markup. Rows reuse the Anywhere list's .row classes; tapping a row opens that country
// with the trip's exact dates.
import { ageHtml, showable } from "../age";
import { countryName } from "../countries";
import { esc } from "../dom";
import { formatDateRange, formatPrice } from "../format";
import { CAPS, SORTS, type HolidayPick, type OffCap, type OffSort, type OffTrip } from "./model";
import "./daysoff.css";

export const TOP_N = 30;

export interface OffModel {
  open: boolean;
  status: "idle" | "loading" | "ready" | "error" | "unavailable";
  /** countries loaded so far / to load, while loading */
  loaded: number;
  total: number;
  trips: OffTrip[];
  list: OffTrip[];
  picks: HolidayPick[];
  cap: OffCap;
  sort: OffSort;
  leaveAfterWork: boolean;
  showAll: boolean;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const wd = (d: string) => WD[new Date(`${d}T00:00:00Z`).getUTCDay()];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${wd(d)} ${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;

export const offText = (n: number) => (n === 0 ? "no days off" : n === 1 ? "1 day off" : `${n} days off`);
export const capText = (c: OffCap) => (c == null ? "Any" : c === 0 ? "None" : `≤ ${c}`);

export function tripRowHtml(t: OffTrip, note = ""): string {
  const seen = { seenAt: /^\d{4}-\d{2}-\d{2}$/.test(t.seenDay) ? `${t.seenDay}T00:00:00Z` : t.seenDay };
  if (!showable(seen)) return ""; // C16: a price seen over 7 days ago isn't shown

  const sub = [`${wd(t.depart)}–${wd(t.return)} ${formatDateRange(t.depart, t.return)}`, `${t.nights} night${t.nights === 1 ? "" : "s"}`, t.twoTickets ? "2 tickets" : "", note || t.holidays.join(", ")]
    .filter(Boolean)
    .join(" · ");
  return `<li><button type="button" class="row do-row" data-action="do-trip" data-cc="${esc(t.cc)}" data-d="${esc(t.depart)}" data-r="${esc(t.return)}">
    <span class="do-off${t.daysOff === 0 ? " zero" : ""}"><b>${t.daysOff}</b><small>${t.daysOff === 1 ? "day" : "days"} off</small></span>
    <span class="main"><span class="name">${esc(t.destName)}, ${esc(countryName(t.cc))}</span><span class="sub"><span>${esc(sub)}</span></span></span>
    <span class="right"><span class="price">${esc(formatPrice(t.price))}</span>${ageHtml(seen)}</span>
  </button></li>`;
}

/** Heading over the per-country list. */
export function listTitle(cap: OffCap): string {
  if (cap == null) return "Best trip per country";
  if (cap === 0) return "Best trip per country, no days off";
  return `Best trip per country, up to ${offText(cap)}`;
}

export function controlsHtml(m: OffModel): string {
  const cap = CAPS.map((c) => `<button type="button" class="do-chip${c === m.cap ? " on" : ""}" data-action="do-cap" data-cap="${c ?? "any"}" aria-pressed="${c === m.cap}">${esc(capText(c))}</button>`).join("");
  const sort = SORTS.map((s) => `<button type="button" class="do-chip${s.id === m.sort ? " on" : ""}" data-action="do-sort" data-sort="${s.id}" aria-pressed="${s.id === m.sort}">${s.label}</button>`).join("");
  return `<div class="do-controls">
    <div class="do-line"><span class="do-label">Days off</span><div class="do-chips" role="group" aria-label="Most vacation days">${cap}</div></div>
    <div class="do-line"><span class="do-label">Sort</span><div class="do-chips" role="group" aria-label="Sort">${sort}</div></div>
    <label class="do-toggle"><input type="checkbox" data-action="do-leave" ${m.leaveAfterWork ? "checked" : ""}> Leave after work (don't count the day you fly out)</label>
  </div>`;
}

export function daysOffHtml(m: OffModel): string {
  let html = `<header class="card-head"><div class="titles"><h2>Fewest days off</h2><div class="sub">Whole trips from DC, weekends and federal holidays free</div></div><button type="button" class="close" data-action="do-close" aria-label="Close">×</button></header>`;
  if (m.status === "unavailable") return html + `<div class="empty"><div class="empty-title">Not available with sample data</div></div>`;
  if (m.status === "idle" || m.status === "loading") {
    const n = m.total ? ` (${m.loaded} of ${m.total} countries)` : "";
    return html + `<div class="footnote">Loading every stored trip${n}…</div>`;
  }
  if (m.status === "error") return html + `<div class="empty"><div class="empty-title">Couldn't load the trips</div><button type="button" class="link" data-action="do-retry">Try again</button></div>`;
  html += controlsHtml(m);
  if (m.picks.length) {
    html += `<div class="do-h">Holiday long weekends</div><ol class="rank-list do-list">${m.picks
      .map((p) => tripRowHtml(p.trip, `${p.name} ${short(p.day)}`))
      .join("")}</ol>`;
  }
  html += `<div class="do-h">${esc(listTitle(m.cap))}</div>`;
  if (!m.list.length) {
    const what = m.cap == null ? "No stored trip fits your filters" : m.cap === 0 ? "No stored trip fits in a weekend or holiday" : `No stored trip fits in ${offText(m.cap)}`;
    html += `<div class="empty"><div class="empty-title">${what}</div><div class="muted">Try allowing more days off, or loosen the filters above.</div></div>`;
  } else {
    const shown = m.showAll ? m.list : m.list.slice(0, TOP_N);
    html += `<ol class="rank-list do-list">${shown.map((t) => tripRowHtml(t)).join("")}</ol>`;
    if (!m.showAll && m.list.length > TOP_N) html += `<button type="button" class="link lb-more" data-action="do-all">Show all ${m.list.length}</button>`;
  }
  html += `<p class="blurb muted">Days off = weekdays from the day you leave to the day you land back, minus federal holidays (observed days). Prices are the real round trips or pairs of one-ways stored for those exact dates; tap one to see it.</p>`;
  return html;
}
