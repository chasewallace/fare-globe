// The shared filter bar. Closed: what's on as chips with an x (or plain grey text at the defaults), a count
// and Reset. Open: labelled rows of wrapping chips. Chips carry data-action="fb-set" data-key data-val, the
// x carries data-action="fb-clear" data-key; main.ts applies them with setFilter() / clearPart().
import { esc } from "../dom";
import { formatPrice } from "../format";
import {
  changedParts,
  COUNTRY_PICKS,
  filterCount,
  LENGTHS,
  MAX_PRICES,
  nightsText,
  offers,
  sortGroup,
  sortOf,
  SORTS,
  sortText,
  WHERES,
  type Filters,
  type Scope,
} from "./model";
import { REGIONS } from "./regions";
import "./filters.css";

const chip = (key: string, val: string, label: string, on: boolean, title = "") =>
  `<button type="button" class="fb-chip${on ? " on" : ""}" data-action="fb-set" data-key="${key}" data-val="${esc(val)}" aria-pressed="${on}"${
    title ? ` title="${esc(title)}"` : ""
  }>${esc(label)}</button>`;

const row = (label: string, chips: string, note = "") =>
  `<div class="fb-line"><div class="fb-label">${esc(label)}</div><div class="fb-chips">${chips}</div>${note ? `<div class="fb-note">${note}</div>` : ""}</div>`;

const v = (x: number | null) => (x == null ? "any" : String(x));

/** Price per mile in words, shown under the Sort row and over the list while it is the sort. */
export const PER_MILE_NOTE = "Whole-trip price ÷ straight-line miles flown, there and back";

export interface BarOptions {
  /** rows the screen shows with these filters, for the footer ("34 shown") */
  shown?: number | null;
}

