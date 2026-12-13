// Open-jaw city pair generator: ordered (A = fly into, B = fly home from) pairs of international cities
// within MAX_PAIR_KM great-circle, in the same country or on the same continent.
//
// Universe: cities seen in fare data plus the HUBS list (config.ts). Only cities that can carry a fare can
// form a real or estimated combo, so pairing all ~9,600 city rows in geo.json would add millions of pairs
// with no possible price. generatePairs works on any list, so a wider universe is a one-line change.
import { DOMESTIC_COUNTRIES, HOME_CITIES, HUBS, MAX_PAIR_KM } from "./config";
import { distanceKm, type City, type Geo } from "./geo";
import type { CityPair, Fare } from "./types";

const KM_PER_DEG_LAT = 111.2;

export function generatePairs(cityCodes: Iterable<string>, geo: Geo, maxKm: number = MAX_PAIR_KM): CityPair[] {
  const cities: City[] = [];
  const seen = new Set<string>();
  for (const code of cityCodes) {
    const c = geo.city(code);
    if (!c || seen.has(c.code) || DOMESTIC_COUNTRIES.has(c.country) || HOME_CITIES.has(c.code)) continue;
    seen.add(c.code);
    cities.push(c);
  }
  cities.sort((x, y) => x.lat - y.lat);
  const maxDLat = maxKm / KM_PER_DEG_LAT;
  const out: CityPair[] = [];
  for (let i = 0; i < cities.length; i++) {
    const a = cities[i];
    for (let j = i + 1; j < cities.length && cities[j].lat - a.lat <= maxDLat; j++) {
      const b = cities[j];
      if (a.country !== b.country && a.continent !== b.continent) continue;
      const km = distanceKm(a, b);
      if (km > maxKm) continue;
      out.push({ a: a.code, b: b.code, km }, { a: b.code, b: a.code, km });
    }
  }
  return out.sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

/** Far-end cities from fares (outbound destinations, inbound origins) plus the hub list. */
export function candidateCities(fares: Fare[], geo: Geo, hubs: readonly string[] = HUBS): string[] {
  const s = new Set<string>(hubs);
  for (const f of fares) {
    if (HOME_CITIES.has(f.originCity)) s.add(f.destCity);
    else if (HOME_CITIES.has(f.destCity)) s.add(f.originCity);
  }
  return [...s].filter((c) => {
    const city = geo.city(c);
    return city && !DOMESTIC_COUNTRIES.has(city.country);
  });
}
