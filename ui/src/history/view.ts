// The price history block on the country card: sparkline + "how good is this price".
import "./history.css";
import { esc } from "../dom";
import { formatDay, formatPrice } from "../format";
import { RULE_TEXT, sparkline, TONE_LABEL, type HistoryModel } from "./model";

const W = 96;
const H = 28;

const daysText = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export function priceHistoryHtml(m: HistoryModel | null): string {
  if (!m) return "";
  const s = sparkline(m.obs, m.price, W, H);
  const svg = s
    ? `<svg class="ph-spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><line class="ph-now" x1="0" x2="${W}" y1="${s.priceY}" y2="${s.priceY}"/><path d="${s.d}"/><circle cx="${s.last[0]}" cy="${s.last[1]}" r="2"/></svg>`
    : "";
  const lo = Math.min(...m.obs.map((o) => o.price));
  const hi = Math.max(...m.obs.map((o) => o.price));
  const since = `${daysText(m.obs.length)} seen since ${formatDay(m.obs[0].day)}`;
  let main: string;
  let sub: string;
  if (m.percentile != null && m.tone) {
    main = `<span class="ph-verdict ${m.tone}">${esc(TONE_LABEL[m.tone])}</span>`;
    sub = `Cheaper than ${m.percentile}% of ${daysText(m.obs.length)} seen since ${formatDay(m.obs[0].day)} · range ${formatPrice(lo)}–${formatPrice(hi)}`;
  } else if (m.reason === "dated") {
    main = `<span class="ph-verdict">Price history</span>`;
    sub = `${since}, cheapest on any date. Clear the dates to rate this price.`;
  } else {
    main = `<span class="ph-verdict">Price history</span>`;
    sub = `${since}. ${RULE_TEXT}.`;
  }
  return `<div class="ph" data-route="${esc(m.key)}">${svg}<div class="ph-text">${main}<div class="ph-sub">${esc(sub)}</div></div></div>`;
}
