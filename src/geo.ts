// Worker-safe geo lookup over the bundled data/geo.json (no fs).
import geoJson from "../data/geo.json";

export interface GeoData {
  countries: Record<string, { name: string; continent: string }>;
  places: Record<string, [string, string, number, number, string]>; // code -> [city, country, lat, lon, name]
}

export interface City {
  code: string; // city code
  country: string;
  continent: string;
  lat: number;
  lon: number;
  name: string;
}

export interface Geo {
  /** City for a city or airport code (airport -> its metro city). */
  city(code: string | undefined): City | undefined;
  /** City code for any code; falls back to the input. */
  cityCode(code: string): string;
  /** Every code whose place row is its own city (i.e. a city row). */
  allCityCodes(): string[];
  /** The code's own coordinates (an airport's, not its metro city's). */
  point(code: string): { lat: number; lon: number } | undefined;
  /** True for a known IATA airport or city code. */
  isKnown(code: string | undefined): boolean;
  /** ISO country code -> name, every country in the data. */
  countryNames(): Record<string, string>;
}

export function createGeo(data: GeoData = geoJson as unknown as GeoData): Geo {
  const cache = new Map<string, City | undefined>();
  const city = (code: string | undefined): City | undefined => {
    if (!code) return undefined;
    const k = code.toUpperCase();
    if (cache.has(k)) return cache.get(k);
    const p = data.places[k];
    let out: City | undefined;
    if (p) {
      const cityCode = p[0];
      const row = data.places[cityCode] ?? p;
      const c = data.countries[row[1]];
      out = { code: cityCode, country: row[1], continent: c?.continent ?? "??", lat: row[2], lon: row[3], name: row[4] };
    }
    cache.set(k, out);
    return out;
  };
  return {
    city,
    cityCode: (code) => city(code)?.code ?? code.toUpperCase(),
    allCityCodes: () => Object.entries(data.places).filter(([k, v]) => v[0] === k).map(([k]) => k),
    point: (code) => {
      const p = data.places[code.toUpperCase()];
      return p ? { lat: p[2], lon: p[3] } : undefined;
    },
    isKnown: (code) => !!code && /^[A-Z]{3}$/.test(code) && code in data.places,
    countryNames: () => Object.fromEntries(Object.entries(data.countries).map(([cc, c]) => [cc, c.name])),
  };
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
