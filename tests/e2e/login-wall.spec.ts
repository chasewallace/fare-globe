// Vercel's login over every path, as the real one is (Audit 4, 3.5). gate.spec.ts only fails /api, so it can't see these.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openApp, test } from "./fixtures";

const ROOT = join(import.meta.dirname, "../..");
const DIST = process.env.E2E_DIST ?? join(ROOT, "dist");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml" };
// the site's own headers, so the sign-in is tested under the real Content-Security-Policy
const everywhere = (JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")).headers as { source: string; headers: { key: string; value: string }[] }[]).find((h) => h.source === "/(.*)");
const HEADERS = Object.fromEntries((everywhere?.headers ?? []).map((h) => [h.key, h.value]));
let app: http.Server, login: http.Server, base = "", at = "", session = 0, wall = "302", delay = 0;

test.beforeAll(async () => {
  app = http.createServer((req, res) => void setTimeout(() => {
    const url = new URL(req.url!, "http://x");
    if (url.searchParams.has("_vercel_jwt")) return void res.writeHead(307, { "set-cookie": `_vercel_jwt=${session}; Path=/; HttpOnly; SameSite=Lax`, location: url.pathname }).end();
    if (!req.headers.cookie?.includes(`_vercel_jwt=${session}`)) {
      const to = `${at}/sso-api?url=${encodeURIComponent(url.pathname)}`;
      if (wall === "302") return void res.writeHead(302, { location: to }).end();
      return void res.writeHead(Number(wall), { "content-type": "text/html" }).end(`<title>Authentication Required</title><script>location.href=${JSON.stringify(to)}</script>`);
    }
    let path = url.pathname === "/" ? "/index.html" : url.pathname;
    if (path.startsWith("/api/") && !path.endsWith(".json")) path += ".json";
    const file = join(DIST, path);
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { ...HEADERS, "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-cache" }).end(readFileSync(file));
  }, delay));
  login = http.createServer((_, res) => void res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Log in to Vercel</h1><a href="${base}/?_vercel_jwt=1">Continue</a>`));
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => login.listen(0, "localhost", r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  at = `http://localhost:${(login.address() as AddressInfo).port}`;
});
test.afterAll(() => { for (const s of [app, login]) { s.closeAllConnections(); s.close(); } });
test.beforeEach(() => { delay = 0; session++; });
test.use({ baseURL: async ({}, use) => use(base) });
// With the login run out, WebKit fetches the manifest itself, outside the service worker, and Vercel's redirect sends it to
// the login host. manifest-src 'self' refusing that is the policy working, not a fault, so only that report is expected here.
test.use({ policyAllow: ["sso-api\\?url=%2Fmanifest\\.webmanifest.*manifest-src", "manifest-src blocked \\S*/manifest\\.webmanifest"] });

// A Home Screen app keeps its storage on disk. Playwright's usual context is ephemeral, and in WebKit an ephemeral
// context drops what the page itself wrote to Cache Storage when the page reloads (only the service worker's own
// caches survive). That is exactly the saved snapshot this file tests, so these tests run in a persistent profile.
const persistent = test.extend({
  context: async ({ playwright, browserName, launchOptions, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent, baseURL }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "login-wall-"));
    const ctx = await playwright[browserName].launchPersistentContext(dir, { ...launchOptions, viewport, deviceScaleFactor, isMobile, hasTouch, userAgent, baseURL });
    await use(ctx);
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  },
});

const rows = "#sheet-body .rank-list .row", bar = "#signin-bar";
const label = (page: Page) => page.evaluate(async () => (await fetch("/api/globe.json")).headers.get("x-fare-globe-cache"));
const savedFiles = (page: Page) => page.evaluate(async () => {
  for (const k of await caches.keys()) if (k.startsWith("offline-snapshot-") && (await caches.match("/__offline/complete", { cacheName: k })))
    return (await (await caches.open(k)).keys()).filter((r) => new URL(r.url).pathname.startsWith("/api/")).length;
  return 0;
});
/** Signed in, whole snapshot saved, opened once more through the service worker. */
async function installed(page: Page) {
  await openApp(page, "?_vercel_jwt=1");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; for (let i = 0; i < 200 && !(await caches.match("/__offline/complete")); i++) await new Promise((r) => setTimeout(r, 200)); });
  await openApp(page);
  return savedFiles(page);
}

for (const mode of ["302", "401", "403"])
  persistent(`login expired (${mode}): the app opens on saved prices, and Sign in works`, async ({ page }) => {
    wall = mode;
    const had = await installed(page);
    expect(had).toBeGreaterThan(700);
    session++; // the login runs out
    await page.goto("/"); // opened again from the icon
    await expect(page.locator(rows).first()).toBeVisible({ timeout: 8000 }); // the app, not Vercel's page
    await expect(page.locator("body")).not.toContainText(/No fares|Prices didn't load/);
    await expect(page.locator(bar)).toContainText(/^Prices from \w+ \d+\. Sign in to refresh/);
    expect(await label(page)).toBe("signed-out");
    expect(await savedFiles(page)).toBe(had);
    delay = 2500; // a slow network must not send the tap back to the saved app
    await page.locator(`${bar} button`).click();
    await expect(page.locator("h1")).toHaveText("Log in to Vercel", { timeout: 20_000 });
    delay = 0;
    await page.locator("a").click();
    await expect(page.locator(rows).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`${bar}:not([hidden])`)).toHaveCount(0);
    expect(new URL(page.url()).search).toBe("");
    // fresh again. The 739-file offline save can hold the network past the worker's 2.5 s wait on a slow box: give it time
    await expect.poll(() => label(page), { timeout: 30_000 }).toBeNull();
    expect(await savedFiles(page)).toBe(had);
  });

test("nothing saved yet: the first visit shows the login itself", async ({ page }) => {
  wall = "302";
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Log in to Vercel");
});
