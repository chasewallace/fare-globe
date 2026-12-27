// Twists UI (FLAGS.twists, off by default): a "Surprise me" button and a "Weekend escapes" button under the
// map buttons. Mounted only when the flag is on; main.ts passes in what it needs (host), so this module
// owns no app state.
import { ageHtml, ageLabel, showable } from "../age";
import "./twists.css";
import { countryName } from "../countries";
import { esc, extLink } from "../dom";
import { etDay } from "../et-day";
import { formatDateRange, formatPrice } from "../format";
import type { DatesFile } from "../dates";
import { pickSurprise, type Candidate } from "./surprise";
import { KIND_LABEL, weekendEscapes, type WeekendEscape } from "./weekends";

export interface TwistsHost {
  /** each country's shown trip for Surprise me: Anywhere's own dates and the shared filters, never the Dates tab's */
  candidates(): Candidate[];
  /** visited on this device plus the been-there config */
  visited(): Set<string>;
  /** month files YYYY-MM (null when a month has none) */
  loadMonths(months: string[]): Promise<(DatesFile | null)[]>;
  openCountry(cc: string): void;
  /** open a country with an exact round-trip date filter for that trip */
  openTrip(cc: string, depart: string, ret: string): void;
  toast(text: string, ms?: number): void;
}

/** The next 12 departure months, starting with the current one (matches the export's dates/ files). */
export function nextMonths(today: string, n = 12): string[] {
  const y = +today.slice(0, 4);
  const m = +today.slice(5, 7) - 1;
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export function surpriseText(c: Candidate): string {
  const f = c.fare;
  const age = ageLabel(f);
  return `Surprise: ${f.destCityName}, ${countryName(c.cc)} · ${formatDateRange(f.depart, f.return)} · ${formatPrice(f.price)} round trip${age ? ` · ${age.text}` : ""}`;
}

export function weekendsHtml(list: WeekendEscape[] | null, error = false): string {
  let html = `<div class="lp-title">Weekend escapes from DC</div>
    <div class="lp-sub">Round trips, Fri–Sun or Thu–Mon. Observed fares only.</div>`;
  if (error) return html + `<div class="lp-sub">Couldn't load the dated fares.</div>`;
  if (!list) return html + `<div class="lp-sub">Loading…</div>`;
  if (!list.length) return html + `<div class="lp-sub">No weekend round trips in the stored fares right now.</div>`;
  for (const e of list) {
    if (!showable(e)) continue; // C16
    html += `<div class="tw-row" role="button" tabindex="0" data-tw="trip" data-cc="${esc(e.cc)}" data-d="${esc(e.depart)}" data-r="${esc(e.return)}">
      <div class="tw-main"><span>${esc(e.destName)}, ${esc(countryName(e.cc))}</span><span class="tw-price">${esc(formatPrice(e.price))}</span>${ageHtml(e)}</div>
      <div class="tw-sub">${esc(KIND_LABEL[e.kind])} ${esc(formatDateRange(e.depart, e.return))} · ${esc(e.origin)} ⇄ ${esc(e.dest)}</div>
      ${extLink(e.deepLink, "Aviasales ↗")}
    </div>`;
  }
  return html;
}

const DICE = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="9" r="1.5" fill="currentColor"/><circle cx="15" cy="15" r="1.5" fill="currentColor"/><circle cx="15" cy="9" r="1.5" fill="currentColor"/><circle cx="9" cy="15" r="1.5" fill="currentColor"/></svg>`;
const WEEKEND = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M13 13.5h4v3h-4z" fill="currentColor"/></svg>`;


export function mountTwists(host: TwistsHost, root: HTMLElement = document.querySelector<HTMLElement>(".map-buttons")!) {
  const surpriseBtn = document.createElement("button");
  surpriseBtn.type = "button";
  surpriseBtn.className = "round";
  surpriseBtn.setAttribute("aria-label", "Surprise me");
  surpriseBtn.innerHTML = DICE;
  const weekendBtn = document.createElement("button");
  weekendBtn.type = "button";
  weekendBtn.className = "round";
  weekendBtn.setAttribute("aria-label", "Weekend escapes");
  weekendBtn.innerHTML = WEEKEND;
  root.append(surpriseBtn, weekendBtn);

  const pop = document.createElement("div");
  pop.className = "layers-pop twists-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Weekend escapes");
  document.body.appendChild(pop);

  let last: string | null = null;
  surpriseBtn.addEventListener("click", () => {
    const pick = pickSurprise(host.candidates(), { exclude: host.visited(), last });
    if (!pick) return host.toast("No complete round trips to pick from yet");
    last = pick.cc;
    // Open that exact trip, so the card shows the trip the toast names whatever dates a tab has set.
    if (pick.fare.return) host.openTrip(pick.cc, pick.fare.depart, pick.fare.return);
    else host.openCountry(pick.cc);
    host.toast(surpriseText(pick), 3600);
  });

  let list: WeekendEscape[] | null = null;
  const close = () => {
    pop.classList.remove("open");
    weekendBtn.classList.remove("on");
  };
  weekendBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const open = pop.classList.toggle("open");
    weekendBtn.classList.toggle("on", open);
    if (!open) return;
    pop.innerHTML = weekendsHtml(list);
    if (list) return;
    try {
      const today = etDay();
      list = weekendEscapes(await host.loadMonths(nextMonths(today)), today);
      pop.innerHTML = weekendsHtml(list);
    } catch {
      pop.innerHTML = weekendsHtml(null, true);
    }
  });
  const choose = (t: HTMLElement) => {
    close();
    host.openTrip(t.dataset.cc!, t.dataset.d!, t.dataset.r!);
  };
  pop.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest("a")) return; // "Check live" opens the booking site
    const row = target.closest<HTMLElement>("[data-tw=trip]");
    if (row) choose(row);
  });
  pop.addEventListener("keydown", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-tw=trip]");
    if (row && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      choose(row);
    }
  });
  document.addEventListener("pointerdown", (e) => {
    if (!pop.classList.contains("open")) return;
    if (pop.contains(e.target as Node) || weekendBtn.contains(e.target as Node)) return;
    close();
  });
}
