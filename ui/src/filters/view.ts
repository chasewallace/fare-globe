// The shared filter bar: one closed line (what's on, a count, Reset) that opens into rows of chips.
// Every chip carries data-action="fb-set" data-key data-val; main.ts applies it with setFilter().
import { esc } from "../dom";
import { formatPrice } from "../format";
import {
  activeParts,
  COUNTRY_PICKS,
  isDefault,
  MAX_NIGHTS,
  MAX_PRICES,
  MIN_NIGHTS,
  SORTS,
  type Filters,
  type Scope,
} from "./model";
import "./filters.css";

const chip = (key: string, val: string, label: string, on: boolean) =>
  `<button type="button" class="fb-chip${on ? " on" : ""}" data-action="fb-set" data-key="${key}" data-val="${esc(val)}" aria-pressed="${on}">${esc(label)}</button>`;

const row = (label: string, chips: string) => `<div class="fb-line"><span class="fb-label">${esc(label)}</span><div class="fb-chips">${chips}</div></div>`;

const v = (x: number | null) => (x == null ? "any" : String(x));

export function filterBarHtml(f: Filters, scope: Scope, open: boolean): string {
  const parts = activeParts(f, scope);
  const reset = isDefault(f) ? "" : `<button type="button" class="link small fb-reset" data-action="fb-reset">Reset</button>`;
  const summary = parts.length ? parts.join(" · ") : "Any length, any price";
  let html = `<div class="fb${open ? " open" : ""}"><div class="fb-top">
    <button type="button" class="fb-toggle${parts.length ? " active" : ""}" data-action="fb-toggle" aria-expanded="${open}">Filters${
      parts.length ? ` <span class="fb-count">${parts.length}</span>` : ""
    }</button>
    <span class="fb-summary">${esc(summary)}</span>${reset}</div>`;
  if (open) {
    html += `<div class="fb-panel">`;
    html += row("At least", MIN_NIGHTS.map((n) => chip("minNights", v(n), n == null ? "Any" : `${n} nights`, f.minNights === n)).join(""));
    html += row("At most", MAX_NIGHTS.map((n) => chip("maxNights", v(n), n == null ? "Any" : `${n} nights`, f.maxNights === n)).join(""));
    const prices = MAX_PRICES.includes(f.maxPrice) ? MAX_PRICES : [...MAX_PRICES, f.maxPrice];
    html += row("Price", prices.map((p) => chip("maxPrice", v(p), p == null ? "Any" : `≤ ${formatPrice(p)}`, f.maxPrice === p)).join(""));
    if (scope === "board")
      html += row("Countries", COUNTRY_PICKS.map((c) => chip("countries", c === "any" ? "any" : String(c), c === "any" ? "Any" : c === 3 ? "3+" : String(c), f.countries === c)).join(""));
    if (scope === "country") {
      html += row("Show", chip("hideUnpriced", "0", "All countries", !f.hideUnpriced) + chip("hideUnpriced", "1", "With fares", f.hideUnpriced));
      html += row("Sort", SORTS.map((s) => chip("sort", s.id, s.label, f.sort === s.id)).join(""));
    }
    html += `<div class="fb-foot"><span class="muted">Applies to every list. Dates are set on each tab.</span><button type="button" class="link small" data-action="fb-reset">Reset all</button><button type="button" class="link small strong" data-action="fb-toggle">Done</button></div></div>`;
  }
  return html + `</div>`;
}

/** An empty list because of the filters: say so and offer the reset. */
export function nothingFitsHtml(what = "Nothing fits your filters"): string {
  return `<div class="empty fb-empty"><div class="empty-title">${esc(what)}</div><button type="button" class="link" data-action="fb-reset">Reset filters</button></div>`;
}
