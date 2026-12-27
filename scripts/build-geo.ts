// One-off: trims the public Travelpayouts static data (cities.json, airports.json)
// and OurAirports countries.csv into data/geo.json, which is committed.
// Usage: npx tsx scripts/build-geo.ts <rawDir>
// Raw files: https://api.travelpayouts.com/data/en/{cities,airports}.json
//            https://davidmegginson.github.io/ourairports-data/countries.csv
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fixPlaces } from "./lib/place-check";

const rawDir = process.argv[2] ?? "spike-output/geo-raw";
type Coords = { lat: number; lon: number } | null;
const cities: { code: string; country_code: string; name: string; coordinates: Coords }[] =
  JSON.parse(readFileSync(join(rawDir, "cities.json"), "utf8"));
const airports: { code: string; city_code: string; country_code: string; name: string; coordinates: Coords; iata_type: string }[] =
  JSON.parse(readFileSync(join(rawDir, "airports.json"), "utf8"));

const countries: Record<string, { name: string; continent: string }> = {};
for (const line of readFileSync(join(rawDir, "oa_countries.csv"), "utf8").split(/\r?\n/).slice(1)) {
  const m = line.match(/^\d+,"([^"]*)","([^"]*)","([^"]*)"/);
  if (m) countries[m[1]] = { name: m[2], continent: m[3] };
}

// place code -> [cityCode, countryCode, lat, lon, name]
const places: Record<string, [string, string, number, number, string]> = {};
for (const c of cities) {
  if (!c.code || !c.country_code || !c.coordinates) continue;
  places[c.code] = [c.code, c.country_code, round(c.coordinates.lat), round(c.coordinates.lon), c.name];
}
for (const a of airports) {
  if (!a.code || places[a.code] || !a.country_code || !a.coordinates) continue;
  places[a.code] = [a.city_code || a.code, a.country_code, round(a.coordinates.lat), round(a.coordinates.lon), a.name];
}

function round(n: number) {
  return Math.round(n * 1e4) / 1e4;
}

// Wrong places (Audit 1, 4.3; Audit 4 C67): the hand-checked overrides, then any other place over 500 km outside
// its own country falls back to its city's coordinates. What can't fall back is printed; the export names any a fare uses.
const fixed = fixPlaces(places);
console.log(`overrides: ${fixed.overridden.join(" ")}; fell back to their city: ${fixed.fellBack.length}; still outside their country: ${fixed.stillWrong.join(" ") || "none"}`);

mkdirSync("data", { recursive: true });
writeFileSync("data/geo.json", JSON.stringify({ source: "Travelpayouts static data + OurAirports countries.csv", countries, places }));
console.log(`countries=${Object.keys(countries).length} places=${Object.keys(places).length}`);
