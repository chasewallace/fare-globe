// Fare color scale (spec §1). Thresholds are tokens, not constants: change them here.

export interface Band {
  index: number;
  max: number; // inclusive upper bound in USD; Infinity for the last band
  color: string;
  label: string; // band label shown next to the dot, e.g. "Under $500"
}

// Price-band colours are retired (Audit 2, 3.9): price lives on the label, and colours live in tokens.css (A2 4.1).
// The bands keep their thresholds and labels; every colour is a token, and the old deal purple is gone (build-spec §2).
export const BANDS: Band[] = [
  { index: 0, max: 300, color: "var(--pin-tab-low)", label: "Under $300" },
  { index: 1, max: 500, color: "var(--pin-tab)", label: "Under $500" },
  { index: 2, max: 800, color: "var(--pin-tab)", label: "Under $800" },
  { index: 3, max: 1100, color: "var(--pin-tab)", label: "Under $1,100" },
  { index: 4, max: Infinity, color: "var(--pin-tab)", label: "Over $1,100" },
];

export const NO_FARE_COLOR = "var(--globe-land-high)";
export const SELECTED_COLOR = "var(--pin-on-bg)";
export const DEAL_COLOR = "var(--pin-tab-rare)";

/** Band for a price; null/undefined/NaN/negative means "no fare". */
export function bandFor(price: number | null | undefined): Band | null {
  if (price == null || !Number.isFinite(price) || price < 0) return null;
  const rounded = Math.round(price);
  return BANDS.find((b) => rounded <= b.max) ?? BANDS[BANDS.length - 1];
}

export function colorFor(price: number | null | undefined): string {
  return bandFor(price)?.color ?? NO_FARE_COLOR;
}

/** "#RRGGBB" + alpha -> "rgba(r,g,b,a)" */
export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * DEAL shows only when the backend sends pctBelowUsual. The backend applies the rule
 * (>= 25% below median, >= 5 observations over >= 14 days) and omits the field otherwise.
 */
export const isDeal = (pctBelowUsual: number | undefined | null) =>
  typeof pctBelowUsual === "number" && Number.isFinite(pctBelowUsual) && pctBelowUsual > 0;

/** "Cheap, not visited" = the cheapest 25% of the current per-country fares. Returns the price cutoff. */
export function cheapCutoff(prices: number[]): number | null {
  const xs = prices.filter((p) => Number.isFinite(p)).sort((a, b) => a - b);
  if (!xs.length) return null;
  const n = Math.max(1, Math.ceil(xs.length * 0.25));
  return xs[n - 1];
}

/**
 * Globe only: a country whose fare was last seen more than this many days ago keeps its full color and
 * gets a thin dashed outline, because the map shows no age text. Old fares are never dimmed, greyed or
 * hidden anywhere ("thin data is where the cheap flights are"). Set to Infinity to drop the outline.
 */
export const GLOBE_OLD_FARE_DAYS = 7;
