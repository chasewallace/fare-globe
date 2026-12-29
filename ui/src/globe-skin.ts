// The globe's colours per theme, and the one shader that paints the baked map with them (Audit 3, 2.4;
// Audit 4 C82, C83, C115 to C126). The map is baked once as shapes (ui/src/globe-mask.webp: red land, green
// coast and borders, blue relief), so a theme switch changes a few uniforms and shows on the next frame: no
// repaint, no upload. Owned by Globe.
//
// Values: build-spec §6.2 and §6.3, as amended by Audit 2 4.2 (coasts), Audit 3 2.4 (rims mixed to solid, since
// three.js drops a colour's alpha) and Audit 4 C72 (the six route colours, each at least 3:1 on every ocean and
// land tone) and C124 (Flight Deck's background #05070B). three.js can't read CSS, so the globe keeps its own copy
// of the `--globe-*` and `--arc*` tokens here; ui/src/globe-skin.test.ts checks the contrast.
import { ShaderMaterial, Vector3, type Texture } from "three";

// ui/src/shims.d.ts (Screens') types only the parts of three.js the old globe used. These are the rest, for the
// globe's own files. A module augmentation, so it only adds names.
declare module "three" {
  export class ShaderMaterial {
    constructor(params?: Record<string, unknown>);
    uniforms: Record<string, { value: any }>;
    needsUpdate: boolean;
    dispose(): void;
  }
  export class Vector3 {
    constructor(x?: number, y?: number, z?: number);
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): this;
  }
  export class TextureLoader {
    load(url: string, onLoad?: (t: Texture) => void, onProgress?: unknown, onError?: (e: unknown) => void): Texture;
  }
  export class BufferGeometry {
    setAttribute(name: string, attribute: unknown): this;
    dispose(): void;
  }
  export class Float32BufferAttribute {
    constructor(array: ArrayLike<number>, itemSize: number);
  }
  export class Points {
    constructor(geometry: BufferGeometry, material: ShaderMaterial);
    geometry: BufferGeometry;
    renderOrder: number;
    frustumCulled: boolean;
    removeFromParent(): this;
  }
  export const NoColorSpace: string;
}

export type GlobeTheme = "atlantic" | "flight-deck";
/** C82: two map styles. */
export type GlobeStyle = "globe" | "satellite";

export interface GlobeSkin {
  /** Behind the globe: `--canvas`. */
  canvas: string;
  oceanShallow: string;
  oceanMid: string;
  oceanDeep: string;
  landLow: string;
  landHigh: string;
  coast: string;
  /** `--globe-graticule` as a colour and an alpha (the shader mixes it). */
  graticule: [string, number];
  /** `--globe-rim`, already mixed over the deep ocean (A3 2.4). */
  rim: string;
  /** The atmosphere's colour: `--globe-halo` without its alpha. */
  halo: string;
  /** Routes (C72): `--arc`, `--arc-active`, `--arc-rare`. Solid, never see-through. */
  arc: string;
  arcActive: string;
  arcRare: string;
  /** City dots (§6.6), with a ring in the canvas colour. */
  dot: string;
}

export const SKINS: Record<GlobeTheme, GlobeSkin> = {
  atlantic: {
    canvas: "#07101C",
    oceanShallow: "#102238",
    oceanMid: "#0A1626",
    oceanDeep: "#050C17",
    landLow: "#213244",
    landHigh: "#2C4156",
    coast: "#567388",
    graticule: ["#DDA84B", 0.11],
    rim: "#4E4129",
    halo: "#DDA84B",
    arc: "#AA8542",
    arcActive: "#DDA84B",
    arcRare: "#E5674F",
    dot: "#DDA84B",
  },
  "flight-deck": {
    canvas: "#05070B",
    oceanShallow: "#0C1A2E",
    oceanMid: "#07111E",
    oceanDeep: "#030811",
    landLow: "#1B2432",
    landHigh: "#243246",
    coast: "#4F6D99",
    graticule: ["#82AFEB", 0.07],
    rim: "#063C75",
    halo: "#0A84FF",
    arc: "#0A7BED",
    arcActive: "#4DA3FF",
    arcRare: "#F5A623",
    dot: "#4DA3FF",
  },
};

