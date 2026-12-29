import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DARK_LINES,
  MAP_STYLES,
  STYLE_KEY,
  TINT_KEY,
  fillFor,
  gameFill,
  lookFor,
  outlineFor,
  readMapStyle,
  readPriceTint,
  saveMapStyle,
  savePriceTint,
  textureUrl,
  thumbUrl,
} from "./map-style";
import { withAlpha } from "./scale";

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}
const throwing = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
};

describe("map style choice", () => {
  it("defaults to Prices with price colors off on the other styles", () => {
    expect(readMapStyle(memStore())).toBe("prices");
    expect(readMapStyle(null)).toBe("prices");
    expect(readPriceTint(memStore())).toBe(false);
  });
  it("remembers the style and the price-colors switch per device", () => {
    const s = memStore();
    saveMapStyle(s, "satellite");
    savePriceTint(s, true);
    expect(s.m.get(STYLE_KEY)).toBe("satellite");
    expect(readMapStyle(s)).toBe("satellite");
    expect(readPriceTint(s)).toBe(true);
    savePriceTint(s, false);
    expect(s.m.get(TINT_KEY)).toBe("0");
    expect(readPriceTint(s)).toBe(false);
  });
  it("ignores a stored value it doesn't know, and storage that throws", () => {
    const s = memStore();
    s.setItem(STYLE_KEY, "terrain");
    expect(readMapStyle(s)).toBe("prices");
    expect(readMapStyle(throwing)).toBe("prices");
    expect(readPriceTint(throwing)).toBe(false);
    expect(() => saveMapStyle(throwing, "calm")).not.toThrow();
    expect(() => savePriceTint(throwing, true)).not.toThrow();
  });
  it("lists the three styles in order", () => {
    expect(MAP_STYLES.map((m) => m.id)).toEqual(["prices", "satellite", "calm"]);
  });
});

describe("map style look", () => {
  it("Prices is the dark base with full fare colors and the original lines", () => {
    const l = lookFor("prices", false);
    expect(l.colors).toBe(true); // the switch doesn't apply to Prices
    expect(l.alpha).toBe(1);
    expect(l.paint).toBe(DARK_LINES);
    expect(fillFor(l, "#30D158", 0.58)).toBe(withAlpha("#30D158", 0.58));
  });
  it("Satellite and Calm hide fare colors unless the switch is on", () => {
    for (const s of ["satellite", "calm"] as const) {
      expect(fillFor(lookFor(s, false), "#30D158", 0.58)).toBeNull();
      expect(fillFor(lookFor(s, true), "#30D158", 0.58)).not.toBeNull();
    }
  });
  it("lets the imagery show through the colors on Satellite (.58 → .44)", () => {
    expect(fillFor(lookFor("satellite", true), "#30D158", 0.58)).toBe(withAlpha("#30D158", 0.58 * 0.76));
  });
  it("drops the 'seen over a week ago' outline with the colors, keeps the selected one", () => {
    const off = lookFor("calm", false);
    expect(outlineFor(off, "old")).toBeNull();
    expect(outlineFor(off, "selected")).toBe("selected");
    expect(outlineFor(off, "cheap")).toBe("cheap");
    expect(outlineFor(lookFor("prices", false), "old")).toBe("old");
  });
  it("draws dark lines and blue routes on the pale Calm globe", () => {
    const c = lookFor("calm", false);
    expect(c.paint.border).not.toBe(DARK_LINES.border);
    expect(c.paint.hatch).not.toBe(DARK_LINES.hatch);
    expect(c.arc).not.toBe(lookFor("prices", false).arc);
    expect(lookFor("satellite", false).paint.coast).toBeNull(); // the imagery has its own coasts
  });
  it("tints Landfall's land only on the dark base", () => {
    expect(gameFill(lookFor("prices", false))).not.toBeNull();
    expect(gameFill(lookFor("satellite", false))).toBeNull();
  });
});

describe("map style files", () => {
  const design = join(__dirname, "..", "..", "design");
  it("points each style at its texture and thumbnail", () => {
    expect(textureUrl("prices", 2048)).toBe("/generated/textures/standard-2048.jpg");
    expect(textureUrl("satellite", 4096)).toBe("/generated/textures/satellite-4096.jpg");
    expect(textureUrl("calm", 2048)).toBe("/generated/textures/calm-2048.jpg");
    expect(thumbUrl("calm")).toBe("/generated/textures/thumb-calm.jpg");
  });
  it("has every texture committed, small enough for a phone", () => {
    for (const { id } of MAP_STYLES) {
      for (const size of [2048, 4096] as const) {
        const f = join(design, textureUrl(id, size).split("/").pop()!);
        expect(existsSync(f), f).toBe(true);
        expect(statSync(f).size).toBeLessThan(size === 2048 ? 450_000 : 1_300_000);
      }
      const t = join(design, thumbUrl(id).split("/").pop()!);
      expect(existsSync(t), t).toBe(true);
      expect(statSync(t).size).toBeLessThan(20_000);
    }
  });
});

describe("Release 2 styles (C82)", () => {
  it("are Globe and Satellite, reading Release 1's saved names", async () => {
    const { GLOBE_STYLES, readGlobeStyle, saveGlobeStyle, STYLE_KEY } = await import("./map-style");
    expect(GLOBE_STYLES.map((s) => s.label)).toEqual(["Globe", "Satellite"]);
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(readGlobeStyle(store)).toBe("globe");
    m.set(STYLE_KEY, "satellite");
    expect(readGlobeStyle(store)).toBe("satellite");
    m.set(STYLE_KEY, "calm");
    expect(readGlobeStyle(store)).toBe("globe");
    saveGlobeStyle(store, "satellite");
    expect(m.get(STYLE_KEY)).toBe("satellite");
  });
});
