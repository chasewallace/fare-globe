// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sheet } from "./sheet";
import { cardHeader } from "./views";
import { stateHtml } from "./state-views";

function makeSheet() {
  const el = document.createElement("div");
  const body = document.createElement("div");
  const content = document.createElement("p");
  body.append(content);
  el.append(body);
  document.body.replaceChildren(el);
  return { sheet: new Sheet(el, body), el, content };
}

/** A mouse drag runs the same Sheet code as a finger (onStart / onMove / onEnd). */
function drag(target: HTMLElement, fromY: number, toY: number) {
  const now = vi.spyOn(performance, "now");
  let t = 1000;
  now.mockImplementation(() => t);
  target.dispatchEvent(new MouseEvent("mousedown", { clientY: fromY, bubbles: true }));
  for (let y = fromY; y <= toY; y += 40) {
    t += 16;
    window.dispatchEvent(new MouseEvent("mousemove", { clientY: y }));
  }
  t += 16;
  window.dispatchEvent(new MouseEvent("mousemove", { clientY: toY }));
  window.dispatchEvent(new MouseEvent("mouseup", { clientY: toY }));
  now.mockRestore();
}

afterEach(() => vi.restoreAllMocks());

describe("destination card dismissal (iPhone Safari)", () => {
  it("a swipe down to the peek hands over to the guard instead of leaving a sliver", () => {
    const { sheet, el, content } = makeSheet();
    sheet.snap("half", false);
    let closed = 0;
    sheet.onCollapse(() => {
      closed++;
      sheet.snap("half", false); // main.ts: closeCard() puts the home list back at half
      return true;
    });
    drag(content, 300, window.innerHeight - 4);
    expect(closed).toBe(1);
    expect(sheet.detent).toBe("half");
    expect(el.dataset.detent).toBe("half");
  });

  it("with no card open (guard says no), the home sheet still goes down to the dock", () => {
    const { sheet, content } = makeSheet();
    sheet.snap("half", false);
    const guard = vi.fn(() => false);
    sheet.onCollapse(guard);
    drag(content, 300, window.innerHeight - 4);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(sheet.detent).toBe("dock");
  });

  it("every path to the dock goes through the guard, not just a drag", () => {
    const { sheet } = makeSheet();
    sheet.snap("half", false);
    sheet.onCollapse(() => true);
    sheet.snap("dock", false);
    expect(sheet.detent).toBe("half");
    sheet.snap("collapsed", false); // the Release 1 name still works
    expect(sheet.detent).toBe("half");
    sheet.snap("full", false);
    expect(sheet.detent).toBe("full"); // other detents are untouched
  });

  it("the card header has a labelled Close button at the top that goes back to the list", () => {
    const head = document.createElement("div");
    head.innerHTML = cardHeader("Argentina", "South America", "AR");
    const btn = head.querySelector<HTMLButtonElement>("header.card-head > button.card-close")!;
    expect(btn).toBeTruthy();
    expect(btn.dataset.action).toBe("close");
    expect(btn.textContent).toContain("Close");
    expect(btn.getAttribute("aria-label")).toMatch(/back to the list/i);
    // the state card uses the same header
    const st = document.createElement("div");
    st.innerHTML = stateHtml({ st: "TX", doc: null, shown: null, filter: null, loading: false });
    expect(st.querySelector('button.card-close[data-action="close"]')).toBeTruthy();
  });
});
