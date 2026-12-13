// Product rule (Chase, Dec 13): no estimates anywhere. Only real observed fares are shown; a trip that
// can't be fully priced from real fares isn't shown at all. That rules out "Estimate" tags, "~$" prices,
// the open-jaw ½ RT + ½ RT estimate, ground (bus/train/ferry) legs with a guessed price, stitched totals
// built on estimated legs, and options with a missing leg.
// Allowed (Chase, Dec 13): two real observed one-way fares paired into one complete DC trip, shown as
// "2 tickets". The backend still flags these `estimate: true`; the guard accepts them when both legs are
// one-way fares and the total is exactly their sum, so the flag (and any "est." label) is what must go.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, openApp, sheetSettled, test } from "./fixtures";

const API_DIR = fileURLToPath(new URL("../../public/api/", import.meta.url));
const ESTIMATE_STRUCTURES = new Set(["open-jaw-estimate", "rt-a-ground-back", "rt-b-ground-start"]);
/** Text that only appears when an estimate or an unpriced leg is on screen. "Check live" alone is fine. */
const ESTIMATE_TEXT = /\bestimates?\b|\bestimated\b|\best\.|~\$|\bunpriced\b|½ ?RT/i;

function jsonFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? jsonFiles(p) : n.endsWith(".json") ? [p] : [];
  });
}

/** Two real one-way fares paired into a complete trip: allowed under the no-estimates rule. */
function isTwoRealOneWays(o: Record<string, unknown>): boolean {
  if (o.structure !== "two-one-ways" || typeof o.total !== "number") return false;
  const legs = o.legs as { price?: unknown; oneWay?: unknown }[] | undefined;
  if (!Array.isArray(legs) || legs.length !== 2) return false;
  if (!legs.every((l) => typeof l.price === "number" && l.oneWay === true)) return false;
  return Math.abs((legs[0].price as number) + (legs[1].price as number) - o.total) <= 1;
}

/** Every estimate path in the snapshot, as "file: json path (why)". */
function estimatePaths(): string[] {
  const hits: string[] = [];
  const walk = (x: unknown, path: string, file: string) => {
    if (Array.isArray(x)) return x.forEach((v, i) => walk(v, `${path}[${i}]`, file));
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    if (isTwoRealOneWays(o)) return; // "2 tickets": real fares, only mislabelled as an estimate
    if (o.estimate === true) hits.push(`${file}: ${path} (estimate: true)`);
    if (typeof o.structure === "string" && ESTIMATE_STRUCTURES.has(o.structure)) hits.push(`${file}: ${path} (structure ${o.structure})`);
    if ("structure" in o && "total" in o && o.total === null) hits.push(`${file}: ${path} (unpriced option)`);
    if (o.kind === "ground" || (typeof o.mode === "string" && /^(bus|train|ferry)$/.test(o.mode))) hits.push(`${file}: ${path} (ground leg)`);
    for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`, file);
  };
  for (const f of jsonFiles(API_DIR)) walk(JSON.parse(readFileSync(f, "utf8")), "", f.slice(API_DIR.length));
  return hits;
}

test.describe("no estimates", () => {
  test("the snapshot holds only real observed fares", async ({}, info) => {
    test.skip(info.project.name !== "iphone-15-safari", "data check runs once");
    const hits = estimatePaths();
    if (hits.length) {
      info.annotations.push({ type: "estimate paths", description: `${hits.length} found; first: ${hits.slice(0, 5).join(" | ")}` });
      await info.attach("estimate-paths.txt", { body: hits.join("\n"), contentType: "text/plain" });
    }
    expect(hits.length, `estimate paths in public/api (see the estimate-paths.txt attachment)`).toBe(0);
  });

  test("no estimate shows on the list, country cards, two-city trips or the antipode card", async ({ page }) => {
    test.slow(); // opens 8 country cards and their trips
    const seen: string[] = [];
    const check = async (where: string) => {
      const text = (await page.locator("#sheet-body").innerText()) + " " + (await page.locator(".pill").allInnerTexts()).join(" ");
      const m = text.match(ESTIMATE_TEXT);
      if (m) seen.push(`${where}: "${m[0]}"`);
    };
    await openApp(page);
    await check("home list");

    const ccs = await page.locator("#sheet-body .rank-list .row[data-cc]").evaluateAll((els) => els.slice(0, 8).map((e) => (e as HTMLElement).dataset.cc!));
    for (const cc of ccs) {
      await page.evaluate((cc) => (window as any).antipode.openCountry(cc), cc);
      await expect(page.locator("#sheet-body .loading, #sheet-body .skeleton")).toHaveCount(0, { timeout: 15_000 });
      const more = page.locator('#sheet-body [data-action="more"]');
      // At half the card body doesn't scroll, so "More facts" can sit below the fold: press it in the page.
      if (await more.count()) await more.first().evaluate((el) => (el as HTMLElement).click());
      await check(`country ${cc}`);
      const combos = page.locator('#sheet-body [data-action="combo"]');
      if (await combos.count()) {
        await combos.first().evaluate((el) => (el as HTMLElement).click());
        await sheetSettled(page);
        await check(`two-city trip from ${cc}`);
        await page.keyboard.press("Escape");
      }
      await page.keyboard.press("Escape");
      await expect(page.locator("body")).not.toHaveClass(/card-open/);
    }

    await page.locator(".antipode-pin").evaluate((el) => (el as HTMLElement).click());
    await expect(page.locator("body")).toHaveClass(/card-open/);
    await page.waitForTimeout(1500);
    await check("antipode card");

    expect(seen, "estimate text on screen").toEqual([]);
  });
});
