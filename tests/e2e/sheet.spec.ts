// Bottom sheet: detents, drag, scrolling at full, and a usable band of globe above a country card.
import { box, dragSheet, expect, globeZone, openApp, sheetSettled, test } from "./fixtures";

const MIN_GLOBE_ZONE = 140; // px of globe visible between the header and the sheet

test.describe("bottom sheet", () => {
  test("opens at half with globe visible above it", async ({ page }) => {
    await openApp(page);
    await sheetSettled(page);
    await expect(page.locator("#sheet")).toHaveAttribute("data-detent", "half");
    expect(await globeZone(page)).toBeGreaterThanOrEqual(MIN_GLOBE_ZONE);
  });

  test("drags to full, scrolls there, and drags back to half and the dock", async ({ page }) => {
    await openApp(page);
    await sheetSettled(page);
    const vh = page.viewportSize()!.height;

    await dragSheet(page, -vh * 0.5);
    await expect(page.locator("#sheet")).toHaveAttribute("data-detent", "full");
    const body = page.locator("#sheet-body");
    await expect(body).toHaveCSS("overflow-y", "auto");
    const scrolled = await body.evaluate((el) => {
      el.scrollTop = 200;
      return el.scrollHeight > el.clientHeight ? el.scrollTop > 0 : true;
    });
    expect(scrolled).toBe(true);
    await body.evaluate((el) => (el.scrollTop = 0));

    // Log what the page sees during this drag, to explain a failure (CI artifacts aren't always reachable).
    await page.evaluate(() => {
      const log: string[] = [];
      (window as any).__dragLog = log;
      const sheet = document.getElementById("sheet")!;
      const t0 = performance.now();
      for (const type of ["mousedown", "mousemove", "mouseup", "pointercancel", "dragstart", "selectstart", "resize", "scroll"]) {
        window.addEventListener(
          type,
          (e) => {
            const y = (e as MouseEvent).clientY;
            log.push(`${Math.round(performance.now() - t0)}ms ${type}${y !== undefined ? " y=" + Math.round(y) : ""} top=${Math.round(sheet.getBoundingClientRect().top)} detent=${sheet.dataset.detent} tgt=${(e.target as Element)?.className ?? ""}`);
          },
          true,
        );
      }
    });
    await dragSheet(page, vh * 0.3);
    const detent = await page.locator("#sheet").getAttribute("data-detent");
    const dragLog = await page.evaluate(() => ((window as any).__dragLog as string[]).join("\n"));
    expect(detent, `after dragging down ${Math.round(vh * 0.3)} px from full:\n${dragLog}`).toBe("half");
    await expect(body).toHaveCSS("overflow-y", "hidden");

    await dragSheet(page, vh * 0.4);
    await expect(page.locator("#sheet")).toHaveAttribute("data-detent", "dock");
    const sheet = await box(page, "#sheet");
    expect(vh - sheet.top).toBeLessThan(220); // the dock: 174 plus the home bar (A2 4.3, C91), not more
  });

  test("a country card leaves the country visible on the globe", async ({ page }) => {
    await openApp(page);
    const row = page.locator("#sheet-body .rank-list .row[data-cc]").first(); // a country row (a US state row opens a state card)
    const cc = await row.getAttribute("data-cc");
    await row.click();
    await expect(page.locator("body")).toHaveClass(/card-open/);
    await sheetSettled(page);
    await expect(page.locator("#sheet")).toHaveAttribute("data-detent", "half");
    expect(await globeZone(page)).toBeGreaterThanOrEqual(MIN_GLOBE_ZONE);

    // After the fly-to, the selected country's pill sits in the band above the sheet.
    const pill = page.locator(`.pill-selected[data-cc="${cc}"]`);
    await expect(pill).not.toHaveClass(/\b(off|behind)\b/, { timeout: 5_000 });
    await page.waitForTimeout(1200);
    const p = await box(page, `.pill-selected[data-cc="${cc}"]`);
    const sheetTop = (await box(page, "#sheet")).top;
    expect(p.bottom).toBeLessThanOrEqual(sheetTop);
    expect(p.top).toBeGreaterThanOrEqual(0);

    // Close goes back home at half.
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).not.toHaveClass(/card-open/);
    await sheetSettled(page);
    await expect(page.locator("#sheet")).toHaveAttribute("data-detent", "half");
  });

  test("tapping a row is a tap, not a drag", async ({ page }) => {
    await openApp(page);
    await sheetSettled(page);
    const before = (await box(page, "#sheet")).top;
    await page.locator("#sheet-body .rank-list .row").first().tap();
    await expect(page.locator("body")).toHaveClass(/card-open/);
    await sheetSettled(page);
    // Card half height may differ from home; it must still be the half detent, not full or the dock.
    await expect(page.locator("#sheet")).toHaveAttribute("data-detent", "half");
    expect(Math.abs((await box(page, "#sheet")).top - before)).toBeLessThan(page.viewportSize()!.height * 0.4);
  });
});
