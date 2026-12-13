// One-off: the list of countries with a commercial airport, and per country the cities the nightly fill
// searches (src/search.ts), ranked. Built from the same Travelpayouts static airports.json that
// scripts/build-geo.ts trims into data/geo.json (raw file: https://api.travelpayouts.com/data/en/airports.json).
//
//   npx tsx scripts/build-commercial.ts [rawDir]     (default spike-output/geo-raw)
//
// A "commercial airport" is a row with iata_type == "airport" and flightable == true (Travelpayouts marks
// an airport flightable when it appears in airline schedules it sells). Heliports, rail stations, bus
// stations and harbours with IATA codes are excluded. The city must also resolve in data/geo.json.
// Cities per country are ranked by the number of commercial airports in the city (multi-airport metros
// first), then an airport named "International", then code. At most MAX_CITIES per country are kept.
// This static order is only a tiebreak: src/search.ts puts hub cities and cities already seen in fare data
// first at run time (the static file has no size signal; routes.json was not available when this was built).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MAX_CITIES = 12;
const rawDir = process.argv[2] ?? "spike-output/geo-raw";
const airports: { code: string; city_code: string; country_code: string; name: string; iata_type: string; flightable: boolean }[] =
  JSON.parse(readFileSync(join(rawDir, "airports.json"), "utf8"));
const geo = JSON.parse(readFileSync("data/geo.json", "utf8")) as { places: Record<string, [string, string, number, number, string]> };

const byCountry = new Map<string, Map<string, { intl: boolean; n: number }>>();
let kept = 0;
for (const a of airports) {
  if (a.iata_type !== "airport" || !a.flightable || !a.country_code) continue;
  const city = a.city_code || a.code;
  const row = geo.places[city] ?? geo.places[a.code];
  if (!row) continue;
  const cityCode = row[0];
  const cc = geo.places[cityCode]?.[1] ?? row[1];
  kept++;
  const m = byCountry.get(cc) ?? byCountry.set(cc, new Map()).get(cc)!;
  const cur = m.get(cityCode) ?? { intl: false, n: 0 };
  cur.n++;
  if (/international/i.test(a.name)) cur.intl = true;
  m.set(cityCode, cur);
}

const countries: Record<string, { airports: number; cities: string[] }> = {};
for (const [cc, m] of [...byCountry].sort(([a], [b]) => a.localeCompare(b))) {
  const ranked = [...m].sort(([ca, a], [cb, b]) => b.n - a.n || Number(b.intl) - Number(a.intl) || ca.localeCompare(cb));
  countries[cc] = { airports: [...m.values()].reduce((s, x) => s + x.n, 0), cities: ranked.slice(0, MAX_CITIES).map(([c]) => c) };
}

writeFileSync(
  "data/commercial-airports.json",
  JSON.stringify({
    source: "Travelpayouts static airports.json (same source as data/geo.json)",
    rule: 'iata_type == "airport" && flightable == true, city resolvable in data/geo.json',
    ranking: `airports per city, then an airport named "International", then code; top ${MAX_CITIES} cities per country`,
    countries,
  }) + "\n",
);
console.log(`airports=${kept} countries=${Object.keys(countries).length} cities=${Object.values(countries).reduce((s, c) => s + c.cities.length, 0)}`);
