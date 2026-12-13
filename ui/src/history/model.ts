// Price history on the trip card (FLAGS.priceHistory): pure logic, no DOM. The data is
// public/api/history/CC.json (src/price-history.ts), one file per destination country.
import { HISTORY_RULE, HOME_KEY, hasEnoughHistory, pricePercentile, routeObs, type HistoryFile, type Obs } from "../../../src/price-history";
import type { Fare } from "../types";

/** Washington airports and city codes; the export merges them into one "DC" origin. */
const HOME_CODES = new Set(["WAS", "IAD", "DCA", "BWI"]);
const DAY_MS = 86_400_000;

/** The history key of a fare: "DC-LIS-rt" for a DC round trip to Lisbon. */
export function fareRouteKey(f: Pick<Fare, "originAirport" | "destCity" | "oneWay">): string {
  const origin = HOME_CODES.has(f.originAirport) ? HOME_KEY : f.originAirport;
  return `${origin}-${f.destCity}-${f.oneWay ? "ow" : "rt"}`;
}

export type Tone = "low" | "usual" | "high";

export interface HistoryModel {
  key: string;
  price: number;
  obs: Obs[];
  /** days between the first and last observation */
  spanDays: number;
  /** 0-100, share of observed days that were dearer than this price; undefined = not shown */
  percentile?: number;
  tone?: Tone;
  /** why no percentile is shown */
  reason?: "too-little" | "dated";
}

/**
 * The card's history block for a fare, or null when the file has no row for its route.
 * `dated`: a date filter is on. The history is the cheapest price on any date, so a fare picked for set
 * dates is not compared with it (the sparkline still shows).
 */
export function historyModel(
  file: HistoryFile | null,
  fare: Pick<Fare, "originAirport" | "destCity" | "oneWay" | "price" | "trip"> & { estimate?: boolean },
  dated = false,
): HistoryModel | null {
  // Real observed fares only (Chase, Dec 13): no history or rating next to an estimated price.
  if (!file || fare.estimate) return null;
  // Complete trips (PR #24): only a single round-trip ticket has a route history to compare with. A
  // "2 tickets" total is two separate fares, so it gets no rating, and a lone one-way is never shown.
  if (fare.oneWay || (fare.trip && fare.trip.kind !== "round-trip")) return null;
  const key = fareRouteKey(fare);
  const obs = routeObs(file, key);
  if (!obs.length) return null;
  const spanDays = Math.round((Date.parse(`${obs[obs.length - 1].day}T00:00:00Z`) - Date.parse(`${obs[0].day}T00:00:00Z`)) / DAY_MS);
  const m: HistoryModel = { key, price: fare.price, obs, spanDays };
  if (!hasEnoughHistory(obs)) m.reason = "too-little";
  else if (dated) m.reason = "dated";
  else {
    m.percentile = pricePercentile(fare.price, obs);
    m.tone = toneFor(m.percentile!);
  }
  return m;
}

/** >= 80: low for this route; >= 40: about usual; else high. */
export function toneFor(p: number): Tone {
  return p >= 80 ? "low" : p >= 40 ? "usual" : "high";
}

export const TONE_LABEL: Record<Tone, string> = { low: "Low for this route", usual: "About usual", high: "High for this route" };

export const RULE_TEXT = `A rating needs ${HISTORY_RULE.minObs} days of prices over ${HISTORY_RULE.minSpanDays}+ days`;

export interface Spark {
  /** SVG path for the daily prices */
  d: string;
  last: [number, number];
  /** y of the shown price, clamped to the box */
  priceY: number;
}

/** Sparkline geometry in a w x h box: x by date, y by price (cheaper = lower). The shown price sets a dashed line. Gaps in the days are not bridged. */
export function sparkline(obs: Obs[], price: number, w: number, h: number, pad = 2): Spark | null {
  if (obs.length < 2) return null;
  const t = obs.map((o) => Date.parse(`${o.day}T00:00:00Z`));
  const t0 = t[0];
  const tSpan = t[t.length - 1] - t0 || 1;
  const ps = obs.map((o) => o.price);
  const lo = Math.min(...ps, price);
  const hi = Math.max(...ps, price);
  const pSpan = hi - lo || 1;
  const x = (i: number) => pad + ((t[i] - t0) / tSpan) * (w - 2 * pad);
  const y = (p: number) => pad + (1 - (p - lo) / pSpan) * (h - 2 * pad);
  const r = (n: number) => Math.round(n * 10) / 10;
  // Only observed days are drawn: a day with no observation breaks the line instead of being bridged.
  const d = obs.map((o, i) => `${i && t[i] - t[i - 1] <= DAY_MS ? "L" : "M"}${r(x(i))} ${r(y(o.price))}`).join("");
  return { d, last: [r(x(obs.length - 1)), r(y(ps[ps.length - 1]))], priceY: r(y(price)) };
}
