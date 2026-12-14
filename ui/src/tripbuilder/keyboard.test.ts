import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { keepFieldVisible } from "./keyboard";

function fakeWindow(fieldBottom: number, inside = true) {
  const listeners: (() => void)[] = [];
  const scrolled: unknown[] = [];
  const field = { tagName: "TEXTAREA", getBoundingClientRect: () => ({ bottom: fieldBottom }), scrollIntoView: (o: unknown) => scrolled.push(o) };
  const root = { contains: (el: unknown) => inside && el === field } as unknown as HTMLElement;
  const vv = { height: 400, offsetTop: 0, addEventListener: (_: string, f: () => void) => listeners.push(f), removeEventListener: () => listeners.pop() };
  const win = {
    visualViewport: vv,
    document: { activeElement: field },
    requestAnimationFrame: (f: () => void) => (f(), 1),
    cancelAnimationFrame: () => {},
  } as unknown as Window & typeof globalThis;
  return { win, root, listeners, scrolled };
}

describe("planner on iPhone: the keyboard", () => {
  it("scrolls the focused field back into view when the keyboard covers it", () => {
    const f = fakeWindow(700);
    keepFieldVisible(f.root, f.win);
    f.listeners[0]();
    expect(f.scrolled).toEqual([{ block: "nearest" }]);
  });

  it("leaves the page alone when the field is visible or outside the planner", () => {
    const visible = fakeWindow(300);
    keepFieldVisible(visible.root, visible.win);
    visible.listeners[0]();
    expect(visible.scrolled).toEqual([]);
    const outside = fakeWindow(700, false);
    keepFieldVisible(outside.root, outside.win);
    outside.listeners[0]();
    expect(outside.scrolled).toEqual([]);
  });

  it("does nothing without a visual viewport", () => {
    expect(() => keepFieldVisible({} as HTMLElement, undefined)()).not.toThrow();
  });
});

describe("planner on iPhone: the stylesheet", () => {
  const css = readFileSync(new URL("./tripbuilder.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("has no font shorthand with inherit as the family, which browsers drop whole", () => {
    expect(css).not.toMatch(/font:\s*[^;]*\d+px[^;]*\binherit\s*;/);
  });
  it("gives text fields at least 16px type, so iOS doesn't zoom when one is focused", () => {
    for (const sel of [".tb-field", ".tb-pinput"]) {
      const block = css.slice(css.indexOf(`${sel} {`) === -1 ? css.indexOf(`${sel},`) : css.indexOf(`${sel} {`));
      const size = Number(/font-size:\s*(\d+)px/.exec(block.slice(0, block.indexOf("}")))?.[1]);
      expect(size, sel).toBeGreaterThanOrEqual(16);
    }
  });
});
