// Google's calendar prices for all of DC (Audit 4, 3.4; Appendix B). Planner only: never stored as fares (C36).
// `/m/0rh6k` is Google's id for Washington (DCA, IAD and BWI). Its answer never says which airport a price is from.
type Day = { outbound_date: string; return_date?: string; price: number };
/** Cheapest per day over several searches. An airport is named only when its search was for that one airport, and never on a tie. */
export function mergeCalendars(parts: { from: string; prices: Day[] }[]) {
  const best = new Map<string, { price: number; back: string | null; from: string | null }>();
  for (const p of parts) for (const d of p.prices) {
    const from = /^[A-Z]{3}$/.test(p.from) ? p.from : null, at = best.get(d.outbound_date);
    if (!at || d.price < at.price) best.set(d.outbound_date, { price: d.price, back: d.return_date ?? null, from });
    else if (d.price === at.price && at.from !== from) at.from = null;
  }
  return best;
}
/** One day's proof, from answers already paid for. null = that day proves nothing. */
export const metroHasBwi = (calendar: number, cheapestBwi: number, cheapestDcaIad: number): "yes" | "no" | null =>
  cheapestBwi >= cheapestDcaIad ? null : calendar === cheapestBwi ? "yes" : calendar === cheapestDcaIad ? "no" : null;
export const calendarOrigins = (picked: string[], metro: "yes" | "no" | null): string[] =>
  picked.length < 3 ? [...picked].sort() : metro === "no" ? ["/m/0rh6k", "BWI"] : ["/m/0rh6k"];
