// The go / no-go gate (Audit 3, section 6). It brings its own server, because a page can't fake answers to its service worker.
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { expect, openApp, test } from "./fixtures";

const DIST = process.env.E2E_DIST ?? join(import.meta.dirname, "../../dist");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml" };
let fault: { path: RegExp; mode: string } | null = null; // hang, half, html, slow, or a status code
let edit: (path: string, text: string) => string = (_, t) => t;
let server: http.Server, base = "";

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    let path = new URL(req.url!, "http://x").pathname;
    if (path === "/") path = "/index.html";
    if (path.startsWith("/api/") && !path.endsWith(".json")) path += ".json"; // vercel.json does the same
    const hit = fault?.path.test(path) ? fault.mode : "";
    if (hit === "hang") return;
    if (/^\d+$/.test(hit) || hit === "html") return void res.writeHead(Number(hit) || 200, { "content-type": "text/html" }).end("<h1>Not your prices</h1>");
    const file = join(DIST, path);
    if (!existsSync(file)) return void res.writeHead(404).end();
    let body: Buffer | string = readFileSync(file);
    if (path.startsWith("/api/")) body = edit(path, body.toString());
    if (hit === "half") body = body.slice(0, body.length >> 1);
    setTimeout(() => res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-cache" }).end(body), hit === "slow" ? 2500 : 0);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.closeAllConnections(); server.close(); });
test.afterEach(() => { fault = null; edit = (_, t) => t; server.closeAllConnections(); });
test.use({ baseURL: async ({}, use) => use(base) });

const rows = "#sheet-body .rank-list .row";
const app = <T>(page: any, fn: (a: any) => T) => page.evaluate(`(${fn})(window.antipode)`) as Promise<T>;
const comeBack = (page: any, hidden: boolean) => page.evaluate((h: boolean) => {
  Object.defineProperty(document, "hidden", { value: h, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}, hidden);

test("the globe draws nothing once you leave it alone, and wakes on the first tap", async ({ page }) => {
  await openApp(page);
  await page.waitForTimeout(6000);
  const drawn = () => app(page, (a) => a.globe().g.renderer().info.render.frame as number);
  const before = await drawn();
  await page.waitForTimeout(5000);
  expect(await drawn()).toBe(before);
  await page.addStyleTag({ content: ".pill { display: none }" }); // so the tap lands on the country, not on a pin
  // C80 opens the nearest city dot within 22 pt first, and near the limb a US state's dot can sit 20 pt from Mexico.
  // Clear the pins and their dots too, then let the globe fall asleep again, so the tap still lands on a sleeping globe.
  await app(page, (a) => a.globe().setPills([]));
  await page.waitForTimeout(3000);
  const asleep = await drawn();
  await page.waitForTimeout(1500);
  expect(await drawn()).toBe(asleep);
  const at = await app(page, (a) => ([["BR", -10, -55], ["MX", 24, -102], ["CA", 56, -106]] as [string, number, number][])
    .map(([cc, lat, lng]) => ({ cc, ...a.globe().g.getScreenCoords(lat, lng, 0) }))
    .find((p) => p.y > 90 && p.y < document.getElementById("sheet")!.getBoundingClientRect().top - 15)!);
  await page.touchscreen.tap(at.x, at.y);
  await expect.poll(() => app(page, (a) => a.state.card?.cc)).toBe(at.cc);
});

test("pins that change while the globe sleeps still show, even when the page is busy", async ({ page }) => {
  await openApp(page);
  await page.waitForTimeout(4000);
  for (let i = 0; i < 6; i++) {
    await app(page, (a) => {
      const g = a.globe(), all = g.pills;
      g.setPills([]);
      g.setPills(all);
      const end = performance.now() + 400;
      while (performance.now() < end); // a busy phone: nothing else runs for 400 ms
    });
    await page.waitForTimeout(1500);
    await expect.poll(() => page.locator(".pill").count(), { timeout: 6000 }).toBeGreaterThan(0);
  }
});

/** Fingers as plain events, so the same test runs in WebKit, which can't build a Touch. */
const fingers = (page: any, target: string, steps: { sheet: [number, number]; other?: [number, number] }[]) =>
  page.evaluate(([target, steps]: any) => {
    const el = document.querySelector(target)!, top = () => document.getElementById("sheet")!.getBoundingClientRect().top, from = top();
    let blocked = 0;
    steps.forEach((s: any, i: number) => {
      const t = (id: number, [clientX, clientY]: number[]) => ({ identifier: id, clientX, clientY, target: el });
      const mine = t(2, s.sheet), all = s.other ? [t(1, s.other), mine] : [mine];
      const e = Object.assign(new Event(i ? "touchmove" : "touchstart", { bubbles: true, cancelable: true }), { touches: all, targetTouches: [mine], changedTouches: i ? all : [mine] });
      el.dispatchEvent(e);
      if (i && e.defaultPrevented) blocked++;
    });
    return { sheet: Math.round(top() - from), blocked };
  }, [target, steps]);

test("a sideways swipe on the month strip never moves the sheet", async ({ page }) => {
  await openApp(page);
  const swipe = Array.from({ length: 13 }, (_, i) => ({ sheet: [300 - i * 12.5, 500 + i * 2.5] as [number, number] })); // 150 across, 30 down
  expect(await fingers(page, ".mchip", swipe)).toEqual({ sheet: 0, blocked: 0 });
});

test("with a finger on the globe too, the sheet follows the finger that's on it", async ({ page }) => {
  await openApp(page);
  const pinch = Array.from({ length: 13 }, (_, i) => ({ sheet: [200, 560 + i * 3] as [number, number], other: [200, 380 - i * 14] as [number, number] }));
  expect((await fingers(page, ".seg", pinch)).sheet).toBeGreaterThan(20);
});

test("a planner you closed stays closed", async ({ page }) => {
  await openApp(page);
  fault = { path: /\/generated\//, mode: "slow" };
  await page.locator("[data-action=plan-trip]").click();
  await page.locator("[data-tb=close]").click();
  await page.waitForTimeout(3500);
  await expect(page.locator(rows).first()).toBeVisible();
});

test("no WebGL: the list still works", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext as any;
    HTMLCanvasElement.prototype.getContext = function (this: any, kind: string, o: any) { return /webgl/.test(kind) ? null : real.call(this, kind, o); } as any;
  });
  await openApp(page);
  await page.locator(`${rows}[data-cc]`).first().click();
  await expect(page.locator("body")).toHaveClass(/card-open/);
});

for (const mode of ["500", "429", "401", "html", "half", "hang"])
  test(`prices still show when the server says ${mode}`, async ({ page }) => {
    await openApp(page);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; for (let i = 0; i < 200 && !(await caches.match("/__offline/complete")); i++) await new Promise((r) => setTimeout(r, 200)); });
    await page.reload(); // this load goes through the service worker
    await expect(page.locator(rows).first()).toBeVisible();
    fault = { path: /^\/api\//, mode };
    await page.reload();
    await expect(page.locator(rows).first()).toBeVisible({ timeout: 6000 });
    await page.context().setOffline(true); // and the bad answer didn't replace the good copy
    await page.reload();
    await expect(page.locator(rows).first()).toBeVisible({ timeout: 6000 });
  });

test("coming back after an hour shows the new prices", async ({ page }) => {
  await openApp(page);
  await expect(page.locator(rows).first()).not.toContainText("$1,111");
  edit = (_, text) => text.replace(/"price":\d+/g, '"price":1111');
  await comeBack(page, true);
  await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 3_600_000; });
  await comeBack(page, false);
  await expect(page.locator(`${rows}[data-cc]`).first()).toContainText("$1,111");
});
