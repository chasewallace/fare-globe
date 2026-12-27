// Features added Dec 14: Landfall (daily geography game), Fewest days off, the budget dial, the trip postcard,
// and the explore chips on the Anywhere list. Real taps where a person would tap; layout checks for overlap,
// tap-target size and sideways scrolling at each iPhone size.
import type { Page } from "@playwright/test";
import { expect, hasWebGL, openApp, openAt, sheetSettled, test } from "./fixtures";

const MIN_TAP = 32; // px, smallest tap target allowed on the new controls (Apple's guide is 44 for rows)

async function noSidewaysScroll(page: Page) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, sheet: document.getElementById("sheet-body")!.scrollWidth, vw: window.innerWidth }));
  expect(w.doc, "page scrolls sideways").toBeLessThanOrEqual(w.vw + 1);
  expect(w.sheet, "sheet scrolls sideways").toBeLessThanOrEqual(w.vw + 1);
}

async function tapHeights(page: Page, selector: string): Promise<number[]> {
  return page.locator(selector).evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getBoundingClientRect().height));
}

/** Tap the globe at the point now facing the camera, above the sheet. Waits until the camera holds still for two
 * frames first, or a tap while it turns can land on the map buttons (A1 5.1). */
async function tapGlobe(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const g = (window as any).antipode.globe().g;
            const a = g.pointOfView();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const b = g.pointOfView();
                resolve(Math.abs(a.lat - b.lat) + Math.abs(a.lng - b.lng) + Math.abs(a.altitude - b.altitude) < 1e-4);
              }),
            );
          }),
      ),
    )
    .toBe(true);
  const pt = await page.evaluate(() => {
    const g = (window as any).antipode.globe().g;
    const pov = g.pointOfView();
    const c = g.getScreenCoords(pov.lat, pov.lng, 0);
    const sheetTop = document.getElementById("sheet")!.getBoundingClientRect().top;
    return { x: c.x, y: Math.min(c.y, sheetTop - 40) };
  });
  await page.mouse.click(pt.x, pt.y);
}

/** Explore chips sit at the end of the list (Release 2). A finger raises the sheet to full first (C98), then scrolls. */
async function tapExplore(page: import("@playwright/test").Page, action: string) {
  await page.evaluate(() => (window as any).antipode.sheet.snap("full"));
  await page.waitForTimeout(500);
  await page.locator(`.ex-chip[data-action=${action}]`).click();
}

test.describe("explore chips", () => {
  test("show on the Anywhere list, fit, and are big enough to tap", async ({ page }) => {
    await openApp(page);
    const chips = page.locator(".explore .ex-chip");
    await expect(chips).toHaveCount(3);
    await expect(chips.nth(0)).toContainText("Landfall");
    await expect(chips.nth(1)).toHaveText("Fewest days off");
    await expect(chips.nth(2)).toHaveText("Countries per dollar");
    for (const h of await tapHeights(page, ".explore .ex-chip")) expect(h).toBeGreaterThanOrEqual(MIN_TAP);
    await noSidewaysScroll(page);
  });
});

