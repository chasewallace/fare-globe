// @vitest-environment happy-dom
// The sheet's four stops and its gestures (Audit 4 C91 to C104).
import { afterEach, describe, expect, it } from "vitest";
import { landing, rubber, Sheet, stopHeights, RUBBER_MAX } from "./sheet";

describe("stop heights (A2 4.3)", () => {
  it("match A2's table on a 17 Pro Max, 15 Pro and SE", () => {
    const r = (vh: number, top: number, bottom: number) =>
      Object.fromEntries(Object.entries(stopHeights(vh, { top, bottom })).map(([k, v]) => [k, Math.round(v)]));
    expect(r(956, 62, 34)).toEqual({ dock: 208, peek: 402, half: 593, full: 822 });
    expect(r(852, 59, 34)).toEqual({ dock: 208, peek: 358, half: 528, full: 730 });
    expect(r(667, 20, 0)).toEqual({ dock: 182, peek: 286, half: 414, full: 595 });
  });
  it("never puts a stop above full", () => {
    const h = stopHeights(320, { top: 20, bottom: 0 });
    for (const v of Object.values(h)) expect(v).toBeLessThanOrEqual(h.full);
  });
});

describe("where a release lands (C100)", () => {
  const pos = { full: 0, half: 300, peek: 450, dock: 600 };
  it("goes to the stop nearest 0.18 s ahead", () => {
    expect(landing(pos, 310, 0, "half")).toBe("half");
    expect(landing(pos, 420, 0, "half")).toBe("peek");
    expect(landing(pos, 320, -1000, "half")).toBe("full"); // 320 - 180 = 140: nearer full than half
  });
  it("a flick over 600 that would land back where it started goes one stop further", () => {
    expect(landing(pos, 310, -650, "half")).toBe("full");
    expect(landing(pos, 290, 650, "half")).toBe("peek");
    expect(landing(pos, 310, -500, "half")).toBe("half"); // slower: stays
    expect(landing(pos, 5, -900, "full")).toBe("full"); // nothing above full
  });
});

describe("rubber band (C101)", () => {
  it("starts at 0.55 of the travel and never reaches 24", () => {
    expect(rubber(0)).toBe(0);
    expect(rubber(1)).toBeGreaterThan(0.5);
    expect(rubber(1)).toBeLessThan(0.56);
    expect(rubber(10_000)).toBeLessThan(RUBBER_MAX);
    expect(rubber(10_000)).toBeGreaterThan(RUBBER_MAX - 1);
  });
});

// ---- gestures, as plain events (the same shape gate.spec.ts sends) --------------------------------

function makeSheet() {
  const el = document.createElement("section");
  const grab = document.createElement("div");
  grab.className = "grabber";
  const body = document.createElement("div");
  const strip = document.createElement("div");
  const chip = document.createElement("button");
  strip.style.overflowX = "auto";
  Object.defineProperty(strip, "scrollWidth", { get: () => 900 });
  Object.defineProperty(strip, "clientWidth", { get: () => 375 });
  strip.append(chip);
  const row = document.createElement("p");
  body.append(strip, row);
  el.append(grab, body);
  document.body.replaceChildren(el);
  const sheet = new Sheet(el, body);
  sheet.snap("half", false);
  return { sheet, el, grab, body, chip, row };
}

