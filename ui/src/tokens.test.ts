// Every text and background pair the screens use passes its contrast target, in both themes (Audit 2, 3.5 and 4.2;
// Audit 4 C115). Text needs 4.5:1, lines and shapes that carry meaning 3:1. Also: no colour value outside tokens.css.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(import.meta.dirname);
const css = readFileSync(join(DIR, "tokens.css"), "utf8");

type RGBA = [number, number, number, number];
/** The custom properties declared in the first block whose selector list contains `sel`. */
function block(sel: string): Map<string, string> {
  const re = /([^{}]+)\{([^}]*)\}/g;
  for (let m; (m = re.exec(css)); ) {
    if (!m[1].split(",").map((s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim()).includes(sel)) continue;
    const out = new Map<string, string>();
    for (const d of m[2].replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(d[1], d[2].trim());
    return out;
  }
  throw new Error(`no block ${sel}`);
}
const atlantic = block(':root[data-theme="atlantic"]');
const deck = new Map([...atlantic, ...block(':root[data-theme="flight-deck"]')]);
const THEMES = { atlantic, "flight-deck": deck } as const;

function parse(v: string): RGBA {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(v);
  if (rgb) {
    const [r, g, b, a = 1] = rgb[1].split(",").map(Number);
    return [r, g, b, a];
  }
  throw new Error(`not a colour: ${v}`);
}
function colour(theme: Map<string, string>, name: string): RGBA {
  let v = theme.get(name);
  for (let i = 0; v?.startsWith("var("); i++) v = theme.get(v.slice(4, -1).trim());
  if (!v) throw new Error(`missing ${name}`);
  return parse(v);
}
const over = ([r, g, b, a]: RGBA, [R, G, B]: RGBA): RGBA => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
const lum = ([r, g, b]: RGBA) => {
  const c = (x: number) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
};
/** fg over bg, where bg itself may be see-through and sits on `base`. */
export function contrast(theme: Map<string, string>, fg: string, bg: string, base = "--surface"): number {
  const b = over(colour(theme, bg), colour(theme, base));
  const f = over(colour(theme, fg), b);
  const [hi, lo] = [lum(f), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5, MARK = 3;
/** [foreground, background, target, what sits under a see-through background] */
const PAIRS: [string, string, number, string?][] = [
  ...["--surface", "--surface-elevated", "--surface-inset"].flatMap((bg) =>
    ["--text", "--text-secondary", "--text-tertiary", "--link", "--rare-text", "--error", "--low"].map((fg) => [fg, bg, TEXT] as [string, string, number])),
  ["--text", "--surface-pressed", TEXT],
  ["--low", "--low-tint", TEXT],                      // cheapest price in the calendar
  ["--rare-on", "--rare-text", TEXT],                 // a rare badge's fill
  ["--text-on-primary", "--primary", TEXT],
  ["--text-on-primary", "--primary-pressed", TEXT],
  ["--surface", "--low", TEXT],                        // text on a cheapest-day fill
  ["--chip-on-text", "--chip-on-bg", TEXT],
  ["--tab-on-text", "--tab-on-bg", TEXT],
  ["--text-on-chrome", "--chrome", TEXT, "--canvas"],
  ["--text-on-chrome", "--canvas-chrome", TEXT],
  ["--pin-text", "--pin-bg", TEXT, "--globe-ocean-mid"],
  ["--pin-on-text", "--pin-on-bg", TEXT],
  ["--text-secondary", "--surface", TEXT],             // the Train badge's text (Audit 4, 2.5)
  ["--focus-ring", "--surface", MARK],
  ["--focus-ring-chrome", "--canvas-chrome", MARK],
  ["--grabber", "--surface", MARK],
  ["--bar", "--surface", MARK],
  ["--bar-on", "--surface", MARK],
  ["--stale", "--surface", MARK],                      // the dashed outline
  ["--stale", "--surface-inset", MARK],
  ["--switch-on", "--surface", MARK],
  ...["--globe-ocean-deep", "--globe-ocean-mid", "--globe-ocean-shallow", "--globe-land-low", "--globe-land-high"].flatMap((bg) =>
    ["--arc", "--arc-active", "--arc-rare"].map((fg) => [fg, bg, MARK] as [string, string, number])),
];

describe.each(Object.entries(THEMES))("%s", (_, theme) => {
  it.each(PAIRS)("%s on %s passes %s:1", (fg, bg, target, base) => {
    expect(Number(contrast(theme, fg, bg, base).toFixed(2))).toBeGreaterThanOrEqual(target);
  });
  it("has no purple anywhere", () => {
    for (const [name, v] of theme) {
      if (!/^(#|rgb)/.test(v)) continue;
      const [r, g, b] = parse(v);
      const purple = b > g + 40 && r > g + 40; // red and blue both well above green
      expect(purple, `${name} ${v}`).toBe(false);
    }
  });
});

const LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;
/** CSS this lane owns (Audit 4, 5.2): every .css under ui/src except tokens.css and offline/offline.css. */
function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith(".css") ? [p] : [];
  });
}
it("no colour value outside tokens.css", () => {
  const bad = cssFiles(DIR)
    .filter((p) => !p.endsWith("tokens.css") && !p.includes(join("offline", "offline.css")))
    .flatMap((p) => readFileSync(p, "utf8").split("\n").map((l, i) => [p.slice(DIR.length + 1), i + 1, l] as const))
    .filter(([, , l]) => LITERAL.test(l.replace(/\/\*.*?\*\//g, "")))
    .map(([p, n, l]) => `${p}:${n} ${l.trim()}`);
  expect(bad).toEqual([]);
});
it("one block per theme, and a bare :root gets Atlantic (C119)", () => {
  expect(css).toMatch(/:root,\s*:root\[data-theme="atlantic"\]\s*\{/);
  expect(atlantic.get("--canvas")).toBe("#07101C");
  expect(deck.get("--canvas")).toBe("#05070B"); // C124
});
