import { describe, expect, it } from "vitest";
import { FakeCaches } from "./fake-caches";
import { BYPASS_HEADER, CACHE_PREFIX, COMPLETE_MARKER, cacheNameFor, removeOfflineData, saveSnapshot, type SnapshotIndex } from "./snapshot";

function server(index: SnapshotIndex, fail = new Set<string>()) {
  const calls: string[] = [];
  const doFetch = async (url: string, init?: RequestInit) => {
    calls.push(url);
    expect((init?.headers as Record<string, string>)[BYPASS_HEADER]).toBe("1");
    if (fail.has(url)) throw new TypeError("Failed to fetch");
    if (url === "/offline-snapshot.json") return Response.json(index);
    return Response.json({ url, generatedAt: index.generatedAt });
  };
  return { doFetch, calls };
}

const idx = (generatedAt: string, n = 10): SnapshotIndex => ({
  version: 1,
  generatedAt,
  totalBytes: n * 100,
  files: Array.from({ length: n }, (_, i) => ({ url: `/api/country/C${i}.json`, bytes: 100 })),
});

describe("saving the snapshot", () => {
  it("saves every file, marks the copy complete, and is a no-op the second time", async () => {
    const c = new FakeCaches();
    const s = server(idx("2026-12-13T13:37:38.765Z"));
    const r = await saveSnapshot(c.api, s.doFetch);
    expect(r).toMatchObject({ status: "saved", fetched: 10, bytes: 1000 });
    const cache = c.map.get(cacheNameFor("2026-12-13T13:37:38.765Z"))!;
    expect(cache.store.size).toBe(11);
    expect(await cache.match(COMPLETE_MARKER)).toBeTruthy();
    s.calls.length = 0;
    expect((await saveSnapshot(c.api, s.doFetch)).status).toBe("current");
    expect(s.calls).toEqual(["/offline-snapshot.json"]);
  });

  it("keeps the old copy until a new one is complete, resumes, then drops the old one", async () => {
    const c = new FakeCaches();
    await saveSnapshot(c.api, server(idx("2026-12-12T13:00:00Z")).doFetch);
    const flaky = server(idx("2026-12-13T13:00:00Z"), new Set(["/api/country/C3.json"]));
    expect(await saveSnapshot(c.api, flaky.doFetch)).toMatchObject({ status: "incomplete", failed: 1 });
    expect((await c.keys()).filter((k) => k.startsWith(CACHE_PREFIX)).length).toBe(2);
    const ok = server(idx("2026-12-13T13:00:00Z"));
    expect(await saveSnapshot(c.api, ok.doFetch)).toMatchObject({ status: "saved", fetched: 1 });
    expect(await c.keys()).toEqual([cacheNameFor("2026-12-13T13:00:00Z")]);
  });

  it("drops the 4096 map from other caches, to stay at the 2048 base map", async () => {
    const c = new FakeCaches();
    await (await c.open("runtime-v1")).put("/generated/textures/standard-4096.jpg", new Response("big"));
    await (await c.open("runtime-v1")).put("/generated/textures/standard-2048.jpg", new Response("small"));
    await saveSnapshot(c.api, server(idx("2026-12-13T13:00:00Z", 2)).doFetch);
    const rt = c.map.get("runtime-v1")!;
    expect([...rt.store.keys()]).toEqual(["/generated/textures/standard-2048.jpg"]);
  });

  it.each([
    ["a login page", () => new Response("<h1>Log in</h1>", { headers: { "content-type": "text/html" } })],
    ["half a file", () => new Response('{"url":"/api/co', { headers: { "content-type": "application/json" } })],
  ])("never trades a good copy for one with %s in it", async (_, broken) => {
    const c = new FakeCaches();
    await saveSnapshot(c.api, server(idx("2026-12-13T13:00:00Z")).doFetch);
    const next = server(idx("2026-12-14T13:00:00Z"));
    const r = await saveSnapshot(c.api, async (url, init) => (url === "/api/country/C3.json" ? broken() : next.doFetch(url, init)));
    expect(r).toMatchObject({ status: "incomplete", failed: 1 });
    expect(await c.map.get(cacheNameFor("2026-12-13T13:00:00Z"))!.match(COMPLETE_MARKER)).toBeTruthy();
  });

  it("gives up quietly with no index (offline, or a build without a snapshot)", async () => {
    const c = new FakeCaches();
    const r = await saveSnapshot(c.api, async () => {
      throw new TypeError("offline");
    });
    expect(r.status).toBe("unavailable");
    expect(await saveSnapshot(c.api, async () => new Response("", { status: 404 }))).toMatchObject({ status: "unavailable" });
    expect(await saveSnapshot(c.api, async () => Response.json({ hello: 1 }))).toMatchObject({ reason: "index unreadable" });
  });

  it("flag off removes only the saved snapshot", async () => {
    const c = new FakeCaches();
    await saveSnapshot(c.api, server(idx("2026-12-13T13:00:00Z", 2)).doFetch);
    await c.open("api-v1");
    await c.open("shell-abc");
    expect(await removeOfflineData(c.api)).toBe(1);
    expect((await c.keys()).sort()).toEqual(["api-v1", "shell-abc"]);
  });
});