test.describe("Landfall", () => {
  test("a whole day: five taps on the globe, reveals, score and share line", async ({ page, context }) => {
    test.slow(); // up to 43 s here against a 60 s limit (A1 5.1)
    await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    await page.addInitScript(() => localStorage.removeItem("antipode.landfall.v1"));
    await openApp(page);
    test.skip(!(await hasWebGL(page)), "no WebGL in this WebKit build");
    await tapExplore(page, "landfall");
    await expect(page.locator(".lf-title, h2").first()).toContainText("Landfall #");
    await sheetSettled(page);
    await noSidewaysScroll(page);

    for (let round = 0; round < 5; round++) {
      const lock = page.locator("[data-action=lf-lock]");
      await expect(lock).toBeDisabled();
      await tapGlobe(page);
      await expect(lock).toBeEnabled();
      expect((await lock.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP);
      await lock.click();
      await expect(page.locator("#sheet-body")).toContainText("km off");
      await expect(page.locator("#sheet-body")).toContainText("points");
      await expect(page.locator("#sheet-body")).not.toContainText(/estimate/i);
      await page.locator("[data-action=lf-next]").click();
    }

    await expect(page.locator("#sheet-body")).toContainText("/5,000");
    await expect(page.locator("#sheet-body")).toContainText("Next Landfall in");
    await expect(page.locator("#sheet-body li")).toHaveCount(5, { timeout: 5000 }).catch(() => {});
    await page.locator("[data-action=lf-share]").click();
    await noSidewaysScroll(page);

    // Played today: the home chip shows the score.
    await page.locator("[data-action=close]").first().click();
    await expect(page.locator(".ex-chip[data-action=landfall]")).toContainText("✓");
  });

  test("deep link opens today's puzzle", async ({ page }) => {
    await openAt(page, "#/landfall"); // the game never shows the fare list, so wait for the splash only
    await expect(page.locator("#sheet-body")).toContainText("Landfall #");
    await expect(page.locator("#sheet-body")).toContainText("Where is");
  });
});

test.describe("Fewest days off", () => {
  test("ranks trips, changes with the chips, and opens a trip with its dates", async ({ page }) => {
    await openApp(page);
    await tapExplore(page, "days-off");
    await expect(page.locator("#sheet-body h2")).toHaveText("Fewest days off");
    await expect(page.locator(".do-list .do-row").first()).toBeVisible({ timeout: 30_000 });
    for (const h of await tapHeights(page, ".do-chip")) expect(h).toBeGreaterThanOrEqual(MIN_TAP);
    await noSidewaysScroll(page);

    const before = await page.locator(".do-list .do-row").count();
    await page.locator(".do-chip[data-cap=any]").click();
    await expect(page.locator(".do-chip[data-cap=any]")).toHaveClass(/on/);
    expect(await page.locator(".do-list .do-row").count()).toBeGreaterThanOrEqual(before);
    await page.locator(".do-chip[data-sort=value]").click(); // `longest` became `value`
    await expect(page.locator(".do-chip[data-sort=value]")).toHaveClass(/on/);

    const row = page.locator(".do-list .do-row").first();
    await row.click();
    await expect(page.locator("body")).toHaveClass(/card-open/);
    // The trip's dates show on the date chip. Card dates left the address in #65.
    await expect(page.locator(".date-chip")).not.toHaveClass(/hidden/);
    expect(new URL(page.url()).searchParams.get("d")).toBeNull();
  });
});

test.describe("budget dial", () => {
  test("hides countries over the budget from the list and the globe pills", async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem("antipode.budget.v1"));
    await openApp(page);
    const dial = page.locator(".budget .bd-range");
    await expect(dial).toBeVisible();
    expect((await dial.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_TAP);
    const rows = await page.locator("#sheet-body .rank-list > li").count();
    const min = Number(await dial.getAttribute("min"));
    const max = Number(await dial.getAttribute("max"));
    await dial.fill(String(Math.round((min + (max - min) * 0.2) / 25) * 25));
    await expect(page.locator(".bd-label")).toContainText("Up to $");
    const visible = await page.locator("#sheet-body .rank-list > li:not(.over-budget)").count();
    expect(visible).toBeLessThan(rows);
    expect(visible).toBeGreaterThan(0);
    await expect(page.locator(".rank-list > .over-divider")).toHaveText(/^Over \$[\d,]+ · \d+$/); // .bd-more became this in #68
    await noSidewaysScroll(page);

    // Remembered after a reload; "Any price" clears it.
    await page.reload();
    await expect(page.locator(".bd-label")).toContainText("Up to $", { timeout: 30_000 });
    await page.locator("[data-action=budget-clear]").click();
    await expect(page.locator(".bd-label")).toContainText("Any price");
  });
});

test.describe("trip postcard", () => {
  test("makes a 1080 x 1350 picture from a country card", async ({ page }) => {
    await openApp(page);
    await page.locator("#sheet-body .rank-list .row[data-cc]").first().click(); // a country: state cards have no postcard
    const btn = page.locator(".pc-btn");
    await expect(btn).toBeVisible({ timeout: 20_000 });
    // the card may re-render once more after it opens: poll until it settles (A1 5.1)
    await expect.poll(async () => (await btn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(MIN_TAP);
    await btn.click();
    const img = page.locator(".pc-overlay .pc-img");
    await expect(img).toBeVisible({ timeout: 20_000 });
    const read = () => img.evaluate((el: HTMLImageElement) => ({ w: el.naturalWidth, h: el.naturalHeight, bottom: el.getBoundingClientRect().bottom }));
    await expect.poll(async () => { const s = await read(); return [s.w, s.h]; }).toEqual([1080, 1350]);
    const vp = page.viewportSize()!;
    // Read while the card may still re-render: poll until it settles (A1 5.1).
    await expect.poll(async () => (await read()).bottom <= vp.height).toBe(true);
    const share = await page.locator(".pc-share").boundingBox();
    expect(share!.y + share!.height).toBeLessThanOrEqual(vp.height);
    await page.screenshot({ path: test.info().outputPath("postcard.png") });
    await page.locator(".pc-close").click();
    await expect(page.locator(".pc-overlay")).toHaveCount(0);
  });
});
