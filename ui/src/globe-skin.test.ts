// Audit 4 C72: every route colour is solid and at least 3:1 on every ocean and land tone, in both themes.
import { describe, expect, it } from "vitest";
import { contrast, SKINS } from "./globe-skin";

describe("globe colours", () => {
  for (const [theme, s] of Object.entries(SKINS)) {
    const tones = [s.oceanShallow, s.oceanMid, s.oceanDeep, s.landLow, s.landHigh];
    it(`${theme}: routes are at least 3:1 on every ocean and land tone`, () => {
      for (const arc of [s.arc, s.arcActive, s.arcRare]) {
        expect(arc).toMatch(/^#[0-9A-F]{6}$/i); // solid: no alpha (C72, C73)
        for (const t of tones) expect(contrast(arc, t), `${arc} on ${t}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
  it("uses Audit 4's six route colours and Flight Deck's #05070B", () => {
    expect([SKINS.atlantic.arc, SKINS.atlantic.arcActive, SKINS.atlantic.arcRare]).toEqual(["#AA8542", "#DDA84B", "#E5674F"]);
    expect([SKINS["flight-deck"].arc, SKINS["flight-deck"].arcActive, SKINS["flight-deck"].arcRare]).toEqual(["#0A7BED", "#4DA3FF", "#F5A623"]);
    expect(SKINS["flight-deck"].canvas).toBe("#05070B");
  });
});
