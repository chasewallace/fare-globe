// Flex-date grid model: depart dates down, and across either the return date (country card) or the trip
// length in nights (spec-19 §19.3.6, the trip builder's "Flex dates" grid), one stored price per cell. Pure
// and generic (no DOM, no fetch), so the trip builder can reuse it with its own cells. Cells are only ever
// stored fares; a pair with nothing stored stays empty and is never filled by an estimate or an interpolation.

export interface GridCellData {
  depart: string; // YYYY-MM-DD
  return: string; // YYYY-MM-DD
  price: number; // USD
  /** day the fare was found (YYYY-MM-DD or ISO); shown as "seen N days ago" */
  seenAt: string;
  /** optional short label, e.g. the destination city */
  label?: string;
}

/** What the columns are: the return date, or the trip length in nights. */
export type GridAxis = "return" | "nights";

export interface GridModel {
  axis: GridAxis;
  /** departure months (YYYY-MM) that have at least one cell, ascending */
  months: string[];
  /** the month shown (null when there are no cells, or when `month: "all"` was asked for) */
  month: string | null;
  /** depart dates shown (rows), ascending */
  departs: string[];
  /** column keys, ascending: return dates (YYYY-MM-DD) or night counts as strings */
  cols: string[];
  /** depart|col -> cell */
  cells: Map<string, GridCellData>;
  /** cheapest cell shown */
  cheapest: GridCellData | null;
  /** cells shown */
  count: number;
}

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const key = (depart: string, col: string) => `${depart}|${col}`;

/** Nights between depart and return. */
export const nightsOf = (c: Pick<GridCellData, "depart" | "return">) => dayNum(c.return) - dayNum(c.depart);
export const colOf = (c: GridCellData, axis: GridAxis) => (axis === "nights" ? String(nightsOf(c)) : c.return);

/** Whole days between when a fare was seen and now (0 = today), or null if the date is unreadable. */
export function seenDaysAgo(seenAt: string, now: number = Date.now()): number | null {
  const t = Date.parse(seenAt.length === 10 ? `${seenAt}T00:00:00Z` : seenAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now - t) / DAY_MS));
}

/** Keeps only usable cells (valid dates, return on or after depart, positive price) and the cheapest per pair. */
export function cleanCells(cells: GridCellData[]): GridCellData[] {
  const best = new Map<string, GridCellData>();
  for (const c of cells) {
    if (!ISO_DAY.test(c.depart) || !ISO_DAY.test(c.return) || c.return < c.depart) continue;
    if (!Number.isFinite(c.price) || c.price <= 0) continue;
    const k = key(c.depart, c.return);
    const cur = best.get(k);
    if (!cur || c.price < cur.price || (c.price === cur.price && c.seenAt > cur.seenAt)) best.set(k, c);
  }
  return [...best.values()];
}

export interface GridModelOptions {
  /** YYYY-MM to show, or "all" for every cell at once (a trip builder's ±N window). Default: the month with the cheapest cell. */
  month?: string | null;
  axis?: GridAxis;
}

export function buildGridModel(input: GridCellData[], opts: GridModelOptions = {}): GridModel {
  const axis = opts.axis ?? "return";
  const all = cleanCells(input);
  const months = [...new Set(all.map((c) => c.depart.slice(0, 7)))].sort();
  let shown: string | null = null;
  let inView = all;
  if (opts.month !== "all") {
    shown = opts.month && months.includes(opts.month) ? opts.month : null;
    if (!shown && all.length) {
      const cheapest = all.reduce((a, c) => (c.price < a.price || (c.price === a.price && c.depart < a.depart) ? c : a));
      shown = cheapest.depart.slice(0, 7);
    }
    inView = all.filter((c) => c.depart.slice(0, 7) === shown);
  }
  // depart + nights fixes the return, so the key stays unique on either axis
  const cells = new Map(inView.map((c) => [key(c.depart, colOf(c, axis)), c]));
  const departs = [...new Set(inView.map((c) => c.depart))].sort();
  const cols = [...new Set(inView.map((c) => colOf(c, axis)))].sort(axis === "nights" ? (a, b) => Number(a) - Number(b) : undefined);
  const cheapest = inView.reduce<GridCellData | null>((a, c) => (!a || c.price < a.price ? c : a), null);
  return { axis, months, month: shown, departs, cols, cells, cheapest, count: inView.length };
}

export const cellAt = (m: GridModel, depart: string, col: string) => m.cells.get(key(depart, col)) ?? null;

/** The neighbouring month with cells (-1 = earlier, +1 = later), or null at either end. */
export function stepMonth(m: GridModel, dir: -1 | 1): string | null {
  if (!m.month) return null;
  const i = m.months.indexOf(m.month);
  return m.months[i + dir] ?? null;
}

/**
 * Heat tier from the dollar gap to the cheapest cell shown (spec-19 §19.3.6): 0 = the cheapest, 1 = within
 * $40, 2 = within $100, 3 = within $200, 4 = more than $200 over.
 */
export function heatTier(price: number, cheapest: number): 0 | 1 | 2 | 3 | 4 {
  const d = Math.round(price) - Math.round(cheapest);
  if (d <= 0) return 0;
  if (d <= 40) return 1;
  if (d <= 100) return 2;
  if (d <= 200) return 3;
  return 4;
}
