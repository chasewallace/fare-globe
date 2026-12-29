// Home-screen app (PWA) checks: manifest, iOS meta tags and icons, safe areas, service worker, offline relaunch.
import { box, expect, insets, openApp, test } from "./fixtures";

test.describe("home-screen app", () => {
  test("manifest, iOS meta tags and icons are served", async ({ page, request }) => {
    await page.goto("/");
    const manifest = await (await request.get("/manifest.webmanifest")).json();
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.orientation).toBe("portrait");
    for (const icon of manifest.icons) expect((await request.get(icon.src)).status(), icon.src).toBe(200);

    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute("content", "black-translucent");
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
    const touchIcon = await request.get("/brand/apple-touch-icon.png");
    expect(touchIcon.status()).toBe(200);
    expect(touchIcon.headers()["content-type"]).toContain("image/png");
  });

  test("a launch image matches this iPhone and is served", async ({ page, request, standalone }) => {
    test.skip(!standalone, "launch images only apply to the home-screen app");
    await page.goto("/");
    const hrefs = await page.$$eval('link[rel="apple-touch-startup-image"]', (els) =>
      els.filter((l) => matchMedia((l as HTMLLinkElement).media).matches).map((l) => (l as HTMLLinkElement).getAttribute("href")!),
    );
    expect(hrefs.length, "no apple-touch-startup-image media query matches this screen").toBeGreaterThan(0);
    for (const h of hrefs) expect((await request.get(h)).status(), h).toBe(200);
  });

  test("layout clears the notch and the home indicator", async ({ page, standalone }) => {
    const inset = insets(standalone);
    await openApp(page);
    const header = await box(page, ".topbar"); // Release 2: the visible top bar (the h1 is for screen readers only)
    expect(header.top).toBeGreaterThanOrEqual(Math.max(inset.top, 20));
    const buttons = await box(page, ".map-buttons");
    expect(buttons.top).toBeGreaterThanOrEqual(Math.max(inset.top, 20));
    // The sheet reaches the bottom edge (it is full height and moved down by transform, so at half it runs
    // past the edge) and its content is padded above the home indicator.
    const sheet = await box(page, "#sheet");
    const vh = page.viewportSize()!.height;
    expect(sheet.bottom).toBeGreaterThanOrEqual(vh - 1);
    const padBottom = await page.locator("#sheet-body").evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
    expect(padBottom).toBeGreaterThanOrEqual(inset.bottom + 24);
    // Nothing scrolls sideways.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("service worker installs and the app opens offline", async ({ page, context }) => {
    await openApp(page);
    const hasSW = await page.evaluate(() => "serviceWorker" in navigator);
    test.skip(!hasSW, "no service worker support in this WebKit build");
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload(); // now controlled; /api responses land in the runtime cache
    await openApp(page);
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#splash")).toHaveClass(/gone/, { timeout: 30_000 });
    await expect(page.locator("#sheet-body .rank-list .row").first()).toBeVisible();
    await expect(page.locator("#sheet-body .warn")).toContainText("Couldn't refresh");
    await context.setOffline(false);
  });
});
