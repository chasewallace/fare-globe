// Generates the static assets the UI needs into ui/public/generated/ (gitignored):
//  - countries-50m.json: world-atlas countries (Natural Earth 50m) with ISO alpha-2 ids
//  - us-states-10m.json: the 50 US states (ui/data, us-atlas via scripts/build-us-states.ts), for FLAGS.usStates
//  - places.json: IATA code -> [lat, lon, countryCode] from data/geo.json (for arcs and layovers)
//  - textures/standard-{2048,4096}.jpg copied from design/
// Run automatically by `npm run dev` and `npm run build`.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, statSync } from "node:fs";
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

// 1b. US states (loaded by the UI only when the usStates flag is on)
copyFileSync(join(root, "ui", "data", "us-states-10m.json"), join(out, "us-states-10m.json"));

// 2. Places
const geo = JSON.parse(readFileSync(join(root, "data", "geo.json"), "utf8"));
const places = {};
for (const [code, [, cc, lat, lon]] of Object.entries(geo.places)) {
  places[code] = [Math.round(lat * 100) / 100, Math.round(lon * 100) / 100, cc];
}
writeFileSync(join(out, "places.json"), JSON.stringify(places));

// 3. Textures (only copy when changed)
for (const size of ["2048", "4096"]) {
  const src = join(root, "design", `standard-${size}.jpg`);
  const dst = join(out, "textures", `standard-${size}.jpg`);
  if (!existsSync(dst) || statSync(dst).mtimeMs < statSync(src).mtimeMs) copyFileSync(src, dst);
}
console.log("prepare: wrote ui/public/generated/");
