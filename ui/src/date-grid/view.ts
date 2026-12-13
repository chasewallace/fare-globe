// HTML for the flex-date grid (model.ts), in the look of spec-19 §19.3.6: 54×40 cells, heat by the dollar gap
// to the cheapest cell, the cheapest solid green, the selected cell ringed blue, "—" where nothing is stored.
// Reusable: the caller passes a grid id, which comes back on every tap (data-grid), so more than one grid can
// live on a page (country card now, trip builder later).
//   data-action="grid-cell"  data-grid, data-d (depart), data-r (return)
//   data-action="grid-month" data-grid, data-month (YYYY-MM)
import { esc } from "../dom";
import { formatDay, formatPrice, monthLong, seenText } from "../format";
import { cellAt, heatTier, seenDaysAgo, stepMonth, type GridModel } from "./model";
import "./date-grid.css";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekday = (d: string) => WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()];
const monthTitle = (ym: string) => `${monthLong(Number(ym.slice(5, 7)) - 1)} ${ym.slice(0, 4)}`;
const nightsText = (n: number) => (n === 1 ? "1 night" : `${n} nights`);

export interface GridViewOptions {
  /** echoed back as data-grid on every action */
  id: string;
  caption?: string;
  /** line under the grid; default explains what a cell is and that taps set the date filter */
  footnote?: string;
  now?: number;
  /** a cell to ring blue (the active date filter, or the trip builder's pick) */
  selected?: { depart: string; return: string | null } | null;
  /** legend label for the blue ring; default "Selected" (the trip builder says "Your pick") */
  selectedLabel?: string;
}

/** "5d" for the cell, with the full "seen 5 days ago" in its label. */
function ageShort(n: number | null): string {
  if (n == null) return "";
  return n === 0 ? "today" : `${n}d`;
}

function colHeader(m: GridModel, col: string): string {
  if (m.axis === "nights") return esc(nightsText(Number(col)));
  return `<span class="dg-wd">${weekday(col)}</span>${esc(formatDay(col))}`;
}

export function gridHtml(m: GridModel, o: GridViewOptions): string {
  if (!m.count) return "";
  const now = o.now ?? Date.now();
  const caption = o.caption ?? "Cheapest dates · whole trips from DC";
  const id = esc(o.id);
  const cheapest = m.cheapest!.price;

  let html = `<section class="block date-grid" data-grid-id="${id}"><div class="caption">${esc(caption)}</div>`;
  if (m.month) {
    const nav = (ym: string | null, label: string, sym: string) =>
      ym
        ? `<button type="button" class="dg-step" data-action="grid-month" data-grid="${id}" data-month="${esc(ym)}" aria-label="${esc(label)} ${esc(monthTitle(ym))}">${sym}</button>`
        : `<span class="dg-step off" aria-hidden="true">${sym}</span>`;
    html += `<div class="dg-month">${nav(stepMonth(m, -1), "Earlier:", "‹")}<span class="dg-month-name">Leaving in ${esc(monthTitle(m.month))}</span>${nav(
      stepMonth(m, 1),
      "Later:",
      "›",
    )}</div>`;
  }
  html += `<div class="dg-scroll"><table class="dg"><thead><tr><th class="dg-corner" scope="col"><span>Leave ↓</span><span>${
    m.axis === "nights" ? "Length →" : "Back →"
  }</span></th>`;
  for (const col of m.cols) html += `<th scope="col">${colHeader(m, col)}</th>`;
  html += `</tr></thead><tbody>`;
  let anySelected = false;
  for (const d of m.departs) {
    html += `<tr><th scope="row"><span class="dg-wd">${weekday(d)}</span>${esc(formatDay(d))}</th>`;
    for (const col of m.cols) {
      const c = cellAt(m, d, col);
      if (!c) {
        html += `<td><span class="dg-none" aria-label="nothing stored">—</span></td>`;
        continue;
      }
      const age = seenDaysAgo(c.seenAt, now);
      const tier = heatTier(c.price, cheapest);
      const isSelected = !!o.selected && o.selected.depart === c.depart && o.selected.return === c.return;
      anySelected ||= isSelected;
      const over = Math.round(c.price) - Math.round(cheapest);
      const label = `${formatDay(c.depart)} to ${formatDay(c.return)}, ${formatPrice(c.price)}${tier === 0 ? ", cheapest" : `, ${formatPrice(over)} more than the cheapest`}${
        c.label ? `, ${c.label}` : ""
      }, ${seenText(age)}`;
      html += `<td><button type="button" class="dg-cell h${tier}${isSelected ? " on" : ""}" data-action="grid-cell" data-grid="${id}" data-d="${esc(
        c.depart,
      )}" data-r="${esc(c.return)}" aria-label="${esc(label)}"><span class="dg-price">${esc(Math.round(c.price).toLocaleString("en-US"))}</span><span class="dg-age">${esc(
        ageShort(age),
      )}</span></button></td>`;
    }
    html += `</tr>`;
  }
  html += `</tbody></table></div>`;
  html += `<div class="dg-legend"><span class="dg-key h0"></span>Cheapest${
    anySelected ? `<span class="dg-key on"></span>${esc(o.selectedLabel ?? "Selected")}` : ""
  }<span class="dg-legend-r">US dollars · age under each price</span></div>`;
  const best = m.cheapest!;
  html += `<div class="dg-best">Cheapest${m.month ? " this month" : ""}: <strong>${esc(formatPrice(best.price))}</strong>, ${esc(formatDay(best.depart))} – ${esc(
    formatDay(best.return),
  )}${best.label ? ` to ${esc(best.label)}` : ""}<span class="dg-seen">, ${esc(seenText(seenDaysAgo(best.seenAt, now)))}</span></div>`;
  html += `<div class="footnote muted">${esc(
    o.footnote ?? "Whole trips from DC and back that were actually seen: a round-trip ticket, or 2 tickets (a one-way out and a one-way home). From the nightly cache, so a few days old. — means nothing stored for those dates. Tap a price to filter by its dates.",
  )}</div></section>`;
  return html;
}

/** Small status line in place of the grid (loading, nothing stored, error). */
export function gridStatusHtml(caption: string, text: string): string {
  return `<section class="block date-grid"><div class="caption">${esc(caption)}</div><div class="footnote muted">${esc(text)}</div></section>`;
}
