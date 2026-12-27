/* Antipode service worker (generated from ui/sw-template.js at build time).
 * - App shell: precached, cache-first.
 * - Navigations: network first, cached index.html when offline.
 * - /api/*: network first; when the network fails, the last good response is served with the
 *   header x-fare-globe-cache: hit so the UI can say "Couldn't refresh · showing as of ...".
 *   With FLAGS.offline on, the page also saves the whole snapshot in "offline-snapshot-*" caches
 *   (ui/src/offline/snapshot.ts); the fallback then picks the more recently fetched of the two copies.
 *   Requests carrying the x-antipode-offline header are the page's own snapshot downloads: not touched.
 * - Hashed /assets/*: cache-first (a new build has new names).
 * - Other static files (icons, textures, /generated/*.json): the cached copy at once, refreshed from the network
 *   in the background, so a file that changed on the server is never stuck on an old copy past one launch.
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

const NAV_WAIT = 1500; // then open the saved app
const API_WAIT = 2500; // then show the saved prices
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("slow")), ms))]);
// Vercel's login wall answers 401 or 403, or redirects to vercel.com. Asked for by hand, that redirect is readable
// ("opaqueredirect"). Followed, it fails cross-origin and looks exactly like having no signal.
const walled = (res) => res.type === "opaqueredirect" || res.status === 401 || res.status === 403;

async function apiNetworkFirst(event) {
  const { request } = event;
  const cache = await caches.open(API);
  const net = fetch(new Request(request, { redirect: "manual" })).then(async (res) => {
    if (walled(res)) return { res, wall: true };
    if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) return { res, good: res.status === 404 };
    const text = await res.text();
    JSON.parse(text); // half a file throws here, so it never replaces a good copy
    const copy = () => new Response(text, { status: 200, headers: res.headers });
    await cache.put(request, copy());
    return { res: copy(), good: true };
  });
  event.waitUntil(net.catch(() => {})); // a slow answer still lands in the cache
  let got;
  try { got = await within(net, API_WAIT); } catch { /* slow, cut off or no network */ }
  if (got?.good) return got.res;
  const hit = newer(await cache.match(request), await offlineMatch(request));
  if (!hit && got?.wall) return new Response('{"status":"signed-out"}', { status: 401, headers: { "content-type": "application/json", "x-fare-globe-cache": "signed-out" } });
  if (!hit) return got ? got.res : (await net).res;
  const headers = new Headers(hit.headers);
  headers.set("x-fare-globe-cache", got?.wall ? "signed-out" : "hit");
  return new Response(await hit.blob(), { status: 200, headers });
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

async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(RUNTIME);
  const hit = (await cache.match(request)) || (await caches.match(request)); // the first launch saved it in the shell cache
  const refresh = fetch(request).then(async (res) => {
    // same-origin responses are "basic" in a browser ("default" when built by hand, as in the tests)
    if (res.ok && (res.type === "basic" || res.type === "default")) await cache.put(request, res.clone());
    return res;
  });
  if (!hit) return refresh;
  const quiet = refresh.catch(() => undefined);
  if (typeof event.waitUntil === "function") event.waitUntil(quiet);
  return hit;
}

async function navigation(event) {
  const net = fetch(event.request);
  event.waitUntil(net.catch(() => {}));
  try {
    const res = await within(net, NAV_WAIT);
    if (res.ok) return res;
  } catch { /* slow or no network */ }
  // Bad answer, no answer, or signed out: open the saved app. Its banner offers the sign-in.
  return (await caches.match("/index.html")) || (await caches.match("/")) || net;
}
// The app lives at "/". Anything else, a tap on "Sign in", and the way back from Vercel's login all go
// straight to the network, however slow it is.
const isApp = (url) => (url.pathname === "/" || url.pathname === "/index.html") && !["signin", "_vercel_jwt"].some((k) => url.searchParams.has(k));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has(OFFLINE_BYPASS)) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(apiNetworkFirst(event));
  } else if (request.mode === "navigate") {
    if (isApp(url)) event.respondWith(navigation(event));
  } else {
    event.respondWith(url.pathname.startsWith("/assets/") ? cacheFirst(request, SHELL) : staleWhileRevalidate(event, request));
  }
});
