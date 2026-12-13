// Country card's date grid (behind FLAGS.dateGrid): loads public/api/grid/CC.json (src/date-grid.ts), keeps the
// shown month per country, and turns a tapped cell into exact dates for the existing date filter.
// The grid itself (model.ts, view.ts) knows nothing about countries or files and can be reused elsewhere.
import type { DateRow, DatesFile } from "../dates";
import { googleFlightsLink } from "../format";
import { buildGridModel, type GridCellData } from "./model";
import { gridHtml, gridStatusHtml } from "./view";

export { buildGridModel, cellAt, cleanCells, heatTier, nightsOf, seenDaysAgo, type GridAxis, type GridCellData, type GridModel, type GridModelOptions } from "./model";
export { gridHtml, gridStatusHtml, type GridViewOptions } from "./view";

/** Shape of public/api/grid/CC.json (mirrors src/date-grid.ts GridFile). */
export interface GridFile {
  generatedAt: string;
  country: string;
  /** [depart, return, price, seenDay, dest, origin] */
  cells: [string, string, number, string, string, string][];
  names?: Record<string, string>;
}

export const GRID_CAPTION = "Cheapest dates · round trips from DC";

type Entry = { state: "loading" } | { state: "ready"; cells: GridCellData[]; file: GridFile } | { state: "none" } | { state: "error" };
const cache = new Map<string, Entry>();
const monthShown = new Map<string, string>();
let datesMemo: DatesFile | null = null; // gridDatesFile(), rebuilt when a grid finishes loading

/** A grid file's tuples as grid cells, labelled with the destination city name. */
export function cellsFromFile(file: GridFile): GridCellData[] {
  return file.cells.map(([depart, ret, price, seenAt, dest]) => ({ depart, return: ret, price, seenAt, label: file.names?.[dest] ?? dest }));
}

export const gridUrl = (cc: string) => `/api/grid/${encodeURIComponent(cc.toUpperCase())}.json`;

/** Fetch a country's grid once (404 or a fixtures session = nothing stored). Resolves when the entry is final. */
export async function loadGrid(cc: string, opts: { fixtures?: boolean; fetchImpl?: typeof fetch } = {}): Promise<void> {
  const cur = cache.get(cc);
  if (cur && cur.state !== "error") return;
  if (opts.fixtures) {
    cache.set(cc, { state: "none" });
    return;
  }
  cache.set(cc, { state: "loading" });
  try {
    const res = await (opts.fetchImpl ?? fetch)(gridUrl(cc), { headers: { accept: "application/json" } });
    if (res.status === 404) return void cache.set(cc, { state: "none" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = (await res.json()) as GridFile;
    const cells = cellsFromFile(file);
    cache.set(cc, cells.length ? { state: "ready", cells, file } : { state: "none" });
    datesMemo = null;
  } catch {
    cache.set(cc, { state: "error" });
  }
}

/** The section for a country card, or "" before loadGrid was called. */
export function gridSectionHtml(cc: string, selected?: { depart: string; return: string | null } | null, now = Date.now()): string {
  const e = cache.get(cc);
  if (!e) return "";
  if (e.state === "loading") return gridStatusHtml(GRID_CAPTION, "Loading dates…");
  if (e.state === "error") return gridStatusHtml(GRID_CAPTION, "Couldn't load the date grid.");
  if (e.state === "none") return gridStatusHtml(GRID_CAPTION, "No complete round trips from DC stored for this country yet.");
  const model = buildGridModel(e.cells, { month: monthShown.get(cc) });
  return gridHtml(model, { id: cc, now, selected });
}

/**
 * A tap inside a grid. Returns the dates to hand to the date filter for a cell, "redraw" after a month step,
 * or null for anything else.
 */
export function onGridAction(el: HTMLElement): { d: string; r: string } | "redraw" | null {
  const id = el.dataset.grid;
  if (!id) return null;
  if (el.dataset.action === "grid-month" && el.dataset.month) {
    monthShown.set(id, el.dataset.month);
    return "redraw";
  }
  if (el.dataset.action === "grid-cell" && el.dataset.d && el.dataset.r) return { d: el.dataset.d, r: el.dataset.r };
  return null;
}

/**
 * The loaded grids as one extra date file, so a tapped cell's fare is found by the date filter even when it
 * isn't its week's cheapest (dates/YYYY-MM.json keeps one round trip per departure week). Add it to the month
 * files given to the matcher; matching is by date, so the file's month doesn't matter.
 */
export function gridDatesFile(): DatesFile {
  if (datesMemo) return datesMemo;
  const out: DatesFile = { generatedAt: "", month: "grid", countries: {}, names: {} };
  for (const [cc, e] of cache) {
    if (e.state !== "ready") continue;
    out.countries[cc] = e.file.cells.map(([depart, ret, price, seenDay, dest, origin]): DateRow => {
      out.names![dest] ??= e.file.names?.[dest] ?? dest;
      return {
        origin,
        dest,
        depart,
        return: ret,
        type: "rt",
        price,
        seenAt: `${seenDay}T00:00:00.000Z`,
        deepLink: googleFlightsLink({ originAirport: origin, destAirport: dest, depart, return: ret }),
      };
    });
  }
  return (datesMemo = out);
}

/** test hook */
export function resetGridCache() {
  cache.clear();
  monthShown.clear();
  datesMemo = null;
}
