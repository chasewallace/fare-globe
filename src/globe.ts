// Globe layer: cheapest international outbound fare (one-way or round trip) per destination country per month.
import { DOMESTIC_COUNTRIES, HOME_CITIES, STALE_DAYS } from "./config";
import type { Geo } from "./geo";
import { ageDays } from "./join";
import type { CountryBest, Fare } from "./types";

export function cheapestPerCountry(fares: Fare[], geo: Geo, now: number): CountryBest[] {
  const today = new Date(now).toISOString().slice(0, 10);
  const best = new Map<string, CountryBest>();
  for (const f of fares) {
    if (!HOME_CITIES.has(f.originCity) || f.departDate < today) continue;
    const country = geo.city(f.destAirport ?? f.destCity)?.country ?? geo.city(f.destCity)?.country;
    if (!country || DOMESTIC_COUNTRIES.has(country)) continue;
    const month = f.departDate.slice(0, 7);
    const k = `${country}|${month}`;
    const cur = best.get(k);
    // Cheapest wins; on a tie prefer the fresher observation.
    if (cur && (cur.priceUsd < f.priceUsd || (cur.priceUsd === f.priceUsd && cur.ageDays <= ageDays(f.foundAt, now)))) continue;
    const age = ageDays(f.foundAt, now);
    best.set(k, {
      country, month, priceUsd: f.priceUsd, destCity: f.destCity, trip: f.returnDate ? "RT" : "OW", departDate: f.departDate,
      returnDate: f.returnDate, airline: f.airline, ageDays: age, stale: age > STALE_DAYS,
    });
  }
  return [...best.values()].sort((a, b) => a.month.localeCompare(b.month) || a.priceUsd - b.priceUsd);
}