let stamp = 1000;
type Pt = [number, number];
/** One touch sequence. `other` is a second finger elsewhere (on the globe) that moves too. */
function fingers(target: Element, steps: { me: Pt; other?: Pt }[], end = true) {
  let blocked = 0;
  steps.forEach((s, i) => {
    stamp += 16;
    const t = (id: number, [clientX, clientY]: Pt) => ({ identifier: id, clientX, clientY, target });
    const mine = t(2, s.me);
    const all = s.other ? [t(1, s.other), mine] : [mine];
    const e = Object.assign(new Event(i ? "touchmove" : "touchstart", { bubbles: true, cancelable: true }), {
      touches: all,
      changedTouches: i ? all : [mine],
    });
    Object.defineProperty(e, "timeStamp", { value: stamp });
    target.dispatchEvent(e);
    if (i && e.defaultPrevented) blocked++;
  });
  if (end) {
    stamp += 200; // held still before lifting
    const last = steps[steps.length - 1].me;
    const e = Object.assign(new Event("touchend", { bubbles: true, cancelable: true }), {
      changedTouches: [{ identifier: 2, clientX: last[0], clientY: last[1], target }],
    });
    Object.defineProperty(e, "timeStamp", { value: stamp });
    target.dispatchEvent(e);
  }
  return blocked;
}
const transformY = (el: HTMLElement) => parseFloat(/translate3d\(0(?:px)?, (-?[\d.]+)px/.exec(el.style.transform)?.[1] ?? "NaN");

afterEach(() => document.documentElement.style.removeProperty("--sheet-top"));

describe("gestures", () => {
  it("a sideways swipe on the month strip, drifting 30 down, never moves the sheet or blocks the scroll", () => {
    const { el, chip } = makeSheet();
    const y0 = transformY(el);
    const swipe = Array.from({ length: 13 }, (_, i) => ({ me: [300 - i * 12.5, 500 + i * 2.5] as Pt }));
    expect(fingers(chip, swipe, false)).toBe(0);
    expect(transformY(el)).toBe(y0);
  });

  it("follows its own finger when another is on the globe", () => {
    const { el, row } = makeSheet();
    const y0 = transformY(el);
    const pinch = Array.from({ length: 13 }, (_, i) => ({ me: [200, 560 + i * 3] as Pt, other: [200, 380 - i * 14] as Pt }));
    fingers(row, pinch, false);
    expect(transformY(el) - y0).toBeGreaterThan(20);
  });

  it("a tap on the grabber raises the sheet one stop", () => {
    const { sheet, grab } = makeSheet();
    sheet.snap("dock", false);
    fingers(grab, [{ me: [100, 600] }]);
    expect(sheet.detent).toBe("peek");
  });

  it("past full it gives less than 24", () => {
    const { sheet, el, grab } = makeSheet();
    sheet.snap("full", false);
    fingers(grab, Array.from({ length: 20 }, (_, i) => ({ me: [100, 400 - i * 40] as Pt })), false);
    expect(transformY(el)).toBeGreaterThan(-RUBBER_MAX);
    expect(transformY(el)).toBeLessThan(0);
  });

  it("dragging a half-open sheet up grows it to full first, then the same finger scrolls (C98)", () => {
    const { sheet, el, body, row } = makeSheet();
    let top = 0;
    Object.defineProperty(body, "scrollHeight", { get: () => 3000 });
    Object.defineProperty(body, "clientHeight", { get: () => 500 });
    Object.defineProperty(body, "scrollTop", { get: () => top, set: (v) => (top = v) });
    const y0 = transformY(el);
    fingers(row, Array.from({ length: 40 }, (_, i) => ({ me: [100, 900 - i * 20] as Pt })), false);
    expect(sheet.detent).toBe("full");
    expect(transformY(el)).toBe(0);
    expect(top).toBeGreaterThan(0);
    expect(top).toBeLessThanOrEqual(39 * 20 - 6 - y0 + 1);
  });

  it("calls preventDefault only when the event can be cancelled", () => {
    const { row } = makeSheet();
    const t = (y: number) => ({ identifier: 7, clientX: 100, clientY: y, target: row });
    row.dispatchEvent(Object.assign(new Event("touchstart", { bubbles: true }), { touches: [t(500)], changedTouches: [t(500)] }));
    const move = Object.assign(new Event("touchmove", { bubbles: true, cancelable: false }), { touches: [t(560)], changedTouches: [t(560)] });
    expect(() => row.dispatchEvent(move)).not.toThrow();
    expect(move.defaultPrevented).toBe(false);
  });

  it("writes --sheet-top for the CSS", () => {
    const { sheet } = makeSheet();
    sheet.snap("peek", false);
    const v = document.documentElement.style.getPropertyValue("--sheet-top");
    expect(v).toBe(`${Math.round(window.innerHeight - sheet.heightOf("peek"))}px`);
  });
});
