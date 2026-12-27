// Saves the whole nightly snapshot on the device so the home-screen app opens with fares when offline.
// - The build writes /offline-snapshot.json: the list of every /api file plus a few static extras
//   (ui/scripts/offline-plugin.ts).
// - The page downloads each file into its own cache, "offline-snapshot-<generatedAt>", and marks it
//   complete only when every file is in. Older snapshot caches are deleted then, so at most one complete
//   copy is kept. An interrupted download resumes next time (files already saved are skipped).
// - These requests carry BYPASS_HEADER so the service worker lets them through untouched; the worker
//   reads these caches only as a fallback when the network fails (ui/sw-template.js).
// - Flag off: removeOfflineData() deletes these caches, leaving the app exactly as it is on main.

export const INDEX_URL = "/offline-snapshot.json";
export const CACHE_PREFIX = "offline-snapshot-";
export const COMPLETE_MARKER = "/__offline/complete";
export const BYPASS_HEADER = "x-antipode-offline";
/** iOS keeps storage small: the base map stays at 2048; the 4096 version the globe may load is dropped. */
export const SKIP_CACHED = ["/generated/textures/standard-4096.jpg"];
const PARALLEL = 6;

export interface SnapshotIndex {
  version: 1;
  generatedAt: string;
  totalBytes: number;
  files: { url: string; bytes: number }[];
}

export type SaveResult =
  | { status: "saved"; generatedAt: string; bytes: number; fetched: number }
  | { status: "current"; generatedAt: string }
  | { status: "incomplete"; generatedAt: string; failed: number; lastError?: string }
  | { status: "unavailable"; reason: string };

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function cacheNameFor(generatedAt: string): string {
  return CACHE_PREFIX + generatedAt.replace(/[^0-9A-Za-z]/g, "");
}

export function isIndex(x: unknown): x is SnapshotIndex {
  const o = x as SnapshotIndex;
  return (
    !!o &&
    o.version === 1 &&
    typeof o.generatedAt === "string" &&
    Array.isArray(o.files) &&
    o.files.every((f) => typeof f?.url === "string" && f.url.startsWith("/"))
  );
}

// redirect: "manual": a login redirect fails here instead of fetching the login host (blocked by connect-src, and never saved)
const init = (): RequestInit => ({ cache: "no-store", redirect: "manual", headers: { [BYPASS_HEADER]: "1" } });

export async function saveSnapshot(cachesApi: CacheStorage, doFetch: Fetch): Promise<SaveResult> {
  let index: unknown;
  try {
    const res = await doFetch(INDEX_URL, init());
    if (!res.ok) return { status: "unavailable", reason: `index HTTP ${res.status}` };
    index = await res.json();
  } catch (e) {
    return { status: "unavailable", reason: String(e) };
  }
  if (!isIndex(index)) return { status: "unavailable", reason: "index unreadable" };

  const name = cacheNameFor(index.generatedAt);
  const cache = await cachesApi.open(name);
  if (await cache.match(COMPLETE_MARKER)) {
    await dropOthers(cachesApi, name);
    await dropSkipped(cachesApi);
    return { status: "current", generatedAt: index.generatedAt };
  }

  let failed = 0;
  let fetched = 0;
  let lastError = "";
  const todo = [...index.files];
  async function worker() {
    for (let f = todo.shift(); f; f = todo.shift()) {
      if (await cache.match(f.url)) continue;
      try {
        const res = await doFetch(f.url, init());
        if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        JSON.parse(text); // a login page or half a file must never count towards a complete copy
        // Only the type is kept. Copying every header of a fetched answer is what WebKit refused on CI (Dec 27):
        // the cache stayed empty there while Chromium saved every file.
        await cache.put(f.url, new Response(text, { status: 200, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } }));
        fetched++;
      } catch (e) {
        failed++;
        lastError = `${f.url}: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (failed) return { status: "incomplete", generatedAt: index.generatedAt, failed, lastError };

  await cache.put(
    COMPLETE_MARKER,
    new Response(JSON.stringify({ generatedAt: index.generatedAt, savedAt: new Date().toISOString() }), {
      headers: { "content-type": "application/json" },
    }),
  );
  await dropOthers(cachesApi, name);
  await dropSkipped(cachesApi);
  return { status: "saved", generatedAt: index.generatedAt, bytes: index.totalBytes, fetched };
}

async function dropOthers(cachesApi: CacheStorage, keep: string) {
  for (const k of await cachesApi.keys()) if (k.startsWith(CACHE_PREFIX) && k !== keep) await cachesApi.delete(k);
}

async function dropSkipped(cachesApi: CacheStorage) {
  for (const k of await cachesApi.keys()) {
    const c = await cachesApi.open(k);
    for (const url of SKIP_CACHED) await c.delete(url);
  }
}

/** Flag off: forget the saved snapshot. The service worker and its own caches stay as on main. */
export async function removeOfflineData(cachesApi: CacheStorage): Promise<number> {
  let n = 0;
  for (const k of await cachesApi.keys()) {
    if (k.startsWith(CACHE_PREFIX) && (await cachesApi.delete(k))) n++;
  }
  return n;
}
