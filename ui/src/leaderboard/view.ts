// Countries-per-dollar leaderboard markup (FLAGS.leaderboard, off by default; ?flags=leaderboard).
// Rows reuse the Anywhere list's classes; tapping a row opens that country's card.
import { esc } from "../dom";
import { formatDateRange, formatPrice, seenText } from "../format";
import { bestPerKey, type Entry } from "./rank";
import { SCORE } from "./score";
import "./leaderboard.css";

/** Rows shown before "Show all". */
export const TOP_N = 25;

export interface BoardModel {
  open: boolean;
  status: "idle" | "loading" | "ready" | "error";
  /** every version of every trip, best score first (filters first, then bestPerKey) */
  entries: Entry[];
  /** files that failed to load */
  failed: number;
  showAll: boolean;
}

export const emptyBoard = (): BoardModel => ({ open: false, status: "idle", entries: [], failed: 0, showAll: false });

/** "12.4" */
export const formatScore = (s: number) => (s >= 10 ? s.toFixed(1) : s.toFixed(2));

/** Entry point under the Anywhere view's header. */
export function boardEntryHtml(): string {
  return `<button type="button" class="lb-entry" data-action="leaderboard">Countries per dollar <span aria-hidden="true">›</span></button>`;
}

export function boardRowHtml(e: Entry, rank: number, metric = ""): string {
  const n = e.countries.length;
  const dates = e.depart ? formatDateRange(e.depart, e.return) : "";
  const origin = e.legs[0]?.originAirport ?? "";
  const sub = [`${n} ${n === 1 ? "country" : "countries"}`, e.label, [origin, dates].filter(Boolean).join(" · "), seenText(e.seenDaysAgo)]
    .filter(Boolean)
    .join(" · ");
  return `<li><button type="button" class="row lb-row" data-action="open" data-cc="${esc(e.cc)}">
    <span class="rank">${rank}</span>
    <span class="main"><span class="name">${esc(e.title)}</span><span class="sub"><span>${esc(sub)}</span>${metric ? `<span class="metric">${esc(metric)}</span>` : ""}</span></span>
    <span class="right"><span class="price">${esc(formatPrice(e.price))}</span><span class="lb-score">score ${esc(formatScore(e.score))}</span></span>
  </button></li>`;
}

/**
 * `keep` is the shared filters (ui/src/filters): trip length, price and countries per trip. `nothingFits`
 * is the line for a filtered-out board (it says why and offers Reset).
 */
/** The shared sort (ui/src/filters): its order, the number it shows on each row and the "Sorted by" line. */
export interface BoardSort {
  order?: (entries: Entry[]) => Entry[];
  metric?: (e: Entry) => string;
  sortLine?: string;
}

export function boardHtml(m: BoardModel, keep: (e: Entry) => boolean = () => true, nothingFits = "", sort: BoardSort = {}): string {
  let html = `<header class="card-head"><div class="titles"><h2>Countries per dollar</h2><div class="sub">Complete trips from DC, real fares only</div></div><button type="button" class="close" data-action="leaderboard-close" aria-label="Close">×</button></header>`;
  if (m.status === "loading" || m.status === "idle") {
    html += `<div class="footnote">Loading every country's fares…</div>`;
  } else if (m.status === "error") {
    html += `<div class="empty"><div class="empty-title">Couldn't load fares</div><button type="button" class="link" data-action="leaderboard-retry">Try again</button></div>`;
  } else if (!m.entries.length) {
    html += `<div class="empty"><div class="empty-title">No complete trip with real fares yet</div></div>`;
  } else {
    const kept = bestPerKey(m.entries.filter(keep));
    const entries = sort.order ? sort.order(kept) : kept;
    if (!entries.length) html += nothingFits;
    const shown = m.showAll ? entries : entries.slice(0, TOP_N);
    if (entries.length) html += `${sort.sortLine ?? ""}<ol class="rank-list lb-list">${shown.map((e, i) => boardRowHtml(e, i + 1, sort.metric?.(e))).join("")}</ol>`;
    if (!m.showAll && entries.length > TOP_N) {
      html += `<button type="button" class="link lb-more" data-action="leaderboard-all">Show all ${entries.length}</button>`;
    }
  }
  if (m.failed) html += `<div class="footnote muted">${m.failed} file${m.failed === 1 ? "" : "s"} didn't load; those trips are missing.</div>`;
  html += `<p class="blurb muted">Score = (${SCORE.perDollar} ÷ price) × (1 + ${SCORE.countryBonus} × (countries − 1)) × (km ÷ ${SCORE.refKm.toLocaleString(
    "en-US",
  )})^${SCORE.kmExponent}. Price dominates; km is DC to the farthest stop. Only trips priced entirely from real observed fares that leave from and return to DC are ranked, so a multi-country trip shows up only when every leg has a real fare.</p>`;
  return html;
}
