// "Never cross water" check for ground legs (Node only: export and tests, not the Worker).
//
// Natural Earth 1:50m land polygons (world-atlas/land-50m.json) are rasterized once to a 0.05° grid
// (~5.5 km). A ground leg needs a path over land between its two ends, found by A* on that grid:
// - land is dilated by DILATE cells so narrow gaps (bridged straits like the Great Belt and Øresund, river
//   mouths, a coastal city a few km "out to sea" at 1:50m) stay passable; open sea is not;
// - the path may be at most GROUND.maxKm long and at most GROUND.maxDetour x the straight line (+ slack),
//   so Helsinki-Tallinn (80 km over the Gulf of Finland, ~650 km around through Russia) or Stockholm-Riga
//   are rejected while Barcelona-Valencia (the straight line is over the sea, the coast road is not) passes.
// Backstop behind the same-landmass table (src/landmass.ts), which decides islands and closed crossings.
import { geoEquirectangular, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import land50 from "world-atlas/land-50m.json";
import { GROUND } from "./config";
import { distanceKm } from "./geo";

const RES = 0.05; // degrees per cell
const W = Math.round(360 / RES);
const H = Math.round(180 / RES);
const DILATE = 2; // cells (~11 km each way at the equator): gaps up to ~20 km are passable
const KM_PER_DEG = 111.195;

let land: Uint8Array | null = null;
let passable: Uint8Array | null = null;

/** Even-odd scanline fill of every land ring (after d3's antimeridian cut) into a W x H grid. */
function buildLand(): Uint8Array {
  const grid = new Uint8Array(W * H);
  const rings: number[][] = []; // flat [x0, y0, x1, y1, ...] in grid units
  let cur: number[] = [];
  const ctx = {
    moveTo(x: number, y: number) {
      if (cur.length) rings.push(cur);
      cur = [x, y];
    },
    lineTo(x: number, y: number) {
      cur.push(x, y);
    },
    closePath() {
      if (cur.length) rings.push(cur);
      cur = [];
    },
    arc() {},
    beginPath() {},
  };
  const projection = geoEquirectangular().scale(180 / Math.PI / RES).translate([W / 2, H / 2]).precision(0);
  geoPath(projection, ctx)(feature(land50, (land50 as { objects: { land: unknown } }).objects.land));
  if (cur.length) rings.push(cur);

  const rows: number[][] = Array.from({ length: H }, () => []);
  for (const r of rings) {
    const n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const x1 = r[2 * i], y1 = r[2 * i + 1];
      const j = (i + 1) % n;
      const x2 = r[2 * j], y2 = r[2 * j + 1];
      if (y1 === y2) continue;
      const lo = Math.max(0, Math.ceil(Math.min(y1, y2) - 0.5));
      const hi = Math.min(H - 1, Math.floor(Math.max(y1, y2) - 0.5));
      for (let row = lo; row <= hi; row++) {
        const yc = row + 0.5;
        if ((y1 <= yc) === (y2 <= yc)) continue;
        rows[row].push(x1 + ((yc - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
  }
  for (let row = 0; row < H; row++) {
    const xs = rows[row].sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      if (to >= from) grid.fill(1, row * W + from, row * W + to + 1);
    }
  }
  return grid;
}

/** Land dilated by DILATE cells (separable max filter; wraps around the antimeridian). */
function buildPassable(src: Uint8Array): Uint8Array {
  const tmp = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const o = y * W;
    for (let x = 0; x < W; x++) {
      if (!src[o + x]) continue;
      for (let d = -DILATE; d <= DILATE; d++) tmp[o + ((x + d + W) % W)] = 1;
    }
  }
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!tmp[y * W + x]) continue;
      for (let d = -DILATE; d <= DILATE; d++) {
        const yy = y + d;
        if (yy >= 0 && yy < H) out[yy * W + x] = 1;
      }
    }
  }
  return out;
}

