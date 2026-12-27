// @vitest-environment happy-dom
// A3 6.4's readout: hidden until the title is held for a second, and its lines.
import { describe, expect, it, vi } from "vitest";
import { frameLine, pricesLine } from "./readout";

describe("readout", () => {
  it("formats frame times like A3 6.4", () => {
    expect(frameLine(Array(120).fill(16.7), 2000)).toBe("page 60 fps, slowest 5% 17 ms, worst 17 ms");
    expect(frameLine([], 0)).toBe("page 0 fps, slowest 5% 0 ms, worst 0 ms");
  });
  it("shows the snapshot's time", () => {
    expect(pricesLine(new Date(2026, 11, 13, 6, 22).toISOString())).toBe("prices 2026-12-13 06:22");
    expect(pricesLine(null)).toBe("prices unknown");
  });
  it("opens only after a one-second hold on the title, and a tap closes it", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `<header class="top"><h1>Antipode</h1></header>`;
    const h1 = document.querySelector("h1")!;
    h1.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    vi.advanceTimersByTime(500);
    document.dispatchEvent(new Event("pointerup"));
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".readout")).toBeNull();
    h1.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    vi.advanceTimersByTime(1000);
    const box = document.querySelector<HTMLElement>(".readout")!;
    expect(box.textContent).toMatch(/^page \d+ fps/);
    expect(box.textContent).toMatch(/keyboard shift \d+/);
    box.click();
    expect(document.querySelector(".readout")).toBeNull();
    vi.useRealTimers();
  });
});
