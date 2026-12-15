// Saved trips (spec §6.1, §6.5, §7.1; Design §19.4). The site has no backend and must never hold a
// token, so saving opens GitHub's own new-file page with trips/<id>.json prefilled and Chase taps Commit.
// Pause, delete and alert edits open the trip's file on GitHub the same way. Browser storage keeps only a
// list of trip ids for display; the nightly writes public/api/trips/<id>.json, which this reads.
import { esc, extLink } from "../dom";
import { formatPrice } from "../format";
import type { TripFile, TripHistoryPoint, TripSpec } from "../../../src/tripbuilder/types";
import { signed, waitingStatus } from "./view";

export const REPO = "chasewallace/fare-globe";
const IDS_KEY = "antipode.trips.v1";
export const ALERT_STEP = 25;

/** The file body for trips/<id>.json: one TripSpec, pretty-printed so the diff on GitHub reads well. */
export function tripJson(spec: TripSpec): string {
  return JSON.stringify(spec, null, 2) + "\n";
}

/** GitHub's prefilled new-file page. Opening it saves nothing until Chase taps Commit there. */
export function saveUrl(spec: TripSpec): string {
  if (!/^[0-9a-f]{16}$/.test(spec.id)) throw new Error("bad trip id");
  return `https://github.com/${REPO}/new/main?filename=${encodeURIComponent(`trips/${spec.id}.json`)}&value=${encodeURIComponent(tripJson(spec))}`;
}

/** The committed file, to pause (set "watch": false), change the alert line or delete it. */
export function fileUrl(id: string, mode: "edit" | "delete" | "view" = "edit"): string {
  const path = `trips/${encodeURIComponent(id)}.json`;
  return mode === "view" ? `https://github.com/${REPO}/blob/main/${path}` : `https://github.com/${REPO}/${mode}/main/${path}`;
}

// ---- local id list -------------------------------------------------------------------------------

export interface IdStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

function store(): IdStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export interface SavedRef {
  id: string;
  savedOn: string; // ISO date, for "Saved · watching from tonight" until the nightly file exists
  label: string;
  /** committed to the repo: removing it here would bring it back, so the trip's file is the only way out */
  inRepo?: boolean;
}

