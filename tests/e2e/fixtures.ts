// Shared setup for the iPhone e2e suite (Playwright WebKit). See README.md for what this can and can't prove.
import { readFileSync } from "node:fs";
import { test as base, expect, type Page } from "@playwright/test";

/** The app runs an hour after its own snapshot, whatever today is. Only Date moves: page.clock would also stop the globe. */
const built = JSON.parse(readFileSync(new URL("../../public/api/globe.json", import.meta.url), "utf8")).generatedAt as string;
const SHIFT = Date.parse(built) + 3_600_000 - Date.now();
function shiftDate(ms: number) {
  const Real = Date;
  class Shifted extends Real {
    constructor(...a: unknown[]) {
      if (a.length) super(...(a as [number]));
      else super(Shifted.now());
    }
    static now() {
      return Real.now() + ms;
    }
  }
  globalThis.Date = Shifted as DateConstructor;
}

export interface SafeArea {
  top: number;
  bottom: number;
}

export interface Options {
  /** Emulate the home-screen app: display-mode standalone, navigator.standalone and these safe-area insets. */
  standalone: SafeArea | null;
  /** Policy reports a test expects, as regex sources. Default none: any other report fails the test. */
  policyAllow: string[];
}

/**
 * Playwright can't put WebKit in real standalone mode or give it a notch, so this fakes what the app reads:
 * matchMedia("(display-mode: standalone)"), navigator.standalone, and the env(safe-area-inset-*) values
 * that main.ts measures through a probe element (it reads them back with getComputedStyle).
 */
function emulateStandalone(inset: SafeArea) {
  Object.defineProperty(navigator, "standalone", { get: () => true, configurable: true });
  const mm = window.matchMedia.bind(window);
  window.matchMedia = (q: string) =>
    /display-mode:\s*standalone/.test(q)
      ? ({
          matches: true,
          media: q,
          onchange: null,
          addListener() {},
          removeListener() {},
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent: () => false,
        } as MediaQueryList)
      : mm(q);
  const gcs = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
    const cs = gcs(el, pseudo);
    if (!(el instanceof HTMLElement) || !el.style.cssText.includes("safe-area-inset")) return cs;
    return new Proxy(cs, {
      get(t, k) {
        if (k === "paddingTop") return `${inset.top}px`;
        if (k === "paddingBottom") return `${inset.bottom}px`;
        const v = Reflect.get(t, k);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
  }) as typeof window.getComputedStyle;
}

/** Every policy report the page raises reaches the console, in WebKit and in Chromium alike. */
function reportPolicy() {
  document.addEventListener("securitypolicyviolation", (e) =>
    console.error(`[csp] ${e.violatedDirective} blocked ${e.blockedURI || "inline"} at ${e.sourceFile || "?"}:${e.lineNumber || 0}`),
  );
}
const POLICY = /^\[csp\]|Content Security Policy|Refused to (load|execute|apply|connect|create|frame)/i;

export const test = base.extend<Options>({
  standalone: [null, { option: true }],
  policyAllow: [[], { option: true }],
  page: async ({ page, standalone, policyAllow }, use) => {
    // Audit 4 P0.12: the suite runs with vercel.json's headers on, and any policy report fails the test.
    const reports: string[] = [];
    page.on("console", (m) => {
      if (POLICY.test(m.text()) && !policyAllow.some((a) => new RegExp(a).test(m.text()))) reports.push(m.text());
    });
    await page.addInitScript(reportPolicy);
    await page.addInitScript(shiftDate, SHIFT);
    if (standalone) await page.addInitScript(emulateStandalone, standalone);
    await use(page);
    expect(reports, "Content-Security-Policy reports").toEqual([]);
  },
});
export { expect };

/** The safe-area insets the current project emulates (0/0 in a Safari tab). */
export function insets(standalone: SafeArea | null): SafeArea {
  return standalone ?? { top: 0, bottom: 0 };
}

/** Open the app on the committed snapshot and wait for the map texture and the fare list. */
export async function openApp(page: Page, query = "") {
  await page.goto(`/${query}`);
  await expect(page.locator("#splash")).toHaveClass(/gone/, { timeout: 30_000 });
  await expect(page.locator("#sheet-body .rank-list .row").first()).toBeVisible({ timeout: 30_000 });
}

/** Open the app at an address that never shows the fare list (Landfall's deep link): wait for the splash only. */
export async function openAt(page: Page, query: string) {
  await page.goto(`/${query}`);
  await expect(page.locator("#splash")).toHaveClass(/gone/, { timeout: 30_000 });
}

/** True when the page could create a WebGL context (headless WebKit on some Linux boxes can't). */
export async function hasWebGL(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  });
}

