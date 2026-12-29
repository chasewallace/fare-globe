// Runs the real service worker (ui/sw-template.js) against an in-memory cache and a network that can be
// switched off: the offline launch of the home-screen app, without a browser.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { FakeCaches } from "./fake-caches";
import { BYPASS_HEADER, cacheNameFor, saveSnapshot, type SnapshotIndex } from "./snapshot";

const ORIGIN = "https://antipode.test";
const template = readFileSync(fileURLToPath(new URL("../../sw-template.js", import.meta.url)), "utf8");

function boot() {
  const caches = new FakeCaches();
  const handlers: Record<string, (e: unknown) => void> = {};
  const net = { online: true, wall: false, served: new Map<string, { body: unknown; date: string }>(), seen: [] as string[] };
  const fetch = async (r: RequestInfo | URL) => {
    const url = new URL(typeof r === "string" ? r : r instanceof URL ? r.href : r.url, ORIGIN);
    net.seen.push(url.pathname);
    if (!net.online) throw new TypeError("Failed to fetch");
    if (net.wall) return Object.defineProperties(new Response(null), { type: { value: "opaqueredirect" }, status: { value: 0 }, ok: { value: false } }); // Vercel's login
    const hit = net.served.get(url.pathname);
    if (!hit) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(hit.body), { headers: { "content-type": "application/json", date: hit.date } });
  };
  const self = {
    location: new URL(ORIGIN + "/sw.js"),
    addEventListener: (t: string, fn: (e: unknown) => void) => (handlers[t] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  caches.fetcher = (u) => fetch(u);
  const src = template.replace("__PRECACHE__", JSON.stringify(["/", "/assets/app.js"])).replace("__VERSION__", '"t1"');
  vm.runInNewContext(src, { self, caches, fetch, Request, Response, Headers, URL, Date, Promise, JSON, setTimeout });

  async function request(path: string, init: { mode?: string; headers?: Record<string, string> } = {}) {
    const request = new Request(ORIGIN + path, { headers: init.headers });
    Object.defineProperty(request, "mode", { value: init.mode ?? "cors" }); // "navigate" can't be set by hand
    let responded: Promise<Response> | undefined;
    const later: Promise<unknown>[] = [];
    handlers.fetch({ request, respondWith: (p: Promise<Response>) => (responded = p), waitUntil: (p: Promise<unknown>) => later.push(p) });
    const out = responded ? await responded : "passthrough";
    await Promise.all(later);
    return out;
  }
  async function install() {
    let done: Promise<unknown> | undefined;
    handlers.install({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  }
  return { caches, net, request, install };
}

const snapshot = (generatedAt: string): SnapshotIndex => ({
  version: 1,
  generatedAt,
  totalBytes: 2,
  files: [{ url: "/api/globe.json", bytes: 1 }, { url: "/api/country/PT.json", bytes: 1 }],
});

describe("service worker, offline", () => {
  it("signed out: saved prices, labelled, and nothing saved is overwritten", async () => {
    const sw = boot();
    sw.net.served.set("/", { body: "<html>", date: "Sun, 13 Dec 2026 14:00:00 GMT" });
    sw.net.served.set("/assets/app.js", { body: "js", date: "Sun, 13 Dec 2026 14:00:00 GMT" });
    sw.net.served.set("/api/globe.json", { body: { good: 1 }, date: "Sun, 13 Dec 2026 14:00:00 GMT" });
    await sw.install();
    await sw.request("/api/globe.json");
    sw.net.wall = true;
    const saved = (await sw.request("/api/globe.json")) as Response;
    expect([saved.status, saved.headers.get("x-fare-globe-cache"), await saved.json()]).toEqual([200, "signed-out", { good: 1 }]);
    const never = (await sw.request("/api/country/PT.json")) as Response;
    expect([never.status, await never.json()]).toEqual([401, { status: "signed-out" }]);
    expect(await ((await sw.request("/", { mode: "navigate" })) as Response).json()).toBe("<html>"); // the app, not the login page
    expect(await sw.request("/?signin=1", { mode: "navigate" })).toBe("passthrough"); // this one has to reach Vercel
    sw.net.wall = false;
    sw.net.online = false;
    expect(((await sw.request("/api/globe.json")) as Response).headers.get("x-fare-globe-cache")).toBe("hit"); // the good copy is still there
  });
  it("opens the app and the saved snapshot with no network", async () => {
    const sw = boot();
    sw.net.served.set("/", { body: "<html>", date: "Sun, 13 Dec 2026 14:00:00 GMT" });
    sw.net.served.set("/assets/app.js", { body: "js", date: "Sun, 13 Dec 2026 14:00:00 GMT" });
    await sw.install();

    // Flag on: the page saves the snapshot (its requests bypass the worker; here they hit the network directly).
    const index = snapshot("2026-12-13T13:37:38.765Z");
    const page = async (url: string) => {
      if (url === "/offline-snapshot.json") return Response.json(index);
      return new Response(JSON.stringify({ generatedAt: index.generatedAt, url }), {
        headers: { "content-type": "application/json", date: "Sun, 13 Dec 2026 14:05:00 GMT" },
      });
    };
    expect((await saveSnapshot(sw.caches.api, page)).status).toBe("saved");

    sw.net.online = false;
    const nav = (await sw.request("/", { mode: "navigate" })) as Response;
    expect(await nav.json()).toBe("<html>");
    const globe = (await sw.request("/api/globe.json")) as Response;
    expect(globe.headers.get("x-fare-globe-cache")).toBe("hit");
    expect((await globe.json()).generatedAt).toBe("2026-12-13T13:37:38.765Z");
    const pt = (await sw.request("/api/country/PT.json")) as Response;
    expect((await pt.json()).url).toBe("/api/country/PT.json");
    await expect(sw.request("/api/country/XX.json")).rejects.toThrow();
  });

  it("network first: a new nightly snapshot replaces the saved one while online", async () => {
    const sw = boot();
    const old = snapshot("2026-12-12T13:00:00Z");
    await saveSnapshot(sw.caches.api, async (url) =>
      url === "/offline-snapshot.json"
        ? Response.json(old)
        : new Response(JSON.stringify({ generatedAt: old.generatedAt }), { headers: { date: "Sat, 12 Dec 2026 14:00:00 GMT" } }),
    );
    sw.net.served.set("/api/globe.json", { body: { generatedAt: "2026-12-13T13:00:00Z" }, date: "Sun, 13 Dec 2026 14:00:00 GMT" });
    const live = (await sw.request("/api/globe.json")) as Response;
    expect((await live.json()).generatedAt).toBe("2026-12-13T13:00:00Z");
    // Offline later: the newer copy (fetched last) wins over the older saved snapshot.
    sw.net.online = false;
    const off = (await sw.request("/api/globe.json")) as Response;
    expect((await off.json()).generatedAt).toBe("2026-12-13T13:00:00Z");
  });

  it("ignores an unfinished snapshot download", async () => {
    const sw = boot();
    const c = await sw.caches.open(cacheNameFor("2026-12-13T13:00:00Z"));
    await c.put("/api/globe.json", Response.json({ partial: true }));
    sw.net.online = false;
    await expect(sw.request("/api/globe.json")).rejects.toThrow();
  });

  it("lets the page's own snapshot downloads through untouched", async () => {
    const sw = boot();
    expect(await sw.request("/offline-snapshot.json", { headers: { [BYPASS_HEADER]: "1" } })).toBe("passthrough");
    expect(await sw.request("/api/globe.json", { headers: { [BYPASS_HEADER]: "1" } })).toBe("passthrough");
  });

  it("never keeps an old static file: the cached copy shows at once and the next launch gets the new one", async () => {
    const sw = boot();
    sw.net.served.set("/generated/places.json", { body: { v: 1 }, date: "Sun, 13 Dec 2026 14:00:00 GMT" });
    expect(await ((await sw.request("/generated/places.json")) as Response).json()).toEqual({ v: 1 });
    sw.net.served.set("/generated/places.json", { body: { v: 2 }, date: "Mon, 14 Dec 2026 14:00:00 GMT" });
    // Served from the cache right away, refreshed behind it.
    expect(await ((await sw.request("/generated/places.json")) as Response).json()).toEqual({ v: 1 });
    expect(await ((await sw.request("/generated/places.json")) as Response).json()).toEqual({ v: 2 });
    // Offline: still the last good copy.
    sw.net.online = false;
    expect(await ((await sw.request("/generated/places.json")) as Response).json()).toEqual({ v: 2 });
  });
});
