// The dock's chips (Audit 2, 4.4; Audit 4 C110, C111, C151): `Filters`, `Any dates`, `Any stops`, `Any price`,
// `Everywhere`. Each shows its value once set. `Everywhere` holds the choice `By train from Union Station`.
// Chips only act on the prices already on the phone: nothing here searches.
import { esc } from "./dom";
import { formatPrice } from "./format";
import { chipText, type DateFilter } from "./dates";
import type { Filters, Where } from "./filters/model";

export type Stops = 0 | 1 | null;
export type Place = Where | "train";
export const STOPS_KEY = "antipode.stops";

export function readStops(s: Pick<Storage, "getItem"> | null): Stops {
  const v = s?.getItem(STOPS_KEY);
  return v === "0" ? 0 : v === "1" ? 1 : null;
}
export const stopsLabel = (s: Stops) => (s === 0 ? "Nonstop" : s === 1 ? "≤ 1 stop" : "Any stops");
/** Any stops → Nonstop → ≤ 1 stop → Any stops. */
export const nextStops = (s: Stops): Stops => (s === null ? 0 : s === 0 ? 1 : null);
/** A fare that doesn't say how many stops stays in (it goes last), never hidden for what it didn't say. */
export const fitsStops = (stops: number | null | undefined, max: Stops) => max == null || stops == null || stops < 0 || stops <= max;

export const PLACES: { id: Place; label: string }[] = [
  { id: "all", label: "Everywhere" },
  { id: "intl", label: "Abroad" },
  { id: "us", label: "US" },
  { id: "train", label: "By train from Union Station" },
];
const placeChip = (p: Place) => (p === "train" ? "By train" : PLACES.find((x) => x.id === p)!.label);

export interface DockModel {
  filters: Filters;
  /** how many Filters-panel settings are on (trip length, regions, sort) */
  count: number;
  dates: DateFilter | null;
  stops: Stops;
  place: Place;
  placeOpen: boolean;
  /** "43 of 101 places · Clear" over a filtered list; null when nothing is hidden */
  showing?: { shown: number; of: number } | null;
}

const chip = (action: string, label: string, on: boolean, extra = "") =>
  `<button type="button" class="dchip${on ? " on" : ""}" data-action="${action}" aria-pressed="${on}"${extra}>${esc(label)}</button>`;

export function dockChipsHtml(m: DockModel): string {
  const f = m.filters;
  const chips = [
    chip("fb-toggle", m.count ? `Filters · ${m.count}` : "Filters", m.count > 0),
    chip("chip-dates", m.dates ? chipText(m.dates) : "Any dates", !!m.dates),
    chip("chip-stops", stopsLabel(m.stops), m.stops != null),
    chip("chip-price", f.maxPrice == null ? "Any price" : `≤ ${formatPrice(f.maxPrice)}`, f.maxPrice != null),
    chip("chip-where", placeChip(m.place), m.place !== "all", ` aria-expanded="${m.placeOpen}"`),
  ].join("");
  const places = m.placeOpen
    ? `<div class="dchip-choices" role="radiogroup" aria-label="Where">${PLACES.map(
        (p) => `<button type="button" class="dchip${m.place === p.id ? " on" : ""}" role="radio" aria-checked="${m.place === p.id}" data-action="set-place" data-place="${p.id}">${esc(p.label)}</button>`,
      ).join("")}</div>`
    : "";
  const showing = m.showing && m.showing.shown < m.showing.of
    ? `<div class="dock-showing">${m.showing.shown} of ${m.showing.of} places · <button type="button" class="link small" data-action="fb-reset">Clear</button></div>`
    : "";
  return `<div class="dock-chips" role="toolbar" aria-label="Filters">${chips}</div>${places}${showing}`;
}

/** The price chip steps through the same choices as the Filters panel. */
export function nextPrice(cur: number | null, steps: (number | null)[]): number | null {
  const i = steps.indexOf(cur);
  return steps[(i + 1) % steps.length] ?? null;
}
