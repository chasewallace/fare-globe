// The "Cheapest dates" grid on a country card must never paint over or under the rows above it
// ("Best months", the card header) while the card scrolls on iPhone Safari. These read the CSS that
// ships: the layering rules can't be seen in a unit test any other way.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const gridCss = readFileSync(join(here, "date-grid.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const appCss = readFileSync(join(here, "..", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
// Colours live in tokens.css now, one block per theme (Audit 2, 4.1 point 4).
const tokensCss = readFileSync(join(here, "..", "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the first rule whose selector list is exactly `sel`. */
function rule(css: string, sel: string): Record<string, string> {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m; (m = re.exec(css)); ) {
    if (m[1].trim() !== sel) continue;
    const out: Record<string, string> = {};
    for (const d of m[2].split(";")) {
      const i = d.indexOf(":");
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
    return out;
  }
  throw new Error(`no rule for ${sel}`);
}

const isOpaque = (v: string, vars: Record<string, string>): boolean => {
  const val = v.startsWith("var(") ? vars[v.slice(4, -1).trim()] ?? "" : v;
  if (/^#[0-9a-f]{3}$|^#[0-9a-f]{6}$/i.test(val)) return true;
  const m = /^rgba?\(([^)]*)\)$/.exec(val);
  if (!m) return false;
  const parts = m[1].split(",").map((s) => s.trim());
  return parts.length === 3 || Number(parts[3]) === 1;
};

describe("Cheapest dates grid layering (iPhone Safari)", () => {
  const vars = rule(tokensCss, ':root,\n:root[data-theme="atlantic"]');
  const deck = rule(tokensCss, ':root[data-theme="flight-deck"]');

  it("the grid section is its own stacking context", () => {
    const sec = rule(gridCss, ".date-grid");
    expect(sec.isolation).toBe("isolate");
    expect(sec.position).toBe("relative");
  });

  it("the sideways scroller clips its own paint and isn't a second momentum-scroll layer", () => {
    const sc = rule(gridCss, ".date-grid .dg-scroll");
    expect(sc["overflow-x"]).toBe("auto");
    expect(sc["overflow-y"]).toBe("hidden");
    expect(sc.contain).toBe("paint");
    expect(sc["-webkit-overflow-scrolling"]).toBeUndefined();
  });

  it("the sticky depart column is opaque, so prices scrolling under it never show through", () => {
    const th = rule(gridCss, ".date-grid .dg tbody th");
    expect(th.position).toBe("sticky");
    expect(th.left).toBe("0");
    expect(th.top).toBeUndefined(); // sticks sideways only, never over the rows above
    expect(isOpaque(th.background, vars)).toBe(true);
    expect(isOpaque(th.background, deck)).toBe(true);
  });

  it("nothing on a country card sticks vertically", () => {
    for (const css of [gridCss, appCss]) {
      const re = /([^{}]+)\{([^{}]*)\}/g;
      for (let m; (m = re.exec(css)); ) {
        if (!/position:\s*sticky/.test(m[2])) continue;
        expect(m[2], m[1].trim()).not.toMatch(/(^|;)\s*top\s*:/);
      }
    }
  });
});
