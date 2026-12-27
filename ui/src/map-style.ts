// Globe map styles (Dec 15): Prices (the dark base with the red-to-green fare colors), Satellite (NASA Blue
// Marble) and Calm (a quiet paper globe). Satellite and Calm hide the fare colors by default; the
// "Price colors" switch lays them back over either one. Both choices are kept per device in localStorage.
// Pills, tap-for-price, the visited hatch, US states and the selected outline work the same in every style.

import { withAlpha } from "./scale";

export type MapStyle = "prices" | "satellite" | "calm";

export const MAP_STYLES: { id: MapStyle; label: string }[] = [
  { id: "prices", label: "Prices" },
  { id: "satellite", label: "Satellite" },
  { id: "calm", label: "Calm" },
];

export const STYLE_KEY = "fareGlobe.mapStyle";
export const TINT_KEY = "fareGlobe.priceColors";

type Store = Pick<Storage, "getItem" | "setItem"> | null;

const isStyle = (x: unknown): x is MapStyle => x === "prices" || x === "satellite" || x === "calm";

export function readMapStyle(store: Store): MapStyle {
  try {
    const v = store?.getItem(STYLE_KEY);
    return isStyle(v) ? v : "prices";
  } catch {
    return "prices";
  }
}

export function saveMapStyle(store: Store, s: MapStyle) {
  try {
    store?.setItem(STYLE_KEY, s);
  } catch {
    /* private mode: kept for this session only */
  }
}

/** "Price colors" over Satellite or Calm. Off unless turned on. */
export function readPriceTint(store: Store): boolean {
  try {
    return store?.getItem(TINT_KEY) === "1";
  } catch {
    return false;
  }
}

export function savePriceTint(store: Store, on: boolean) {
  try {
    store?.setItem(TINT_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/** The base texture for a style, at 2048 or 4096 wide (equirectangular, baked by design/bake-styles.py). */
export function textureUrl(style: MapStyle, size: 2048 | 4096): string {
  const name = style === "prices" ? "standard" : style;
  return `/generated/textures/${name}-${size}.jpg`;
}

export const thumbUrl = (style: MapStyle) => `/generated/textures/thumb-${style}.jpg`;

/** Line colors the painter draws over the base (country borders, coasts, visited hatch, outlines). */
export interface PaintTheme {
  border: string;
  coast: string | null;
  stateBorder: string;
  hatch: string;
  cheap: string;
  old: string;
}

/** Everything a style changes on the globe. */
export interface Look {
  style: MapStyle;
  /** Fare colors are painted on countries. */
  colors: boolean;
  /** Multiplies every fill alpha, so imagery shows through the fare colors. */
  alpha: number;
  paint: PaintTheme;
  arc: string;
  atmosphere: string;
}

/** The Prices style's lines (the painter's look before map styles). */
export const DARK_LINES: PaintTheme = {
  border: "rgba(255,255,255,.34)",
  coast: "rgba(0,0,0,.42)",
  stateBorder: "rgba(255,255,255,.22)",
  hatch: "rgba(255,255,255,.55)",
  cheap: "rgba(255,255,255,.9)",
  old: "rgba(255,255,255,.6)",
};

export function lookFor(style: MapStyle, tint: boolean): Look {
  if (style === "satellite") {
    return {
      style,
      colors: tint,
      alpha: 0.76, // .58 → .44 (spec §1): the imagery stays visible under the fare colors
      paint: { ...DARK_LINES, border: "rgba(255,255,255,.30)", coast: null },
      arc: "rgba(255,255,255,0.95)",
      atmosphere: "#78aaff",
    };
  }
  if (style === "calm") {
    return {
      style,
      colors: tint,
      alpha: 0.9,
      paint: {
        border: "rgba(70,78,92,.30)",
        coast: "rgba(80,104,126,.45)",
        stateBorder: "rgba(70,78,92,.22)",
        hatch: "rgba(40,48,62,.42)",
        cheap: "rgba(28,36,52,.85)",
        old: "rgba(40,48,62,.55)",
      },
      // White arcs vanish on a pale globe; system blue reads on paper and on the black sky.
      arc: "rgba(10,112,255,0.95)",
      atmosphere: "#cfe3ff",
    };
  }
  return { style, colors: true, alpha: 1, paint: DARK_LINES, arc: "rgba(255,255,255,0.95)", atmosphere: "#78aaff" };
}

/** A country's or state's fare fill under a style: the color at its alpha (scaled), or none when colors are off. */
export function fillFor(look: Look, color: string, alpha: number): string | null {
  return look.colors ? withAlpha(color, Math.min(1, alpha * look.alpha)) : null;
}

/** Outlines that only explain a fare color ("seen over a week ago") go when the colors do. */
export function outlineFor<T extends string | null>(look: Look, outline: T): T | null {
  return !look.colors && outline === "old" ? null : outline;
}

/** Landfall's one neutral land color: only on the dark base, where borders alone are hard to see. */
export const gameFill = (look: Look) => (look.style === "prices" ? withAlpha("#8e9aaf", 0.34) : null);

// ---- Release 2 (Audit 4 C82, C83): two styles, `Globe` and `Satellite`, and no fare colours on the land. ----
// Everything above stays until main.ts stops painting (Audit 4 5.3); the globe ignores the painted texture already.
import type { GlobeStyle } from "./globe-skin";
export type { GlobeStyle };

export const GLOBE_STYLES: { id: GlobeStyle; label: string }[] = [
  { id: "globe", label: "Globe" },
  { id: "satellite", label: "Satellite" },
];

/** The saved style, with Release 1's names read as theirs: Satellite stays Satellite, Prices and Calm become Globe. */
export function readGlobeStyle(store: Store): GlobeStyle {
  try {
    return store?.getItem(STYLE_KEY) === "satellite" ? "satellite" : "globe";
  } catch {
    return "globe";
  }
}

export function saveGlobeStyle(store: Store, s: GlobeStyle) {
  try {
    store?.setItem(STYLE_KEY, s);
  } catch {
    /* private mode: kept for this session only */
  }
}
