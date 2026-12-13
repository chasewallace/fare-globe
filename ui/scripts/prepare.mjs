// Generates the static assets the UI needs into ui/public/generated/ (gitignored):
//  - countries-50m.json: world-atlas countries (Natural Earth 50m) with ISO alpha-2 ids
//  - places.json: IATA code -> [lat, lon, countryCode] from data/geo.json (for arcs and layovers)
//  - textures/antipode-base-2048.jpg copied from design/map-options/final/
//  - ui/public/brand/ copied from design/brand/
// Run automatically by `npm run dev` and `npm run build`.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const out = join(root, "ui", "public", "generated");
mkdirSync(join(out, "textures"), { recursive: true });

// 1. Countries
const iso = JSON.parse(readFileSync(join(root, "ui", "data", "iso-3166.json"), "utf8")).countries;
const byNum = new Map(iso.map((c) => [c.num, c.cc]));
// Features with no ISO numeric id in Natural Earth: map the ones that belong to a country.
const byName = { Kosovo: "XK", Somaliland: "SO", "N. Cyprus": "CY" };
const topo = JSON.parse(readFileSync(require.resolve("world-atlas/countries-50m.json"), "utf8"));
for (const g of topo.objects.countries.geometries) {
  const cc = g.id != null ? byNum.get(g.id) : byName[g.properties?.name];
  g.id = cc ?? null;
  g.properties = { name: g.properties?.name ?? "" };
}
delete topo.objects.land;
writeFileSync(join(out, "countries-50m.json"), JSON.stringify(topo));

// 2. Places
const geo = JSON.parse(readFileSync(join(root, "data", "geo.json"), "utf8"));
const places = {};
for (const [code, [, cc, lat, lon]] of Object.entries(geo.places)) {
  places[code] = [Math.round(lat * 100) / 100, Math.round(lon * 100) / 100, cc];
}
writeFileSync(join(out, "places.json"), JSON.stringify(places));

// 3. Base map v2 texture (spec §18): the 2048 base only. 4096, relief, lines, LOD tiles and labels are
//    not used in v1 (iPhone memory; see the PR).
{
  const src = join(root, "design", "map-options", "final", "antipode-base-2048.jpg");
  const dst = join(out, "textures", "antipode-base-2048.jpg");
  if (!existsSync(dst) || statSync(dst).mtimeMs < statSync(src).mtimeMs) copyFileSync(src, dst);
}

// 4. Brand (spec 17): icons, favicons, mark and splash images, served at /brand/ (ui/public/brand, gitignored).
{
  const brandSrc = join(root, "design", "brand");
  const brandOut = join(root, "ui", "public", "brand");
  mkdirSync(join(brandOut, "splash"), { recursive: true });
  const keep = /^(apple-touch-icon.*|icon-.*|favicon.*|antipode-mark\.svg)$/;
  for (const name of readdirSync(brandSrc)) if (keep.test(name)) copyFileSync(join(brandSrc, name), join(brandOut, name));
  for (const name of readdirSync(join(brandSrc, "splash")))
    if (name.endsWith(".png")) copyFileSync(join(brandSrc, "splash", name), join(brandOut, "splash", name));
}
console.log("prepare: wrote ui/public/generated/");
