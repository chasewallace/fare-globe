// Budget dial (FLAGS.budget): a price slider over a histogram of the shown fares, on the Anywhere and Dates
// lists. Countries over the budget fade on the globe, lose their price pill and drop off the end of the
// list (the list is cheapest first, so hiding is always a tail and ranks stay 1, 2, 3...). Pure helpers
// here; main.ts applies them. Nothing is estimated: the dial only filters fares that are already shown.
import { esc } from "../dom";
import { formatPrice } from "../format";
import "./budget.css";

export const BUDGET_KEY = "antipode.budget.v1";
export const STEP = 25;
const BINS = 24;

export interface Dial {
  min: number;
  max: number;
}

/** Slider ends: the cheapest fare rounded down and the dearest rounded up to the step. Null with < 3 fares. */
export function dialFor(prices: number[]): Dial | null {
  const p = prices.filter((x) => Number.isFinite(x) && x > 0);
  if (p.length < 3) return null;
  const min = Math.floor(Math.min(...p) / STEP) * STEP;
  const max = Math.ceil(Math.max(...p) / STEP) * STEP;
  return max > min ? { min, max } : null;
}

/** The budget in effect: null (no limit) when unset or at/above the dial's top. */
export function effective(budget: number | null, dial: Dial | null): number | null {
  if (budget == null || !dial || budget >= dial.max) return null;
  return Math.max(budget, dial.min);
}

export const within = (price: number | null | undefined, budget: number | null) => budget == null || (price != null && price <= budget);

export interface Bin {
  lo: number;
  hi: number;
  count: number;
}

export function binsFor(prices: number[], dial: Dial, n = BINS): Bin[] {
  const w = (dial.max - dial.min) / n;
  const bins: Bin[] = Array.from({ length: n }, (_, i) => ({ lo: dial.min + i * w, hi: dial.min + (i + 1) * w, count: 0 }));
  for (const p of prices) {
    if (!Number.isFinite(p) || p <= 0) continue;
    const i = Math.min(n - 1, Math.max(0, Math.floor((p - dial.min) / w)));
    bins[i].count++;
  }
  return bins;
}

export function labelFor(budget: number | null, inCount: number, total: number): string {
  if (budget == null) return `Any price · ${total} ${total === 1 ? "country" : "countries"}`;
  return `Up to ${formatPrice(budget)} · ${inCount} of ${total}`;
}

/**
 * The dial's markup. `color` paints each bar like the globe paints that price. Bars carry their low edge
 * (data-lo) so a drag can relight them without re-rendering.
 */
export function dialHtml(prices: number[], budget: number | null, color: (price: number) => string): string {
  const dial = dialFor(prices);
  if (!dial) return "";
  const b = effective(budget, dial);
  const bins = binsFor(prices, dial);
  const top = Math.max(...bins.map((x) => x.count), 1);
  const bw = 240 / bins.length;
  const bars = bins
    .map((x, i) => {
      if (!x.count) return "";
      const h = Math.max(3, Math.round(Math.sqrt(x.count / top) * 30));
      const on = b == null || x.lo <= b;
      return `<rect class="bd-bar${on ? " on" : ""}" data-lo="${x.lo}" x="${(i * bw + 0.6).toFixed(1)}" y="${32 - h}" width="${(bw - 1.2).toFixed(1)}" height="${h}" rx="1.5" fill="${esc(color((x.lo + x.hi) / 2))}"/>`;
    })
    .join("");
  const n = prices.filter((p) => within(p, b)).length;
  const value = b ?? dial.max;
  return `<div class="budget" data-min="${dial.min}" data-max="${dial.max}">
    <div class="bd-top"><span class="bd-label" aria-live="polite">${esc(labelFor(b, n, prices.length))}</span>${
      b != null ? `<button type="button" class="link small bd-clear" data-action="budget-clear">Any price</button>` : ""
    }</div>
    <svg class="bd-hist" viewBox="0 0 240 32" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>
    <input class="bd-range" type="range" min="${dial.min}" max="${dial.max}" step="${STEP}" value="${value}" aria-label="Budget, whole trip from DC" aria-valuetext="${esc(
      b == null ? "Any price" : `Up to ${formatPrice(b)}`,
    )}">
  </div>`;
}

/** Relight a rendered dial for a new value while the thumb moves (no re-render, so the drag isn't lost). */
export function updateDial(root: HTMLElement, prices: number[], value: number): number | null {
  const dial: Dial = { min: Number(root.dataset.min), max: Number(root.dataset.max) };
  const b = effective(value, dial);
  root.querySelectorAll<SVGRectElement>(".bd-bar").forEach((r) => r.classList.toggle("on", b == null || Number(r.dataset.lo) <= b));
  const label = root.querySelector(".bd-label");
  if (label) label.textContent = labelFor(b, prices.filter((p) => within(p, b)).length, prices.length);
  root.querySelector(".bd-range")?.setAttribute("aria-valuetext", b == null ? "Any price" : `Up to ${formatPrice(b)}`);
  return b;
}

export function loadBudget(s: Pick<Storage, "getItem"> | null): number | null {
  try {
    const v = JSON.parse(s?.getItem(BUDGET_KEY) ?? "null");
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function saveBudget(s: Pick<Storage, "setItem"> | null, budget: number | null) {
  try {
    s?.setItem(BUDGET_KEY, JSON.stringify(budget));
  } catch {
    /* private mode */
  }
}
