// Flex-date grid model: depart dates down, return dates across, one stored price per cell. Pure and generic
// (no DOM, no fetch), so the trip builder's flex-date grid (duet/trip-builder-spec) can reuse it with its own
// cells. Cells are only ever stored fares; a depart/return pair with nothing stored stays empty and is never
// filled by an estimate or an interpolation.

export interface GridCellData {
  depart: string; // YYYY-MM-DD
  return: string; // YYYY-MM-DD
  price: number; // USD
  /** day the fare was found (YYYY-MM-DD or ISO); shown as "seen N days ago" */
  seenAt: string;
  /** optional short label, e.g. the destination city */
  label?: string;
}

export interface GridModel {
  /** departure months (YYYY-MM) that have at least one cell, ascending */
  months: string[];
  /** the month shown */
  month: string | null;
  /** depart dates in the shown month that have a cell (rows), ascending */
  departs: string[];
  /** return dates used by those rows (columns), ascending */
  returns: string[];
  /** depart|return -> cell */
  cells: Map<string, GridCellData>;
  /** cheapest cell in the shown month */
  cheapest: GridCellData | null;
  /** cells in the shown month */
  count: number;
}

const DAY_MS = 86_400_000;
const key = (depart: string, ret: string) => `${depart}|${ret}`;
export const cellKey = key;

/** Whole days between when a fare was seen and now (0 = today), or null if the date is unreadable. */
export function seenDaysAgo(seenAt: string, now: number = Date.now()): number | null {
  const t = Date.parse(seenAt.length === 10 ? `${seenAt}T00:00:00Z` : seenAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now - t) / DAY_MS));
}

/** Keeps only usable cells (valid dates, return on or after depart, positive price) and the cheapest per pair. */
export function cleanCells(cells: GridCellData[]): GridCellData[] {
  const best = new Map<string, GridCellData>();
  const ok = /^\d{4}-\d{2}-\d{2}$/;
  for (const c of cells) {
    if (!ok.test(c.depart) || !ok.test(c.return) || c.return < c.depart) continue;
    if (!Number.isFinite(c.price) || c.price <= 0) continue;
    const k = key(c.depart, c.return);
    const cur = best.get(k);
    if (!cur || c.price < cur.price || (c.price === cur.price && c.seenAt > cur.seenAt)) best.set(k, c);
  }
  return [...best.values()];
}

/**
 * Grid for one departure month. `month` = YYYY-MM to show; when absent or empty, the month holding the
 * cheapest cell (so the grid opens on the best dates).
 */
export function buildGridModel(input: GridCellData[], month?: string | null): GridModel {
  const all = cleanCells(input);
  const months = [...new Set(all.map((c) => c.depart.slice(0, 7)))].sort();
  let shown = month && months.includes(month) ? month : null;
  if (!shown && all.length) {
    const cheapest = all.reduce((a, c) => (c.price < a.price || (c.price === a.price && c.depart < a.depart) ? c : a));
    shown = cheapest.depart.slice(0, 7);
  }
  const inMonth = all.filter((c) => c.depart.slice(0, 7) === shown);
  const cells = new Map(inMonth.map((c) => [key(c.depart, c.return), c]));
  const departs = [...new Set(inMonth.map((c) => c.depart))].sort();
  const returns = [...new Set(inMonth.map((c) => c.return))].sort();
  const cheapest = inMonth.reduce<GridCellData | null>((a, c) => (!a || c.price < a.price ? c : a), null);
  return { months, month: shown, departs, returns, cells, cheapest, count: inMonth.length };
}

export const cellAt = (m: GridModel, depart: string, ret: string) => m.cells.get(key(depart, ret)) ?? null;

/** The neighbouring month with cells (-1 = earlier, +1 = later), or null at either end. */
export function stepMonth(m: GridModel, dir: -1 | 1): string | null {
  if (!m.month) return null;
  const i = m.months.indexOf(m.month);
  return m.months[i + dir] ?? null;
}