const cellOf = (lat: number, lon: number) => {
  const x = Math.min(W - 1, Math.max(0, Math.floor((((lon + 180) % 360) + 360) % 360 / RES)));
  const y = Math.min(H - 1, Math.max(0, Math.floor((90 - lat) / RES)));
  return y * W + x;
};
const latOf = (cell: number) => 90 - (Math.floor(cell / W) + 0.5) * RES;
const lonOf = (cell: number) => ((cell % W) + 0.5) * RES - 180;

export function isLand(lat: number, lon: number): boolean {
  land ??= buildLand();
  return land[cellOf(lat, lon)] === 1;
}

function grids() {
  land ??= buildLand();
  passable ??= buildPassable(land);
  return { land, passable };
}

/** Binary min-heap of [priority, cell]. */
class Heap {
  private p: number[] = [];
  private c: number[] = [];
  get size() {
    return this.p.length;
  }
  push(pri: number, cell: number) {
    const p = this.p, c = this.c;
    let i = p.length;
    p.push(pri);
    c.push(cell);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (p[up] <= pri) break;
      p[i] = p[up];
      c[i] = c[up];
      i = up;
    }
    p[i] = pri;
    c[i] = cell;
  }
  pop(): number {
    const p = this.p, c = this.c;
    const top = c[0];
    const lp = p.pop()!, lc = c.pop()!;
    if (p.length) {
      let i = 0;
      const n = p.length;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const m = r < n && p[r] < p[l] ? r : l;
        if (p[m] >= lp) break;
        p[i] = p[m];
        c[i] = c[m];
        i = m;
      }
      p[i] = lp;
      c[i] = lc;
    }
    return top;
  }
}

/** Largest allowed land path for a straight-line distance (GROUND.maxDetour x + slack, capped at maxKm). */
export const maxLandPathKm = (straightKm: number) => Math.min(GROUND.maxKm, GROUND.maxDetour * straightKm + GROUND.detourSlackKm);

/**
 * Length in km of the shortest path over (dilated) land from a to b, or null when there is none within
 * maxLandPathKm(straight line). Approximate (grid with 8 neighbours), good to a few percent.
 */
export function landPathKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }, limitKm = maxLandPathKm(distanceKm(a, b))): number | null {
  const { passable: ok } = grids();
  const start = cellOf(a.lat, a.lon);
  const goal = cellOf(b.lat, b.lon);
  if (!ok[start] || !ok[goal]) return null;
  if (start === goal) return 0;
  const goalPt = { lat: latOf(goal), lon: lonOf(goal) };
  const h = (cell: number) => distanceKm({ lat: latOf(cell), lon: lonOf(cell) }, goalPt);
  const g = new Map<number, number>([[start, 0]]);
  const heap = new Heap();
  heap.push(h(start), start);
  const dy = RES * KM_PER_DEG;
  const done = new Set<number>();
  while (heap.size) {
    const cell = heap.pop();
    if (done.has(cell)) continue; // stale heap entry: already expanded at a lower cost
    done.add(cell);
    const gc = g.get(cell)!;
    if (cell === goal) return Math.round(gc);
    if (gc + h(cell) > limitKm) return null; // the cheapest open cell is already over the limit
    const y = Math.floor(cell / W);
    const x = cell % W;
    const dx = dy * Math.cos((latOf(cell) * Math.PI) / 180);
    for (let sy = -1; sy <= 1; sy++) {
      const yy = y + sy;
      if (yy < 0 || yy >= H) continue;
      for (let sx = -1; sx <= 1; sx++) {
        if (!sx && !sy) continue;
        const n = yy * W + ((x + sx + W) % W);
        if (!ok[n]) continue;
        const step = sx && sy ? Math.hypot(dx, dy) : sx ? dx : dy;
        const ng = gc + step;
        const old = g.get(n);
        if (old !== undefined && old <= ng) continue;
        g.set(n, ng);
        heap.push(ng + h(n), n);
      }
    }
  }
  return null;
}
