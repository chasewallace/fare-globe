// Home: the row of entry chips under the source line on the Anywhere list. Each feature passes its label
// (or null when its flag is off); a chip's data-action is wired in main.ts.
import { esc } from "./dom";

export interface ExploreItems {
  /** Landfall chip text ("Landfall · daily game" / "Landfall ✓ 3,412"), null when off */
  landfall?: string | null;
  daysOff?: boolean;
  leaderboard?: boolean;
}

export function exploreHtml(items: ExploreItems): string {
  const chips: string[] = [];
  if (items.landfall) chips.push(`<button type="button" class="ex-chip" data-action="landfall">${esc(items.landfall)}</button>`);
  if (items.daysOff) chips.push(`<button type="button" class="ex-chip" data-action="days-off">Fewest days off</button>`);
  if (items.leaderboard) chips.push(`<button type="button" class="ex-chip" data-action="leaderboard">Countries per dollar</button>`);
  return chips.length ? `<div class="explore" role="group" aria-label="Explore">${chips.join("")}</div>` : "";
}
