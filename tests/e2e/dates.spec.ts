// Date sheet: native <input type="date"> fields with Exact / ±3 days / Month / Window.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, openApp, sheetSettled, test } from "./fixtures";

const DATES_DIR = fileURLToPath(new URL("../../public/api/dates/", import.meta.url));
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A depart date from the committed snapshot, in a month with plenty of fares, so results are non-empty. */
function snapshotDate(): string {
  const files = readdirSync(DATES_DIR).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort();
  let best = { file: files[0], n: -1 };
  for (const f of files) {
    const n = Object.keys(JSON.parse(readFileSync(DATES_DIR + f, "utf8")).countries ?? {}).length;
    if (n > best.n) best = { file: f, n };
  }
  return `${best.file.slice(0, 7)}-15`;
}

test.describe("date sheet", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
    await page.locator('[data-action="view"][data-view="dates"]').click();
    await sheetSettled(page);
  });

  test("native date fields are visible, sized for touch, and won't zoom the page", async ({ page }) => {
    const depart = page.locator('input[type="date"][data-date="d"]');
    await expect(depart).toBeInViewport();
    const s = await depart.evaluate((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { font: parseFloat(cs.fontSize), h: r.height, min: el.getAttribute("min"), max: el.getAttribute("max") };
    });
    expect(s.font).toBeGreaterThanOrEqual(16); // iOS zooms the page on focus below 16 px
    expect(s.h).toBeGreaterThanOrEqual(36);
    expect(s.min).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(s.max! > s.min!).toBe(true);
    await expect(page.locator('.seg-flex [data-action="flex"]')).toHaveText(["Exact", "±3 days", "Month", "Window"]);
  });

  test("picking a date filters the list, survives a relaunch, and clears", async ({ page }) => {
    const d = snapshotDate();
    const monthName = MONTHS[+d.slice(5, 7) - 1];
    await page.locator('input[type="date"][data-date="d"]').fill(d);
    const chip = page.locator(".date-chip");
    await expect(chip).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]d=${d}`));

    await page.locator('[data-action="flex"][data-flex="month"]').click();
    await expect(page.locator('[data-action="flex"][data-flex="month"]')).toHaveAttribute("aria-checked", "true");
    await expect(chip).toContainText(`${monthName} ${d.slice(0, 4)}, whole month`);
    await expect(page.locator('input[data-date="r"]')).toHaveCount(0); // a whole month takes any return
    await expect(page.locator("#sheet-body .rank-list .row").first()).toBeVisible();
    // The chip stays clear of the notch / status bar.
    const chipTop = await chip.evaluate((el) => el.getBoundingClientRect().top);
    const sat = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sat")) || 0);
    expect(chipTop).toBeGreaterThanOrEqual(sat);

    // A home-screen relaunch keeps the filter (it lives in the URL).
    await page.reload();
    await expect(page.locator("#splash")).toHaveClass(/gone/, { timeout: 30_000 });
    await expect(chip).toContainText("whole month");

    await chip.locator('[data-chip="clear"]').click();
    await expect(chip).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]d=/);
  });

  test("Window shows From and To", async ({ page }) => {
    await page.locator('[data-action="flex"][data-flex="window"]').click();
    await expect(page.locator(".df-label")).toHaveText(["From", "To"]);
    const d = snapshotDate();
    await page.locator('input[data-date="d"]').fill(d);
    await page.locator('input[data-date="r"]').fill(`${d.slice(0, 8)}28`);
    await expect(page.locator(".date-chip")).toContainText("window");
  });
});
