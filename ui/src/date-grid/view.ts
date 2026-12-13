// HTML for the flex-date grid (model.ts). Reusable: the caller passes a grid id, which comes back on every
// tap (data-grid), so more than one grid can live on a page (country card now, trip builder later).
//   data-action="grid-cell"  data-grid, data-d (depart), data-r (return)
//   data-action="grid-month" data-grid, data-month (YYYY-MM)
// Cell colors use the app's fare bands (scale.ts), the same as the globe. Empty cells stay empty.
import { esc } from "../dom";
import { formatDay, formatPrice, monthLong, seenText } from "../format";
import { colorFor, withAlpha } from "../scale";
import { cellAt, seenDaysAgo, stepMonth, type GridModel } from "./model";
import "./date-grid.css";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekday = (d: string) => WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()];
const monthTitle = (ym: string) => `${monthLong(Number(ym.slice(5, 7)) - 1)} ${ym.slice(0, 4)}`;

export interface GridViewOptions {
  /** echoed back as data-grid on every action */
  id: string;
  caption?: string;
  /** line under the grid; default explains what a cell is and that taps set the date filter */
  footnote?: string;
  now?: number;
  /** depart|return of a cell to mark as selected (e.g. the active date filter) */
  selected?: { depart: string; return: string | null } | null;
}

/** "5d" for the cell, with the full "seen 5 days ago" in its label. */
function ageShort(n: number | null): string {
  if (n == null) return "";
  return n === 0 ? "today" : `${n}d`;
}

export function gridHtml(m: GridModel, o: GridViewOptions): string {
  const now = o.now ?? Date.now();
  const caption = o.caption ?? "Cheapest dates · round trips from DC";
  const id = esc(o.id);
  if (!m.month) return "";
  const prev = stepMonth(m, -1);
  const next = stepMonth(m, 1);
  const nav = (ym: string | null, label: string, sym: string) =>
    ym
      ? `<button type="button" class="dg-step" data-action="grid-month" data-grid="${id}" data-month="${esc(ym)}" aria-label="${esc(label)} ${esc(monthTitle(ym))}">${sym}</button>`
      : `<span class="dg-step off" aria-hidden="true">${sym}</span>`;

  let html = `<section class="block date-grid" data-grid-id="${id}"><div class="caption">${esc(caption)}</div>`;
  html += `<div class="dg-month">${nav(prev, "Earlier:", "‹")}<span class="dg-month-name">Leaving in ${esc(monthTitle(m.month))}</span>${nav(next, "Later:", "›")}</div>`;
  html += `<div class="dg-scroll"><table class="dg"><thead><tr><th class="dg-corner" scope="col"><span>Leave ↓</span><span>Back →</span></th>`;
  for (const r of m.returns) html += `<th scope="col"><span class="dg-wd">${weekday(r)}</span>${esc(formatDay(r))}</th>`;
  html += `</tr></thead><tbody>`;
  for (const d of m.departs) {
    html += `<tr><th scope="row"><span class="dg-wd">${weekday(d)}</span>${esc(formatDay(d))}</th>`;
    for (const r of m.returns) {
      const c = cellAt(m, d, r);
      if (!c) {
        html += `<td class="dg-empty"></td>`;
        continue;
      }
      const age = seenDaysAgo(c.seenAt, now);
      const isCheapest = m.cheapest === c;
      const isSelected = !!o.selected && o.selected.depart === d && o.selected.return === r;
      const label = `${formatDay(d)} to ${formatDay(r)}, ${formatPrice(c.price)}${c.label ? `, ${c.label}` : ""}, ${seenText(age)}`;
      html += `<td><button type="button" class="dg-cell${isCheapest ? " best" : ""}${isSelected ? " on" : ""}" style="--dg-fill:${withAlpha(
        colorFor(c.price),
        0.28,
      )};--dg-edge:${colorFor(c.price)}" data-action="grid-cell" data-grid="${id}" data-d="${esc(d)}" data-r="${esc(r)}" aria-label="${esc(
        label,
      )}"><span class="dg-price">${esc(formatPrice(c.price))}</span><span class="dg-age">${esc(ageShort(age))}</span></button></td>`;
    }
    html += `</tr>`;
  }
  html += `</tbody></table></div>`;
  const best = m.cheapest;
  if (best) {
    const age = seenText(seenDaysAgo(best.seenAt, now));
    html += `<div class="dg-best">Cheapest this month: <strong>${esc(formatPrice(best.price))}</strong>, ${esc(formatDay(best.depart))} – ${esc(
      formatDay(best.return),
    )}${best.label ? ` to ${esc(best.label)}` : ""}<span class="dg-seen">, ${esc(age)}</span></div>`;
  }
  html += `<div class="footnote muted">${esc(
    o.footnote ?? "Stored round trips only, from the nightly cache (prices are a few days old). Blank = nothing stored for those dates. Tap a price to filter by its dates.",
  )}</div></section>`;
  return html;
}

/** Small status line in place of the grid (loading, nothing stored, error). */
export function gridStatusHtml(caption: string, text: string): string {
  return `<section class="block date-grid"><div class="caption">${esc(caption)}</div><div class="footnote muted">${esc(text)}</div></section>`;
}
