// Country card's date grid (behind FLAGS.dateGrid): loads public/api/grid/CC.json (src/date-grid.ts), keeps the
// shown month per country, and turns a tapped cell into exact dates for the existing date filter.
// The grid itself (model.ts, view.ts) knows nothing about countries or files and can be reused elsewhere.
import type { DateRow, DatesFile } from "../dates";
import { etDay } from "../et-day";
import { googleFlightsLink, googleFlightsMultiCity } from "../format";
import { buildGridModel, type GridCellData } from "./model";
import { gridHtml, gridStatusHtml } from "./view";

export { buildGridModel, cellAt, cleanCells, heatTier, nightsOf, seenDaysAgo, type GridAxis, type GridCellData, type GridModel, type GridModelOptions } from "./model";
export { gridHtml, gridStatusHtml, type GridViewOptions } from "./view";

/** Shape of public/api/grid/CC.json (mirrors src/date-grid.ts GridFile). */
export interface GridFile {
  generatedAt: string;
  country: string;
  /** [depart, return, price, seenDay, dest, origin, pieces?]; pieces only on "2 tickets" cells */
  cells: GridTuple[];
  names?: Record<string, string>;
}

/** One ticket of a "2 tickets" cell: [origin, dest, depart, price]. */
export type GridPiece = [string, string, string, number];
export type GridTuple = [string, string, number, string, string, string] | [string, string, number, string, string, string, [GridPiece, GridPiece]];

export const GRID_CAPTION = "Cheapest dates · whole trips from DC";

type Entry = { state: "loading" } | { state: "ready"; cells: GridCellData[]; file: GridFile } | { state: "none" } | { state: "error" };
const cache = new Map<string, Entry>();
const monthShown = new Map<string, string>();
let datesMemo: DatesFile | null = null; // gridDatesFile(), rebuilt when a grid finishes loading

/** A grid file's tuples as grid cells, labelled with the destination city name. */
export function cellsFromFile(file: GridFile): GridCellData[] {
  return file.cells.map(([depart, ret, price, seenAt, dest, , pieces]) => {
    const city = file.names?.[dest] ?? dest;
    return { depart, return: ret, price, seenAt, label: pieces ? `${city} · 2 tickets` : city };
  });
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
  if (e.state === "none") return gridStatusHtml(GRID_CAPTION, "No complete trips from DC stored for this country yet.");
  // A trip that leaves today or earlier has gone: the snapshot can be days old.
  const today = etDay(new Date(now));
  const cells = e.cells.filter((c) => c.depart > today);
  if (!cells.length) return gridStatusHtml(GRID_CAPTION, "No upcoming complete trips from DC stored for this country.");
  const model = buildGridModel(cells, { month: monthShown.get(cc) });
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
export function gridDatesFile(now = Date.now()): DatesFile {
  const today = etDay(new Date(now));
  if (datesMemo && datesMemo.generatedAt === today) return datesMemo;
  const out: DatesFile = { generatedAt: today, month: "grid", countries: {}, names: {} };
  for (const [cc, e] of cache) {
    if (e.state !== "ready") continue;
    out.countries[cc] = e.file.cells.filter((t) => t[0] > today).map(([depart, ret, price, seenDay, dest, origin, pieces]): DateRow => {
      for (const c of [dest, ...(pieces ?? []).flatMap((p) => [p[0], p[1]])]) out.names![c] ??= e.file.names?.[c] ?? c;
      const row: DateRow = {
        origin,
        dest,
        depart,
        return: ret,
        type: "rt",
        price,
        seenAt: `${seenDay}T00:00:00.000Z`,
        deepLink: pieces
          ? googleFlightsMultiCity(pieces.map(([o, d, day]) => ({ originAirport: o, destAirport: d, depart: day })))
          : googleFlightsLink({ originAirport: origin, destAirport: dest, depart, return: ret }),
        kind: pieces ? "two-one-ways" : "round-trip",
      };
      if (pieces) row.pieces = pieces.map(([o, d, day, p]) => ({ origin: o, dest: d, depart: day, return: null, price: p }));
      return row;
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
