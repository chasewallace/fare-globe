import { describe, expect, it } from "vitest";
import { halfDetentHeight } from "./sheet";

// full = innerHeight - max(safe top, 20) - 8, as in Sheet.fullHeight()
const full = (h: number, sat: number) => h - Math.max(sat, 20) - 8;
// top of the globe zone: max(safe top, 20) + 40, as in GlobeView.setSheetTop()
const zone = (h: number, sat: number, sab: number, card: number) => h - halfDetentHeight(h, full(h, sat), card, sab) - (Math.max(sat, 20) + 40);

describe("halfDetentHeight", () => {
  it("leaves the iPhone 15 home-screen app as designed", () => {
    expect(halfDetentHeight(852, full(852, 59), 496, 34)).toBe(530);
    expect(halfDetentHeight(852, full(852, 59), 400, 34)).toBe(434);
  });
  it("keeps at least ~140 px of globe above a country card on short iPhone screens", () => {
    for (const [h, sat, sab] of [
      [667, 20, 0], // iPhone SE (3rd gen), home screen
      [548, 0, 0], // iPhone SE in a Safari tab
      [659, 0, 0], // iPhone 15 in a Safari tab
      [568, 20, 0], // iPhone SE (1st gen)
    ]) {
      expect(zone(h, sat, sab, 496)).toBeGreaterThanOrEqual(140);
    }
  });
});
