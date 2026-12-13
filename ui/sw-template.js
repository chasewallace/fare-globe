/* Antipode service worker (generated from ui/sw-template.js at build time).
 * - App shell: precached, cache-first.
 * - Navigations: network first, cached index.html when offline.
 * - /api/*: network first; when the network fails, the last good response is served with the
 *   header x-fare-globe-cache: hit so the UI can say "Couldn't refresh · showing as of ...".
 *   With FLAGS.offline on, the page also saves the whole snapshot in "offline-snapshot-*" caches
 *   (ui/src/offline/snapshot.ts); the fallback then picks the more recently fetched of the two copies.
 *   Requests carrying the x-antipode-offline header are the page's own snapshot downloads: not touched.
 * - Textures and other static files: cache-first at runtime.
 */
const VERSION = __VERSION__;
const PRECACHE = __PRECACHE__;
const SHELL = `shell-${VERSION}`;
const RUNTIME = "runtime-v1";
const API = "api-v1";
const OFFLINE_PREFIX = "offline-snapshot-";
const OFFLINE_COMPLETE = "/__offline/complete";
const OFFLINE_BYPASS = "x-antipode-offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("shell-") && k !== SHELL).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

async function apiNetworkFirst(request) {
  const cache = await caches.open(API);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = newer(await cache.match(request), await offlineMatch(request));
    if (!hit) throw err;
    const headers = new Headers(hit.headers);
    headers.set("x-fare-globe-cache", "hit");
    return new Response(await hit.blob(), { status: 200, headers });
  }
}

// The saved snapshot (FLAGS.offline): only a cache whose download finished counts.
async function offlineMatch(request) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(OFFLINE_PREFIX)) continue;
    const c = await caches.open(name);
    if (!(await c.match(OFFLINE_COMPLETE))) continue;
    const hit = await c.match(request, { ignoreSearch: true });
    if (hit) return hit;
  }
  return undefined;
}

// Of two cached copies, the one the server sent last (Date header); ties go to the saved snapshot.
function newer(a, b) {
  if (!a || !b) return a || b;
  const ta = Date.parse(a.headers.get("date") || "") || 0;
  const tb = Date.parse(b.headers.get("date") || "") || 0;
  return ta > tb ? a : b;
}

async function cacheFirst(request, cacheName) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    const cache = await caches.open(cacheName);
    await cache.put(request, res.clone());
  }
  return res;
}

async function navigation(request) {
  try {
    return await fetch(request);
  } catch (err) {
    const hit = (await caches.match("/index.html")) || (await caches.match("/"));
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has(OFFLINE_BYPASS)) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(apiNetworkFirst(request));
  } else if (request.mode === "navigate") {
    event.respondWith(navigation(request));
  } else {
    event.respondWith(cacheFirst(request, url.pathname.startsWith("/assets/") ? SHELL : RUNTIME));
  }
});
