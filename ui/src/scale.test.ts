import { describe, expect, it } from "vitest";
import { BANDS, NO_FARE_COLOR, bandFor, cheapCutoff, colorFor, isDeal, withAlpha } from "./scale";

describe("color scale", () => {
  it("puts band edges in the lower band (inclusive)", () => {
    expect(bandFor(300)?.index).toBe(0);
    expect(bandFor(301)?.index).toBe(1);
    expect(bandFor(500)?.index).toBe(1);
    expect(bandFor(800)?.index).toBe(2);
    expect(bandFor(1100)?.index).toBe(3);
    expect(bandFor(1101)?.index).toBe(4);
    expect(bandFor(9999)?.index).toBe(4);
  });
  it("rounds before banding", () => {
    expect(bandFor(300.4)?.index).toBe(0);
    expect(bandFor(300.6)?.index).toBe(1);
  });
  it("greys countries with no fare", () => {
    expect(colorFor(null)).toBe(NO_FARE_COLOR);
    expect(colorFor(undefined)).toBe(NO_FARE_COLOR);
    expect(colorFor(Number.NaN)).toBe(NO_FARE_COLOR);
    expect(colorFor(-5)).toBe(NO_FARE_COLOR);
    expect(colorFor(250)).toBe(BANDS[0].color);
  });
  it("bands are ordered and the last is open-ended", () => {
    for (let i = 1; i < BANDS.length; i++) expect(BANDS[i].max).toBeGreaterThan(BANDS[i - 1].max);
    expect(BANDS[BANDS.length - 1].max).toBe(Infinity);
  });
  it("converts hex to rgba", () => {
    expect(withAlpha("#30D158", 0.5)).toBe("rgba(48,209,88,0.5)");
  });
  it("shows Deal only when the backend sends pctBelowUsual", () => {
    expect(isDeal(34)).toBe(true);
    expect(isDeal(undefined)).toBe(false);
    expect(isDeal(0)).toBe(false);
  });
  it("cheap cutoff is the top of the cheapest 25%", () => {
    expect(cheapCutoff([400, 100, 300, 200])).toBe(100);
    expect(cheapCutoff([100, 200, 300, 400, 500, 600, 700, 800])).toBe(200);
    expect(cheapCutoff([500])).toBe(500);
    expect(cheapCutoff([])).toBeNull();
  });
});
