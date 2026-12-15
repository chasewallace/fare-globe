// Budget dial: slider ends, the budget in effect, the histogram, labels, live relight and saved value.
import { describe, expect, it } from "vitest";
import { FLAGS } from "../../../src/flags";
import { binsFor, BUDGET_KEY, updateDial, dialFor, dialHtml, effective, labelFor, loadBudget, saveBudget, within } from "./index";

const prices = [238, 252, 401, 460, 512, 790, 1214, 2301];

describe("budget dial", () => {
  it("ends on the step around the cheapest and dearest fare", () => {
    expect(dialFor(prices)).toEqual({ min: 225, max: 2325 });
    expect(dialFor([300, 400])).toBeNull();
    expect(dialFor([300, 300, 300])).toBeNull();
  });

  it("treats the top of the dial as no limit and clamps to the bottom", () => {
    const d = dialFor(prices)!;
    expect(effective(null, d)).toBeNull();
    expect(effective(2325, d)).toBeNull();
    expect(effective(5000, d)).toBeNull();
    expect(effective(600, d)).toBe(600);
    expect(effective(100, d)).toBe(225);
    expect(effective(600, null)).toBeNull();
    expect(within(600, 600)).toBe(true);
    expect(within(601, 600)).toBe(false);
    expect(within(9999, null)).toBe(true);
    expect(within(null, 600)).toBe(false);
  });

  it("bins every price", () => {
    const bins = binsFor(prices, dialFor(prices)!);
    expect(bins.length).toBe(24);
    expect(bins.reduce((n, b) => n + b.count, 0)).toBe(prices.length);
    expect(bins[0].count).toBe(2);
    expect(bins.at(-1)!.count).toBe(1);
  });

  it("labels", () => {
    expect(labelFor(null, 8, 8)).toBe("Any price · 8 countries");
    expect(labelFor(500, 4, 8)).toBe("Up to $500 · 4 of 8");
  });

  it("markup: slider, lit bars and a clear button only with a limit", () => {
    const any = dialHtml(prices, null, () => "#123456");
    expect(any).toContain('min="225" max="2325" step="25" value="2325"');
    expect(any).not.toContain("budget-clear");
    expect((any.match(/class="bd-bar on"/g) ?? []).length).toBe((any.match(/class="bd-bar/g) ?? []).length);
    const lim = dialHtml(prices, 500, () => "#123456");
    expect(lim).toContain('value="500"');
    expect(lim).toContain("Up to $500 · 4 of 8");
    expect(lim).toContain('data-action="budget-clear"');
    expect(lim).toMatch(/class="bd-bar" data-lo/);
    expect(dialHtml([100, 200], null, () => "#000")).toBe("");
  });

  it("relights in place while dragging", () => {
    const cls = () => {
      const set = new Set<string>(["bd-bar", "on"]);
      return { set, toggle: (c: string, on: boolean) => void (on ? set.add(c) : set.delete(c)) };
    };
    const bars = [225, 500, 1000, 2000].map((lo) => ({ dataset: { lo: String(lo) }, classList: cls() }));
    const label = { textContent: "" };
    const range = { attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } };
    const root = {
      dataset: { min: "225", max: "2325" },
      querySelectorAll: () => bars,
      querySelector: (q: string) => (q === ".bd-label" ? label : range),
    } as unknown as HTMLElement;
    expect(updateDial(root, prices, 600)).toBe(600);
    expect(bars.map((b) => b.classList.set.has("on"))).toEqual([true, true, false, false]);
    expect(label.textContent).toBe("Up to $600 · 5 of 8");
    expect(range.attrs["aria-valuetext"]).toBe("Up to $600");
    expect(updateDial(root, prices, 2325)).toBeNull();
    expect(label.textContent).toBe("Any price · 8 countries");
  });

  it("remembers the budget on the device", () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadBudget(s)).toBeNull();
    saveBudget(s, 650);
    expect(m.get(BUDGET_KEY)).toBe("650");
    expect(loadBudget(s)).toBe(650);
    m.set(BUDGET_KEY, "-3");
    expect(loadBudget(s)).toBeNull();
    m.set(BUDGET_KEY, "{");
    expect(loadBudget(s)).toBeNull();
    expect(loadBudget(null)).toBeNull();
  });

  it("is on by default", () => {
    expect(FLAGS.budget).toBe(true);
  });
});
