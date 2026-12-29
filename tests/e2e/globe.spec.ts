// Globe: load time, frame rate (indicative), texture size on iPhone, WebGL context loss and rebuild.
import { expect, frameStats, globePixels, hasWebGL, openApp, test } from "./fixtures";

const MIN_FPS = Number(process.env.E2E_MIN_FPS ?? 10); // software GL in CI; a real iPhone should hold 60
const MAX_LOAD_MS = Number(process.env.E2E_MAX_LOAD_MS ?? 10_000);

test.describe("globe", () => {
  test("loads within budget, with the one baked map and never a 4096 one", async ({ page }, info) => {
    const textures: string[] = [];
    page.on("request", (r) => {
      const path = new URL(r.url()).pathname;
      if (path.includes("/generated/textures/") || /\/assets\/(globe-mask|satellite)-/.test(path)) textures.push(path);
    });
    await openApp(page);
    const t = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      return { dcl: Math.round(nav.domContentLoadedEventEnd), ready: Math.round(performance.now()) };
    });
    await expect(page.locator(".pill:not(.off)").first()).toBeAttached();
    const firstPill = Math.round(await page.evaluate(() => performance.now()));
    info.annotations.push({ type: "load", description: `DOMContentLoaded ${t.dcl} ms · map + list ${t.ready} ms · pills by ${firstPill} ms` });
    expect(t.ready).toBeLessThan(MAX_LOAD_MS);

    await page.waitForTimeout(1500);
    // Audit 3 2.4, C83: one baked map, its name hashed by Vite, coloured in the shader for either theme.
    expect(textures.some((t) => /^\/assets\/globe-mask-[\w-]+\.webp$/.test(t)), textures.join(", ")).toBe(true);
    expect(textures, "an iPhone must not fetch the 4096 map").not.toContain("/generated/textures/standard-4096.jpg");
    expect(textures.some((t) => t.includes("satellite")), "Satellite loads only when picked").toBe(false);
  });

  test("frame rate at rest and while dragged (indicative)", async ({ page }, info) => {
    await openApp(page);
    test.skip(!(await hasWebGL(page)), "no WebGL in this WebKit build");
    await page.waitForTimeout(2500); // no auto-turn any more (C70): the page at rest
    const idle = await frameStats(page, 3000);

    const vp = page.viewportSize()!;
    const x = vp.width / 2;
    const y = vp.height * 0.25;
    await page.mouse.move(x - 80, y);
    await page.mouse.down();
    const dragging = frameStats(page, 1500);
    await page.mouse.move(x + 80, y + 10, { steps: 30 });
    await page.mouse.up();
    const drag = await dragging;

    info.annotations.push({ type: "fps", description: `idle ${idle.fps} fps (p95 ${idle.p95} ms, ${idle.longFrames} frames > 50 ms) · drag ${drag.fps} fps (p95 ${drag.p95} ms)` });
    expect(idle.fps).toBeGreaterThanOrEqual(MIN_FPS);
    expect(drag.fps).toBeGreaterThanOrEqual(MIN_FPS);
  });

  test("globe draws again after a WebGL context loss that is restored", async ({ page }) => {
    await openApp(page);
    test.skip(!(await hasWebGL(page)), "no WebGL in this WebKit build");
    const base = await globePixels(page);
    expect(base.lit).toBeGreaterThan(0.5);
    expect(base.distinct, "the map shows before the loss").toBeGreaterThan(4);
    const outcome = await page.evaluate(async () => {
      const ap = (window as any).antipode;
      const before = ap.globe();
      const ext = before.g.renderer().getContext().getExtension("WEBGL_lose_context");
      if (!ext) return "no-extension";
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 300));
      ext.restoreContext();
      await new Promise((r) => setTimeout(r, 2500));
      return ap.globe() === before ? "same-globe" : "rebuilt";
    });
    test.skip(outcome === "no-extension", "WEBGL_lose_context not available");
    expect(outcome).toBe("same-globe");
    // The map texture is uploaded again after the restore (slow under software GL, so poll).
    await expect
      .poll(async () => {
        const px = await globePixels(page);
        return !px.lost && px.lit > 0.5 && px.distinct > 4;
      }, { message: "texture re-uploaded, not a flat colour", timeout: 20_000 })
      .toBe(true);
  });

  test("globe is rebuilt when a lost context never comes back", async ({ page }) => {
    const logs: string[] = [];
    page.on("console", (m) => logs.push(m.text()));
    await openApp(page);
    test.skip(!(await hasWebGL(page)), "no WebGL in this WebKit build");
    const base = await globePixels(page);
    expect(base.distinct, "the map shows before the loss").toBeGreaterThan(4);
    // Pins are laid out a beat after the map shows (later in WebKit): count them once they've settled
    await expect.poll(() => page.locator(".pill").count(), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1000);
    const pillsBefore = await page.locator(".pill").count();
    const canvasesBefore = await page.locator("#globe canvas").count();
    const outcome = await page.evaluate(async () => {
      const ap = (window as any).antipode;
      const before = ap.globe();
      const ext = before.g.renderer().getContext().getExtension("WEBGL_lose_context");
      if (!ext) return "no-extension";
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 2500)); // GlobeView waits 1.5 s for a restore
      return ap.globe() === before ? "same-globe" : "rebuilt";
    });
    test.skip(outcome === "no-extension", "WEBGL_lose_context not available");
    expect(outcome).toBe("rebuilt");
    expect(logs.some((l) => l.includes("globe rebuilt"))).toBe(true);
    await expect(page.locator("#globe canvas")).toHaveCount(canvasesBefore);
    await expect(page.locator(".edge-chip")).toHaveCount(1);
    await expect.poll(() => page.locator(".pill").count()).toBe(pillsBefore);
    // The new globe loads the map again (slow under software GL, so poll).
    await expect
      .poll(async () => {
        const px = await globePixels(page);
        return !px.lost && px.lit > 0.5 && px.distinct > 4;
      }, { message: "new globe draws the map", timeout: 20_000 })
      .toBe(true);
    // Still interactive: opening a country works on the new globe.
    await page.locator("#sheet-body .rank-list .row[data-cc]").first().click();
    await expect(page.locator("body")).toHaveClass(/card-open/);
  });
});
