// Bakes the globe's one map (Audit 3, 2.4; Audit 4 C83) into ui/src/globe-mask.webp (lossless): shapes, not colours.
//   red    land            design/land-mask-4096.png
//   green  coast (full) and country borders (55%), Natural Earth 50m from world-atlas
//   blue   relief          design/relief-4096.jpg, stretched over land's range and kept to 8 levels
// The shader in ui/src/globe-skin.ts colours it per theme, so a theme switch is a few uniforms, not a repaint.
// Run by hand when a source changes: node ui/scripts/bake-globe-mask.mjs   (uses sharp, from wrangler's tree)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { geoEquirectangular, geoPath } from "d3-geo";
import { feature, mesh } from "topojson-client";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const W = 2048, H = 1024;

const grey = async (file) =>
  (await sharp(join(root, "design", file)).resize(W, H, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true })).data;
const land = await grey("land-mask-4096.png");
const relief = await grey("relief-4096.jpg");

const topo = JSON.parse(readFileSync(require.resolve("world-atlas/countries-50m.json"), "utf8"));
const proj = geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2]).precision(0.1);
const path = geoPath(proj);
const coast = path(feature(topo, topo.objects.land));
const borders = path(mesh(topo, topo.objects.countries, (a, b) => a !== b));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#000"/>
<path d="${borders}" fill="none" stroke="#8c8c8c" stroke-width="0.9" stroke-linejoin="round"/>
<path d="${coast}" fill="none" stroke="#fff" stroke-width="1.15" stroke-linejoin="round"/></svg>`;
const lines = (await sharp(Buffer.from(svg)).greyscale().raw().toBuffer({ resolveWithObject: true })).data;

const out = Buffer.alloc(W * H * 3);
for (let i = 0; i < W * H; i++) {
  out[i * 3] = land[i];
  out[i * 3 + 1] = lines[i];
  // Relief only matters on land, where it spans about 128 to 224. 8 levels are plenty under a two-colour mix.
  out[i * 3 + 2] = land[i] > 8 ? Math.max(0, Math.min(255, Math.round(((relief[i] - 128) * 255) / 96))) & 0xe0 : 0;
}
const file = join(root, "ui", "src", "globe-mask.webp");
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(file);
console.log("baked", file);