export function savedRefs(s: IdStore | null = store()): SavedRef[] {
  try {
    const v = JSON.parse(s?.getItem(IDS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && /^[0-9a-f]{16}$/.test(x.id)) : [];
  } catch {
    return [];
  }
}

export function rememberTrip(ref: SavedRef, s: IdStore | null = store()): SavedRef[] {
  const list = [ref, ...savedRefs(s).filter((x) => x.id !== ref.id)];
  try {
    s?.setItem(IDS_KEY, JSON.stringify(list));
  } catch {
    /* private mode: the list just isn't kept */
  }
  return list;
}

export function forgetTrip(id: string, s: IdStore | null = store()): SavedRef[] {
  const list = savedRefs(s).filter((x) => x.id !== id);
  try {
    s?.setItem(IDS_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
  return list;
}

/**
 * Trips committed to the repo (ui/scripts/prepare.mjs writes /generated/saved-trips.json at build time), so a
 * trip saved on one device shows on every device. [] when the file is missing or broken.
 */
export async function repoRefs(fetcher: typeof fetch = fetch): Promise<SavedRef[]> {
  try {
    const r = await fetcher("/generated/saved-trips.json", { cache: "no-cache" });
    if (!r.ok) return [];
    const v = await r.json();
    return Array.isArray(v) ? v.filter((x) => x && /^[0-9a-f]{16}$/.test(x.id) && typeof x.label === "string").map((x) => ({ id: x.id, label: x.label, savedOn: String(x.savedOn ?? "") })) : [];
  } catch {
    return [];
  }
}

/** This device's list first (newest saves on top), then committed trips it doesn't have yet. */
export function mergeRefs(local: SavedRef[], repo: SavedRef[]): SavedRef[] {
  const committed = new Set(repo.map((r) => r.id));
  const have = new Set(local.map((r) => r.id));
  return [...local.map((r) => ({ ...r, inRepo: committed.has(r.id) })), ...repo.filter((r) => !have.has(r.id)).map((r) => ({ ...r, inRepo: true }))];
}

// ---- alert line ----------------------------------------------------------------------------------

/** Default: baseline − min(10%, $75) (§6.5); an edited value wins. null until there is a baseline. */
export function alertLine(f: Pick<TripFile, "watch">, pct = 0.1, usd = 75): number | null {
  if (f.watch.alertBelowUsd != null) return f.watch.alertBelowUsd;
  const b = f.watch.baselineUsd;
  if (b == null) return null;
  return Math.round(b - Math.min(b * pct, usd));
}

/** Stepper move in $25 steps, snapping to the step grid; never at or above the baseline, never below $25. */
export function stepAlert(current: number, dir: 1 | -1, baseline: number | null): number {
  const snapped = dir > 0 ? Math.floor(current / ALERT_STEP) * ALERT_STEP + ALERT_STEP : Math.ceil(current / ALERT_STEP) * ALERT_STEP - ALERT_STEP;
  const max = baseline != null ? Math.ceil(baseline / ALERT_STEP) * ALERT_STEP - ALERT_STEP : Infinity;
  return Math.max(ALERT_STEP, Math.min(max, snapped));
}

/** The spec with an edited alert line, for "Copy JSON" and the GitHub edit page. */
export function withAlert(spec: TripSpec, usd: number): TripSpec {
  return { ...spec, alertBelowUsd: usd };
}

// ---- list and detail -----------------------------------------------------------------------------

/** Last ≤14 complete points, oldest first (Design §19.4 sparkline). Nulls break the line. */
export function sparkPoints(h: TripHistoryPoint[], n = 14): (number | null)[] {
  return h.slice(-n).map((p) => p.bestTotalUsd);
}

export function sparkSvg(pts: (number | null)[], w = 76, hgt = 28): string {
  const vals = pts.filter((x): x is number => x != null);
  if (vals.length < 2) return `<svg class="tb-spark" width="${w}" height="${hgt}" aria-hidden="true"></svg>`;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const x = (i: number) => (pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * (w - 4) + 2);
  const y = (v: number) => hgt - 3 - ((v - lo) / span) * (hgt - 6);
  let d = "";
  let pen = false;
  pts.forEach((v, i) => {
    if (v == null) return void (pen = false);
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  });
  const last = pts.length - 1;
  const lv = pts[last];
  return `<svg class="tb-spark" width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>${
    lv != null ? `<circle cx="${x(last).toFixed(1)}" cy="${y(lv).toFixed(1)}" r="2.5" fill="currentColor"/>` : ""
  }</svg>`;
}

export type TripStatus = { text: string; tone: "watching" | "paused" | "below" | "waiting" | "pending" | "expired" };

/** One status chip per trip (Design §19.4 with §7.1: no "alerts off", no estimate wording). */
export function statusOf(f: TripFile | null): TripStatus {
  if (!f) return { text: "Saved · watching from tonight", tone: "pending" };
  if (f.watch.status === "expired") return { text: "Ended", tone: "expired" };
  if (f.watch.status === "paused" || !f.spec.watch) return { text: "Paused", tone: "paused" };
  const wait = waitingStatus(f.result);
  if (wait) return { text: wait, tone: "waiting" };
  const line = alertLine(f);
  const now = f.result.best?.totalUsd ?? null;
  if (line != null && now != null && now < line) return { text: `Below ${formatPrice(line)}`, tone: "below" };
  return { text: "Watching", tone: "watching" };
}

/** "−$84 since saved" against the first complete point, or "" when flat or unknown. */
export function changeSinceSaved(f: TripFile): string {
  const first = f.history.find((p) => p.bestTotalUsd != null)?.bestTotalUsd;
  const now = f.result.best?.totalUsd;
  if (first == null || now == null || Math.round(now - first) === 0) return "";
  return `${signed(now - first)} since saved`;
}

export interface ListItem {
  ref: SavedRef;
  file: TripFile | null; // null = the nightly hasn't written it yet (or it couldn't be fetched)
}

/** Order: below the line first, then watching by soonest trip, then waiting, pending, paused, ended. */
export function orderTrips(items: ListItem[]): ListItem[] {
  const rank: Record<TripStatus["tone"], number> = { below: 0, watching: 1, waiting: 2, pending: 3, paused: 4, expired: 5 };
  const firstDay = (x: ListItem) => x.file?.result.best?.legs[0]?.depart ?? x.file?.watch.expiresOn ?? "9999";
  return [...items].sort((a, b) => rank[statusOf(a.file).tone] - rank[statusOf(b.file).tone] || firstDay(a).localeCompare(firstDay(b)));
}

export function tripsListHtml(items: ListItem[]): string {
  if (!items.length)
    return `<div class="tb-trips"><div class="empty"><div class="empty-title">No saved trips</div><div class="empty-sub">Plan a trip and tap Save trip to watch it nightly.</div><button type="button" class="link" data-tb="new">Plan a trip</button></div></div>`;
  const rows = orderTrips(items)
    .map(({ ref, file }) => {
      const st = statusOf(file);
      const price = file?.result.best ? formatPrice(file.result.best.totalUsd) : "";
      const change = file ? changeSinceSaved(file) : "";
      return `<li><button type="button" class="tb-trip" data-tb="open-trip" data-id="${esc(ref.id)}">
        <span class="tb-tmain"><span class="tb-tname">${esc(file?.spec.label ?? ref.label)}</span><span class="tb-status ${st.tone}">${esc(st.text)}</span></span>
        ${file ? sparkSvg(sparkPoints(file.history)) : ""}
        <span class="tb-tprice"><b>${esc(price)}</b>${change ? `<span class="tb-change${change.startsWith("−") ? " down" : ""}">${esc(change)}</span>` : ""}</span>
      </button></li>`;
    })
    .join("");
  return `<div class="tb-trips"><div class="tb-ghead"><h2 class="tb-title">Trips</h2><span><button type="button" class="link" data-tb="wishes">Wishlist</button> <button type="button" class="link" data-tb="new">New trip</button></span></div><ol class="tb-tlist">${rows}</ol>
    <div class="footnote muted">Fares Antipode has seen. Check live before you book.</div></div>`;
}

/** Price chart (Design §19.4.1, 353×168): history line plus the dashed alert line. */
export function chartSvg(h: TripHistoryPoint[], line: number | null, w = 353, hgt = 168): string {
  const pts = h.map((p) => p.bestTotalUsd);
  const vals = pts.filter((x): x is number => x != null);
  if (vals.length < 2) return "";
  const all = line != null ? [...vals, line] : vals;
  const lo = Math.min(...all) * 0.97;
  const hi = Math.max(...all) * 1.03;
  const x = (i: number) => (i / (pts.length - 1)) * (w - 8) + 4;
  const y = (v: number) => hgt - 12 - ((v - lo) / (hi - lo || 1)) * (hgt - 24);
  let d = "";
  let pen = false;
  pts.forEach((v, i) => {
    if (v == null) return void (pen = false);
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  });
  const lineEl = line != null ? `<line x1="0" x2="${w}" y1="${y(line).toFixed(1)}" y2="${y(line).toFixed(1)}" class="tb-alertline" stroke-dasharray="4 4"/>` : "";
  return `<svg class="tb-chart" width="100%" viewBox="0 0 ${w} ${hgt}" role="img" aria-label="${esc(`Price history, ${vals.length} nights`)}">${lineEl}<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
}

export interface DetailModel {
  file: TripFile | null;
  ref: SavedRef;
  /** the alert line as Chase is editing it, before he commits it on GitHub */
  draftAlert: number | null;
  copied: boolean;
}

export function detailHtml(m: DetailModel): string {
  const close = `<button type="button" class="close" data-tb="close" aria-label="Close">×</button>`;
  const f = m.file;
  const st = statusOf(f);
  const title = esc(f?.spec.label ?? m.ref.label);
  if (!f) {
    return `<div class="tb-detail"><div class="tb-top"><div class="tb-tblock"><h2 class="tb-rtitle">${title}</h2><span class="tb-status pending">${esc(st.text)}</span></div>${close}</div>
      <div class="footnote muted">${m.ref.inRepo ? "The file is committed. The next fare pull prices it and this fills in." : "Once you commit the file on GitHub, the nightly prices it and this fills in."}</div>
      <div class="tb-actions">${extLink(fileUrl(m.ref.id, "view"), "Open file on GitHub ↗", "link small")}${m.ref.inRepo ? "" : `<button type="button" class="link small" data-tb="forget" data-id="${esc(m.ref.id)}">Remove from this list</button>`}</div></div>`;
  }
  const best = f.result.best;
  const line = m.draftAlert ?? alertLine(f);
  const collecting = f.history.filter((p) => p.bestTotalUsd != null).length < 2;
  const hero = best ? `<span class="tb-hero">${esc(formatPrice(best.totalUsd))}</span>` : "";
  const alertRow =
    line != null
      ? `<div class="tb-alert"><span>Alert below <b>${esc(formatPrice(line))}</b></span><span class="tb-stepper"><button type="button" data-tb="alert" data-d="-1" aria-label="Lower alert line by 25 dollars">−</button><button type="button" data-tb="alert" data-d="1" aria-label="Raise alert line by 25 dollars">+</button></span></div>${
          m.draftAlert != null && m.draftAlert !== alertLine(f)
            ? `<div class="tb-actions"><button type="button" class="link small" data-tb="copy-json">${m.copied ? "Copied" : "Copy JSON"}</button>${extLink(fileUrl(f.spec.id), "Edit on GitHub ↗", "link small")}</div><div class="footnote muted">Paste it over the file on GitHub and commit to keep this line.</div>`
            : ""
        }`
      : "";
  return `<div class="tb-detail">
    <div class="tb-top"><div class="tb-tblock"><h2 class="tb-rtitle">${title}</h2><span class="tb-status ${st.tone}">${esc(st.text)}</span></div>${hero}${close}</div>
    ${collecting ? `<div class="footnote muted">Collecting prices. The chart fills in after a few nights.</div>` : chartSvg(f.history, line)}
    ${alertRow}
    ${best ? `<button type="button" class="link" data-tb="show-result">See the trip ›</button>` : ""}
    <div class="tb-actions">${extLink(fileUrl(f.spec.id), f.spec.watch ? "Pause on GitHub ↗" : "Resume on GitHub ↗", "link small")}${extLink(fileUrl(f.spec.id, "delete"), "Delete on GitHub ↗", "link small")}</div>
    <div class="footnote muted">Alerts come through ntfy.</div>
  </div>`;
}
