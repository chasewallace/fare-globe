// IATA city/airport code -> city, country, continent, coordinates, from the bundled data/geo.json.
import { readFileSync } from "node:fs";

type Geo = {
  countries: Record<string, { name: string; continent: string }>;
  places: Record<string, [string, string, number, number, string]>;
};
const geo: Geo = JSON.parse(readFileSync(new URL("../../data/geo.json", import.meta.url), "utf8"));

export interface Place {
  code: string;
  city: string; // metro/city code (e.g. EZE -> BUE)
  country: string; // ISO-2
  countryName: string;
  continent: string; // AF AN AS EU NA OC SA
  lat: number;
  lon: number;
  name: string;
}

export function lookup(code: string | undefined): Place | undefined {
  if (!code) return undefined;
  const p = geo.places[code.toUpperCase()];
  if (!p) return undefined;
  const [city, country, lat, lon, name] = p;
  const c = geo.countries[country];
  // Prefer the city's own coordinates when the code is an airport.
  const cityRow = geo.places[city];
  return {
    code: code.toUpperCase(),
    city,
    country,
    countryName: c?.name ?? country,
    continent: c?.continent ?? "??",
    lat: cityRow ? cityRow[2] : lat,
    lon: cityRow ? cityRow[3] : lon,
    name: cityRow ? cityRow[4] : name,
  };
}

export const isUS = (code: string | undefined) => lookup(code)?.country === "US";

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