export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
  height: number;
}

export async function box(page: Page, selector: string): Promise<Box> {
  return page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
  });
}

/** Wait until the bottom sheet's spring animation has settled. Compares the sheet's position across two
 * animation frames rather than across wall-clock time, so it also holds when CI renders at a few fps. */
export async function sheetSettled(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<boolean>((resolve) => {
              const el = document.getElementById("sheet")!;
              const t0 = el.getBoundingClientRect().top;
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve(Math.abs(el.getBoundingClientRect().top - t0) < 0.5)),
              );
            }),
        ),
      { intervals: [50, 100, 200], timeout: 20_000 },
    )
    .toBe(true);
}

/** Drag the sheet by its grabber (the mouse path runs the same code as touch: Sheet.onStart/onMove/onEnd).
 * Moves in small timed steps, then holds still before letting go, so the release velocity is about zero
 * and the sheet snaps to the detent nearest where the finger stopped, however slowly the page renders. */
export async function dragSheet(page: Page, dy: number) {
  await sheetSettled(page);
  const g = await box(page, ".grabber");
  const x = (g.left + g.right) / 2;
  const y = (g.top + g.bottom) / 2;
  // A finger on the grabber has to land on the sheet, not on something drawn over it.
  const hit = await page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      if (!el || el.closest("#sheet")) return null;
      const chain: string[] = [];
      for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
        const cs = getComputedStyle(e);
        chain.push(`${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}${e.classList.length ? "." + [...e.classList].join(".") : ""} (z ${cs.zIndex}, ${cs.position})`);
      }
      return chain.join(" < ");
    },
    [x, y] as const,
  );
  expect(hit, `grabber at ${Math.round(x)},${Math.round(y)} is covered by ${hit}`).toBeNull();
  // A mouse drag (not a finger) leaves a text selection behind; pressing on selected text starts a native
  // text drag that swallows the mouse moves. Clear it, as a fresh touch would.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.mouse.move(x, y);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x, y + (dy * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(150);
  await page.mouse.move(x, y + dy + 0.5); // a last move after the pause: release velocity ~0
  await page.mouse.up();
  await sheetSettled(page);
}

/** Visible band of globe between the header and the top of the sheet, as GlobeView.setSheetTop() sees it. */
export async function globeZone(page: Page): Promise<number> {
  const sheetTop = (await box(page, "#sheet")).top;
  const sat = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sat")) || 0);
  return sheetTop - (Math.max(sat, 20) + 40);
}

/** rAF-driven frame stats over `ms`, measured inside the page. Indicative only: no real iPhone GPU here. */
export async function frameStats(page: Page, ms: number) {
  return page.evaluate(
    (ms) =>
      new Promise<{ fps: number; p95: number; longFrames: number; frames: number }>((resolve) => {
        const times: number[] = [];
        let last = performance.now();
        const start = last;
        const tick = (now: number) => {
          times.push(now - last);
          last = now;
          if (now - start < ms) requestAnimationFrame(tick);
          else {
            const sorted = [...times].sort((a, b) => a - b);
            resolve({
              frames: times.length,
              fps: Math.round((times.length / ((now - start) / 1000)) * 10) / 10,
              p95: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 10) / 10,
              longFrames: times.filter((t) => t > 50).length,
            });
          }
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );
}

/** Render one frame and sample the centre of the globe canvas: the globe is drawn and textured, not black. */
export async function globePixels(page: Page) {
  return page.evaluate(() => {
    const ap = (window as any).antipode;
    const g = ap.globe().g;
    const renderer = g.renderer();
    renderer.render(g.scene(), g.camera());
    const gl = renderer.getContext() as WebGLRenderingContext;
    if (gl.isContextLost()) return { lost: true, lit: 0, distinct: 0 };
    // The globe is shifted up to sit above the sheet, so sample around its projected centre, not the canvas
    // centre. Sample a wide square on the disc (a small patch can be all ocean, one flat colour).
    const pov = g.pointOfView();
    const c = g.getScreenCoords(pov.lat, pov.lng, 0);
    const scale = gl.drawingBufferWidth / window.innerWidth;
    const n = Math.round(120 * scale);
    const x = Math.max(0, Math.round(c.x * scale - n / 2));
    const y = Math.max(0, Math.round((window.innerHeight - c.y) * scale - n / 2)); // GL rows start at the bottom
    const px = new Uint8Array(n * n * 4);
    gl.readPixels(x, y, n, n, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let lit = 0;
    const seen = new Set<number>();
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] + px[i + 1] + px[i + 2] > 30) lit++;
      seen.add(((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4));
    }
    return { lost: false, lit: lit / (n * n), distinct: seen.size };
  });
}