/** The theme the page resolved (build-spec §3.3 sets `data-theme` on <html>); Atlantic when it's missing (C119). */
export function pageTheme(): GlobeTheme {
  return document.documentElement.getAttribute("data-theme") === "flight-deck" ? "flight-deck" : "atlantic";
}

const VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vP;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vP = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

// A3 2.4's fragment shader, plus the graticule every 15 degrees (anti-aliased with fwidth) and Satellite, which
// samples its own picture and darkens toward the limb so pins stay legible (§6.4).
const FRAG = /* glsl */ `
uniform sampler2D mask;
uniform sampler2D sat;
uniform float u_sat;
uniform vec3 u_shallow;
uniform vec3 u_mid;
uniform vec3 u_deep;
uniform vec3 u_land_low;
uniform vec3 u_land_high;
uniform vec3 u_coast;
uniform vec3 u_rim;
uniform vec3 u_grid;
uniform float u_grid_a;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vP;
void main() {
  vec3 m = texture2D(mask, vUv).rgb;
  float edge = 1.0 - max(dot(normalize(vN), normalize(vP)), 0.0);
  vec3 ocean = mix(mix(u_shallow, u_mid, smoothstep(0.0, 0.45, edge)), u_deep, smoothstep(0.45, 1.0, edge));
  vec3 c = mix(mix(ocean, mix(u_land_low, u_land_high, m.b), m.r), u_coast, m.g);
  vec2 g = vUv * vec2(24.0, 12.0);
  vec2 w = fwidth(g);
  vec2 l = 1.0 - smoothstep(vec2(0.0), w * 1.2, abs(fract(g - 0.5) - 0.5));
  c = mix(c, u_grid, u_grid_a * max(l.x, l.y));
  if (u_sat > 0.5) c = texture2D(sat, vUv).rgb * (1.0 - 0.35 * smoothstep(0.55, 1.0, edge));
  gl_FragColor = vec4(mix(c, u_rim, 0.55 * smoothstep(0.86, 1.0, edge)), 1.0);
  #include <colorspace_fragment>
}`;

/** A token's sRGB hex as linear RGB: the shader works in linear and colorspace_fragment converts back. */
export function linear(hex: string, into = new Vector3()): Vector3 {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return into.set(f((n >> 16) & 255), f((n >> 8) & 255), f(n & 255));
}
const col = (hex: string) => linear(hex);

/** The globe's material: the baked mask coloured by `skin`. `applySkin` switches theme. */
export function globeMaterial(mask: Texture | null, skin: GlobeSkin): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      mask: { value: mask },
      sat: { value: null },
      u_sat: { value: 0 },
      u_shallow: { value: col(skin.oceanShallow) },
      u_mid: { value: col(skin.oceanMid) },
      u_deep: { value: col(skin.oceanDeep) },
      u_land_low: { value: col(skin.landLow) },
      u_land_high: { value: col(skin.landHigh) },
      u_coast: { value: col(skin.coast) },
      u_rim: { value: col(skin.rim) },
      u_grid: { value: col(skin.graticule[0]) },
      u_grid_a: { value: skin.graticule[1] },
    },
  });
}

/** A theme switch: the colours change, read once here, never inside a frame. */
export function applySkin(m: ShaderMaterial, skin: GlobeSkin) {
  const u = m.uniforms;
  linear(skin.oceanShallow, u.u_shallow.value);
  linear(skin.oceanMid, u.u_mid.value);
  linear(skin.oceanDeep, u.u_deep.value);
  linear(skin.landLow, u.u_land_low.value);
  linear(skin.landHigh, u.u_land_high.value);
  linear(skin.coast, u.u_coast.value);
  linear(skin.rim, u.u_rim.value);
  linear(skin.graticule[0], u.u_grid.value);
  u.u_grid_a.value = skin.graticule[1];
}

/** Satellite on or off. `tex` is the satellite picture once it has loaded; until then the globe style shows. */
export function applyStyle(m: ShaderMaterial, style: GlobeStyle, tex: Texture | null) {
  m.uniforms.sat.value = tex;
  m.uniforms.u_sat.value = style === "satellite" && tex ? 1 : 0;
}

// ---- contrast (WCAG), for the test and for anyone choosing a new colour --------------------------------
function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
export function contrast(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
