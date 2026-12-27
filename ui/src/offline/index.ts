// Offline home-screen app, behind FLAGS.offline (off by default). See ./snapshot.ts and ./freshness.ts.
// main.ts calls three things: startOffline() / stopOffline() once after the flag is known, and
// showFreshness() whenever the home globe loads.
import "./offline.css";
import { badgeFor } from "./freshness";
import { setSavedOn } from "./session";
import { removeOfflineData, saveSnapshot, type SaveResult } from "./snapshot";

export { resolveOfflineFlag } from "./flag";

let badgeEl: HTMLElement | null = null;
let generatedAt: string | null = null;
let servedFromCache = false;
let timer: number | undefined;
let lastSave: SaveResult | null = null;
let saving: Promise<SaveResult> | null = null;

function badge(): HTMLElement {
  if (!badgeEl) {
    badgeEl = document.createElement("div");
    badgeEl.id = "offline-badge";
    badgeEl.className = "offline-badge hidden";
    badgeEl.setAttribute("role", "status");
    document.body.appendChild(badgeEl);
  }
  return badgeEl;
}

function paint() {
  if (!generatedAt) return;
  const offline = !navigator.onLine;
  const b = badgeFor(generatedAt, offline, Date.now());
  const el = badge();
  el.textContent = b.text;
  el.title = b.label;
  el.setAttribute("aria-label", b.label);
  el.classList.toggle("old", b.old);
  el.classList.toggle("offline", b.offline);
  el.classList.remove("hidden");
}

/** Called with each home globe response (the snapshot the app is showing) and whether it came from the cache. */
export function showFreshness(data: unknown, cached: boolean, sample: boolean) {
  if (sample) {
    badgeEl?.classList.add("hidden");
    return;
  }
  const g = (data as { generatedAt?: unknown } | null)?.generatedAt;
  generatedAt = typeof g === "string" ? g : null;
  servedFromCache = cached;
  setSavedOn(generatedAt ? new Date(generatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) : "");
  if (!generatedAt) badgeEl?.classList.add("hidden");
  paint();
}

function save() {
  if (!("caches" in window) || !navigator.onLine || saving) return;
  saving = saveSnapshot(caches, (u, i) => fetch(u, i))
    .then((r) => {
      lastSave = r;
      if (r.status === "unavailable" || r.status === "incomplete") console.info("[antipode] offline snapshot", JSON.stringify(r));
      else console.debug("[antipode] offline snapshot", JSON.stringify(r));
      return r;
    })
    .finally(() => (saving = null));
}

/** Flag on: keep the latest snapshot saved and the badge current. Needs the service worker that main registers. */
export function startOffline() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready.then(() => window.setTimeout(save, 2000));
  window.addEventListener("online", () => {
    paint();
    save();
  });
  window.addEventListener("offline", paint);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      paint();
      save();
    }
  });
  timer ??= window.setInterval(paint, 60_000);
  // Ask the browser not to evict the saved copy under storage pressure; Safari may say no, which is fine.
  navigator.storage?.persist?.().catch(() => {});
}

/** Flag off: remove anything a flag-on visit saved. Nothing else changes. */
export function stopOffline() {
  if ("caches" in window) removeOfflineData(caches).catch(() => {});
  badgeEl?.remove();
  badgeEl = null;
}

/** Console/e2e hook: the last save result. */
export const offlineDebug = () => ({ lastSave, generatedAt, servedFromCache, saving: !!saving });
