// Bakes the base map and the fare choropleth into one equirectangular canvas texture (spec §5.2).
// Repainted when data, selection or the visited overlay changes; never per frame.
import { geoEquirectangular, geoPath } from "d3-geo";
import type { World } from "./geo";
import { DARK_LINES, type PaintTheme } from "./map-style";

export interface CountryStyle {
  fill: string | null; // rgba fill, or null for none
  hatch?: boolean; // visited
  outline?: "cheap" | "selected" | "old" | null;
}

export interface Painter {
  canvas: HTMLCanvasElement;
  /**
   * `overlay` (US states, FLAGS.usStates): regions painted over the countries with their own style and a
   * thin line between them; set once with setOverlay. Without it the texture is exactly as before.
   */
  paint(base: CanvasImageSource, style: (cc: string) => CountryStyle, overlay?: (id: string) => CountryStyle, theme?: PaintTheme): void;
  setOverlay(regions: { id: string; features: unknown[] }[], borders: unknown): void;
}

export function createPainter(world: World, width: number): Painter {
  const W = width;
  const H = width / 2;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const projection = geoEquirectangular()
    .scale(W / (2 * Math.PI))
    .translate([W / 2, H / 2])
    .precision(0.3);

  const pathOf = (obj: any) => {
    const p = new Path2D();
    geoPath(projection, p as unknown as CanvasRenderingContext2D)(obj);
    return p;
  };
  const shapes = [...world.shapes.values()].map((s) => {
    const p = new Path2D();
    for (const f of s.features) p.addPath(pathOf(f));
    return { cc: s.cc, path: p };
  });
  const borders = pathOf(world.borders);
  const coast = pathOf(world.coast);
  const k = W / 2048; // line widths are tuned for a 2048-wide texture

  // Visited hatch: diagonal lines at .55, 1.1px wide, 5px pitch (spec §16.0); the color follows the map style.
  const pitch = Math.max(4, Math.round(5 * k));
  const hatches = new Map<string, CanvasPattern>();
  const hatchOf = (color: string) => {
    let pat = hatches.get(color);
    if (pat) return pat;
    const tile = document.createElement("canvas");
    tile.width = tile.height = pitch;
    const t = tile.getContext("2d")!;
    t.strokeStyle = color;
    t.lineWidth = 1.1 * k;
    t.beginPath();
    t.moveTo(-1, pitch + 1);
    t.lineTo(pitch + 1, -1);
    t.moveTo(-1, 1);
    t.lineTo(1, -1);
    t.moveTo(pitch - 1, pitch + 1);
    t.lineTo(pitch + 1, pitch - 1);
    t.stroke();
    pat = ctx.createPattern(tile, "repeat")!;
    hatches.set(color, pat);
    return pat;
  };
  let overlayShapes: { cc: string; path: Path2D }[] = [];
  let overlayBorders: Path2D | null = null;

  return {
    canvas,
    setOverlay(regions, lines) {
      overlayShapes = regions.map((r) => {
        const p = new Path2D();
        for (const f of r.features) p.addPath(pathOf(f));
        return { cc: r.id, path: p };
      });
      overlayBorders = pathOf(lines);
    },
    paint(base, style, overlay, theme: PaintTheme = DARK_LINES) {
      ctx.globalAlpha = 1;
      const hatch = hatchOf(theme.hatch);
      ctx.drawImage(base, 0, 0, W, H);
      const outlines: { path: Path2D; kind: "cheap" | "selected" | "old" }[] = [];
      for (const s of shapes) {
        const st = style(s.cc);
        if (st.fill) {
          ctx.fillStyle = st.fill;
          ctx.fill(s.path);
        }
        if (st.hatch) {
          ctx.fillStyle = hatch;
          ctx.fill(s.path);
        }
        if (st.outline) outlines.push({ path: s.path, kind: st.outline });
      }
      if (overlay) {
        for (const s of overlayShapes) {
          const st = overlay(s.cc);
          if (st.fill) {
            ctx.fillStyle = st.fill;
            ctx.fill(s.path);
          }
          if (st.outline) outlines.push({ path: s.path, kind: st.outline });
        }
      }
      ctx.lineJoin = "round";
      ctx.strokeStyle = theme.border;
      ctx.lineWidth = 0.9 * k;
      ctx.stroke(borders);
      if (theme.coast) {
        ctx.strokeStyle = theme.coast;
        ctx.lineWidth = 1.3 * k;
        ctx.stroke(coast);
      }
      if (overlay && overlayBorders) {
        ctx.strokeStyle = theme.stateBorder;
        ctx.lineWidth = 0.6 * k;
        ctx.stroke(overlayBorders);
      }
      const order = { old: 0, cheap: 1, selected: 2 } as const;
      for (const o of outlines.sort((a, b) => order[a.kind] - order[b.kind])) {
        if (o.kind === "old") {
          // Thin dashed line: "last seen over a week ago". The fill keeps its full color.
          ctx.setLineDash([3 * k, 3 * k]);
          ctx.strokeStyle = theme.old;
          ctx.lineWidth = 1.1 * k;
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = o.kind === "selected" ? "#0A84FF" : theme.cheap;
          ctx.lineWidth = (o.kind === "selected" ? 3.2 : 2.2) * k;
        }
        ctx.stroke(o.path);
      }
      ctx.setLineDash([]);
    },
  };
}
