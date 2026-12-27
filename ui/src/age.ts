// One age label for every price on every screen (Audit 1, 2.6; Audit 2, 4.7; Audit 4 C16 to C20, C122).
//   0 to 2 days:   `Cached · today`, `Cached · yesterday`, `Cached · 2 days ago`   (days, never hours: C19)
//   3 to 6 days:   the same words with a dashed outline in --stale (C18). No amber.
//   7+ or undated: no price at all (C16). Callers check showable() first.
//   A live answer under an hour old: `Live · 2:14 PM` (C20). After an hour it reads `Cached · today`.
// The clock is src/freshness.ts, shared with the build. Nothing here changes a price.
import { ageDays, ageMs, ageTier, isShowable } from "../../src/freshness";
import { esc } from "./dom";

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** What a price carries about its age: `seenAt` (Release 2), or the older `seenDaysAgo` (a getter in static-api.ts). */
export interface Aged {
  seenAt?: string | null;
  seenDaysAgo?: number | null;
}

/** When the price was seen, as an ISO time. A number of days with no date counts from now; nothing at all is unknown. */
export function seenAtOf(f: Aged | null | undefined, now: number = Date.now()): string | null {
  if (!f) return null;
  if (f.seenAt && !Number.isNaN(Date.parse(f.seenAt))) return f.seenAt;
  const d = f.seenDaysAgo;
  return typeof d === "number" && Number.isFinite(d) && d >= 0 ? new Date(now - Math.floor(d) * DAY).toISOString() : null;
}
/** A price you may show: seen within 7 days (C16). */
export const showable = (f: Aged | null | undefined, now: number = Date.now()) => !!f && isShowable(seenAtOf(f, now), now);
/** 0 fresh, 1 dashes (3 to 6 days), 2 hidden. */
export const tierOf = (f: Aged | null | undefined, now: number = Date.now()) => ageTier(seenAtOf(f, now), now);

/** "2:14 PM", on the phone's clock (12-hour, C123). */
export function clockText(iso: string, timeZone?: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });
}

export interface AgeLabel {
  text: string;
  /** 3 to 6 days old: draw the dashed outline */
  dashed: boolean;
  live: boolean;
  /** the time it stands for, for <time datetime> */
  at: string;
}
/** The label for a price, or null when it must not be shown at all. `live` is a live answer's checkedAt. */
export function ageLabel(f: Aged | null | undefined, now: number = Date.now(), live?: string | null, timeZone?: string): AgeLabel | null {
  if (live) {
    const ms = ageMs(live, now);
    if (ms < HOUR) return { text: `Live · ${clockText(live, timeZone)}`, dashed: false, live: true, at: live };
    if (isShowable(live, now)) return cachedLabel(live, now);
  }
  const seen = seenAtOf(f, now);
  return seen && isShowable(seen, now) ? cachedLabel(seen, now) : null;
}
function cachedLabel(at: string, now: number): AgeLabel {
  const n = ageDays(at, now);
  const words = n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
  return { text: `Cached · ${words}`, dashed: ageTier(at, now) === 1, live: false, at };
}
/** "seen 2 days ago" inside other sentences (`Offline · seen 2 days ago`, `Couldn't check. Price is from 2 days ago`). */
export function daysAgoText(f: Aged | null | undefined, now: number = Date.now()): string {
  const seen = seenAtOf(f, now);
  if (!seen) return "";
  const n = ageDays(seen, now);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}

/** The age as markup: a <time> with the words, dashed when 3 to 6 days old. "" when nothing may be shown. */
export function ageHtml(f: Aged | null | undefined, now: number = Date.now(), live?: string | null): string {
  const a = ageLabel(f, now, live);
  if (!a) return "";
  const cls = `age-tag${a.dashed ? " dashed" : ""}${a.live ? " live" : ""}`;
  const aria = a.dashed ? ` aria-label="${esc(a.text)}, seen 3 to 6 days ago"` : "";
  return `<time class="${cls}" datetime="${esc(a.at)}"${aria}>${esc(a.text)}</time>`;
}

/** "Prices updated 3 hours ago": the first line of the list (C28). The build's time may be in hours; a price's age never is. */
export function updatedText(asOf: string | null | undefined, now: number = Date.now()): string {
  const t = Date.parse(asOf ?? "");
  if (Number.isNaN(t)) return "";
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  if (mins < 60) return mins < 2 ? "Prices updated just now" : `Prices updated ${mins} minutes ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `Prices updated ${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.floor(h / 24);
  return `Prices updated ${d} ${d === 1 ? "day" : "days"} ago`;
}

/** "Dec 26", in Washington's calendar (C55: `Couldn't refresh · prices from Dec 26`). */
export function dayText(iso: string | null | undefined): string {
  const t = new Date(iso ?? "");
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
}

/**
 * C143: rewrite every age on screen in place (each minute, and when the app comes back to the front), without
 * rebuilding the sheet. A price that has just crossed 7 days loses its age here; the next render drops the price.
 */
export function refreshAges(root: ParentNode, now: number = Date.now()): void {
  for (const el of root.querySelectorAll<HTMLTimeElement>("time.age-tag[datetime]")) {
    const at = el.getAttribute("datetime")!;
    const a = el.classList.contains("live") ? ageLabel(null, now, at) : ageLabel({ seenAt: at }, now);
    if (!a) {
      el.textContent = "";
      continue;
    }
    if (el.textContent !== a.text) el.textContent = a.text;
    el.classList.toggle("dashed", a.dashed);
    el.classList.toggle("live", a.live);
  }
}