export function filterBarHtml(f: Filters, scope: Scope, open: boolean, opts: BarOptions = {}): string {
  const parts = changedParts(f, scope);
  const count = filterCount(f, scope);
  const g = sortGroup(scope);
  const o = offers(scope);
  const reset = parts.length ? `<button type="button" class="link small fb-reset" data-action="fb-reset">Reset</button>` : "";
  let top: string;
  if (parts.length) {
    const first = parts.slice(0, 2);
    const more = parts.length - first.length;
    top = `<div class="fb-pills">${first
      .map(
        (p) =>
          `<span class="fb-pill${p.key === "sort" ? " sort" : ""}"><span class="fb-pill-text">${esc(p.text)}</span><button type="button" class="fb-x" data-action="fb-clear" data-key="${
            p.key
          }" aria-label="Clear ${esc(p.text)}">×</button></span>`,
      )
      .join("")}${more ? `<button type="button" class="fb-more" data-action="fb-toggle">+${more}</button>` : ""}</div>`;
  } else {
    const bits = [o.where ? "Everywhere" : "", nightsText(f).replace("Up to", "up to"), "any price"].filter(Boolean);
    top = `<span class="fb-summary">${esc(bits.join(" · "))}</span>`;
  }
  let html = `<div class="fb${open ? " open" : ""}"><div class="fb-top">
    <button type="button" class="fb-toggle${count ? " active" : ""}" data-action="fb-toggle" aria-expanded="${open}">Filters${
      count ? ` <span class="fb-count">${count}</span>` : ""
    }</button>${top}${reset}</div>`;
  if (open) {
    html += `<div class="fb-panel">`;
    if (g) {
      const cur = sortOf(f, g);
      const chips = SORTS[g]
        .map((s) => {
          const on = cur.key === s.key;
          const arrow = on && s.flips ? (cur.desc ? " ↓" : " ↑") : "";
          return chip("sort", `${g}:${s.key}`, s.label + arrow, on, on && s.flips ? "Tap again to flip" : "");
        })
        .join("");
      const opt = SORTS[g].find((s) => s.key === cur.key);
      const note = `${esc(sortText(g, cur))}${opt?.flips ? " · tap again to flip" : ""}${cur.key === "perMile" ? `<br>${esc(PER_MILE_NOTE)}.` : ""}`;
      html += row("Sort", chips, note);
    }
    if (o.where) html += row("Where", WHERES.map((w) => chip("where", w.id, w.label, f.where === w.id)).join(""));
    if (!(o.where && f.where === "us"))
      html += row("Regions", chip("region", "all", "All", !f.regions.length) + REGIONS.map((r) => chip("region", r.id, r.label, f.regions.includes(r.id))).join(""));
    const known = LENGTHS.some((l) => l.min === f.minNights && l.max === f.maxNights);
    const lengths =
      LENGTHS.map((l) => chip("length", l.id, l.label, l.min === f.minNights && l.max === f.maxNights)).join("") +
      (known ? "" : `<span class="fb-chip on static">${esc(nightsText(f))}</span>`);
    html += row("Length", lengths);
    const prices = MAX_PRICES.includes(f.maxPrice) ? MAX_PRICES : [...MAX_PRICES, f.maxPrice];
    html += row("Price", prices.map((p) => chip("maxPrice", v(p), p == null ? "Any" : `≤ ${formatPrice(p)}`, f.maxPrice === p)).join(""));
    if (o.countries)
      html += row(
        "Countries per trip",
        COUNTRY_PICKS.map((c) => chip("countries", c === "any" ? "any" : String(c), c === "any" ? "Any" : c === 3 ? "3+" : String(c), f.countries === c)).join(""),
      );
    if (o.hideUnpriced) html += row("Show", chip("hideUnpriced", "0", "All countries", !f.hideUnpriced) + chip("hideUnpriced", "1", "With fares", f.hideUnpriced));
    const shownText = opts.shown != null ? `${opts.shown} shown` : "Applies to every list. Dates are set on each tab.";
    html += `<div class="fb-foot"><span class="muted">${esc(shownText)}</span><button type="button" class="link small" data-action="fb-reset">Reset all</button><button type="button" class="link small strong" data-action="fb-toggle">Done</button></div></div>`;
  }
  return html + `</div>`;
}

export interface Fix {
  /** a clearPart key */
  key: string;
  label: string;
}

/**
 * An empty list because of the filters: say which, offer one-tap fixes (with real counts when the caller has
 * them) and Reset all.
 */
export function nothingFitsHtml(what = "No fares match these filters.", fixes: Fix[] = [], why = ""): string {
  const btns = fixes.map((x) => `<button type="button" class="link fb-fix" data-action="fb-clear" data-key="${esc(x.key)}">${esc(x.label)}</button>`).join("");
  return `<div class="empty fb-empty"><div class="empty-title">${esc(what)}</div>${why ? `<div class="empty-sub">${esc(why)}</div>` : ""}${btns}<button type="button" class="link" data-action="fb-reset">Clear filters</button></div>`;
}

/** A footnote under a list that isn't empty: what one filter hides, with a one-tap way to show it. */
export function hiddenNoteHtml(text: string, key: string, label: string): string {
  return `<div class="footnote muted fb-hidden">${esc(text)} · <button type="button" class="link small" data-action="fb-clear" data-key="${esc(key)}">${esc(label)}</button></div>`;
}

/** "Sorted by price per mile, lowest first" over a list whose order isn't the screen's default. */
export function sortLineHtml(f: Filters, scope: Scope): string {
  const g = sortGroup(scope);
  if (!g || !changedParts(f, scope).some((p) => p.key === "sort")) return "";
  const s = sortOf(f, g);
  const t = sortText(g, s);
  const how = s.key === "perMile" ? `<div class="muted">${esc(PER_MILE_NOTE)}</div>` : "";
  return `<div class="fb-sortline">Sorted by ${esc(t.charAt(0).toLowerCase() + t.slice(1))}${how}</div>`;
}
