// Generates the static assets the UI needs into ui/public/generated/ (gitignored):
//  - countries-50m.json: world-atlas countries (Natural Earth 50m) with ISO alpha-2 ids
//  - us-states-10m.json: the 50 US states (ui/data, us-atlas via scripts/build-us-states.ts), for FLAGS.usStates
//  - places.json: IATA code -> [lat, lon, countryCode] from data/geo.json (for arcs and layovers)
//  - trip-geo.json: trip builder place names (cities, airports -> city, countries with region), read when the
//    planner opens (ui/src/tripbuilder/places-real.ts)
//  - saved-trips.json: id, label and date of each committed trips/<id>.json, for the planner's Trips list
//  - textures/{standard,satellite,calm}-{2048,4096}.jpg and thumb-*.jpg copied from design/
// Run automatically by `npm run dev` and `npm run build`.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, copyFileSync, existsSync, statSync } from "node:fs";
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

// 2b. Trip builder places: every city with a commercial airport ranking or a cached fare, its airports, and
// every country with its UN region (ui/data/countries.json), so "Lisbon", "Morocco" or "Southern Europe" parse.
{
  const commercial = JSON.parse(readFileSync(join(root, "data", "commercial-airports.json"), "utf8")).countries;
  const ref = JSON.parse(readFileSync(join(root, "ui", "data", "countries.json"), "utf8")).countries;
  const tripPlaces = JSON.parse(readFileSync(join(root, "data", "trip-places.json"), "utf8"));
  const fareCities = new Set();
  const fareCount = new Map();
  const bump = (c) => fareCount.set(c, (fareCount.get(c) ?? 0) + 1);
  const legsDir = join(root, "public", "api", "legs");
  const readLegs = (rel) => {
    const f = join(legsDir, rel);
    return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
  };
  const index = readLegs("index.json");
  for (const o of index?.origins ?? []) {
    const doc = readLegs(`${o}.json`);
    const parts = Array.isArray(doc) ? [doc] : (doc?.months ?? []).map((m) => readLegs(`${o}/${m}.json`) ?? []);
    for (const legs of parts) for (const l of legs) (fareCities.add(l.from), fareCities.add(l.to), bump(l.from), bump(l.to));
  }
  const want = new Set(fareCities);
  for (const row of Object.values(commercial)) for (const c of row.cities) want.add(c);
  for (const g of Object.values(tripPlaces.groups)) for (const c of g.cities) want.add(c);
  for (const r of Object.values(tripPlaces.regions)) for (const list of Object.values(r.cityOverrides ?? {})) for (const c of list) want.add(c);
  const cities = {};
  const airports = {};
  for (const [code, [city, cc, , , name]] of Object.entries(geo.places)) {
    if (!want.has(city)) continue;
    if (code === city) cities[code] = [name, cc, fareCities.has(code) ? 1 : 0];
    else airports[code] = city;
  }
  const countries = {};
  for (const c of ref) {
    const g = geo.countries[c.cc];
    const lats = (commercial[c.cc]?.cities ?? []).map((x) => geo.places[x]?.[2]).filter((x) => typeof x === "number");
    const lat = lats.length ? Math.round((lats.reduce((a, b) => a + b, 0) / lats.length) * 10) / 10 : null;
    countries[c.cc] = [g?.name ?? c.name, c.region ?? "", g?.continent ?? "", lat];
  }
  // A country's main cities: the ones people actually fly to from DC (most cached fares) first, then the
  // airport-count ranking. Airport count alone ranks Bragança above Lisbon and leaves Marrakech last.
  const byCountry = {};
  for (const c of fareCities) {
    const cc = geo.places[c]?.[1];
    if (cc && geo.places[c][0] === c) (byCountry[cc] ??= []).push(c);
  }
  const regionCities = {};
  for (const cc of new Set([...Object.keys(commercial), ...Object.keys(byCountry)])) {
    const hot = (byCountry[cc] ?? []).sort((a, b) => fareCount.get(b) - fareCount.get(a) || a.localeCompare(b));
    regionCities[cc] = [...new Set([...hot, ...(commercial[cc]?.cities ?? [])])].slice(0, 12);
  }
  writeFileSync(join(out, "trip-geo.json"), JSON.stringify({ cities, airports, countries, commercial: regionCities }));
}

// 2b. Saved trips committed to the repo (trips/<id>.json), so the planner's Trips list shows them on every
// device, not only the one that saved them (spec §6.1). Only id, label and createdOn leave the file. The site is
// behind Vercel Authentication, which the spec names as the way to allow a listing.
{
  const dir = join(root, "trips");
  const saved = [];
  for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).sort() : []) {
    try {
      const t = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (/^[0-9a-f]{16}$/.test(t?.id) && f === `${t.id}.json` && typeof t.label === "string")
        saved.push({ id: t.id, label: t.label.slice(0, 120), savedOn: /^\d{4}-\d{2}-\d{2}$/.test(t.createdOn) ? t.createdOn : "" });
    } catch {
      console.log(`prepare: trips/${f} skipped (not valid JSON)`);
    }
  }
  writeFileSync(join(out, "saved-trips.json"), JSON.stringify(saved));
}

// 3. Textures (only copy when changed): one base per map style (ui/src/map-style.ts; Satellite and Calm are
// baked by design/bake-styles.py) and the layers popover thumbnails.
const textures = ["standard", "satellite", "calm"].flatMap((n) => [`${n}-2048.jpg`, `${n}-4096.jpg`]);
for (const name of [...textures, "thumb-prices.jpg", "thumb-satellite.jpg", "thumb-calm.jpg"]) {
  const src = join(root, "design", name);
  const dst = join(out, "textures", name);
  if (!existsSync(dst) || statSync(dst).mtimeMs < statSync(src).mtimeMs) copyFileSync(src, dst);
}
console.log("prepare: wrote ui/public/generated/");
