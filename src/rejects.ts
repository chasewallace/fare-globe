// Hard rejects (docs/antipode-v1.md "Verification"). A rejected fare never reaches any output.
//   under-min-price  international fare under $50; a hop between two non-DC cities at most HOPS.maxKm apart
//                    (Madrid -> Lisbon) under HOPS.shortHopMinUsd, since budget airlines sell those for $20-40
//   too-fast         flight time shorter than great-circle distance / 900 km/h + 45 min per stop
//   past-date        departure before today, or return before departure
//   bad-iata         origin/destination (city or airport) not a known 3-letter IATA code
//   link-mismatch    the fare's own Aviasales link flies another day out, day home or airport than the fare says
//                    (Audit 1 4.3, Audit 4 P0.7). A link that can't be read is left alone; a stop count that
//                    disagrees is not a reason (a mid-trip island hop under 120 km looks like a transfer).
import { DOMESTIC_COUNTRIES, HOME_CITIES, HOPS } from "./config";
import { distanceKm, type Geo } from "./geo";
import { parseItinerary } from "./itinerary";
import type { Fare } from "./types";

export type RejectReason = "under-min-price" | "too-fast" | "past-date" | "bad-iata" | "link-mismatch";

export const MIN_INTL_PRICE_USD = 50;
export const MAX_SPEED_KMH = 900;
export const MIN_PER_STOP_MIN = 45;

const IATA = /^[A-Z]{3}$/;

/** Minimum plausible flight time in minutes for a distance and number of stops (unknown stops = 0). */
export const minDurationMin = (km: number, stops: number) => (km / MAX_SPEED_KMH) * 60 + MIN_PER_STOP_MIN * Math.max(0, stops);

export function rejectReason(f: Fare, geo: Geo, now: number): RejectReason | null {
  for (const code of [f.originCity, f.destCity, f.originAirport, f.destAirport]) {
    if (code === undefined) continue;
    if (!IATA.test(code) || !geo.isKnown(code)) return "bad-iata";
  }
  const today = new Date(now).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.departDate) || f.departDate < today) return "past-date";
  if (f.returnDate !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(f.returnDate) || f.returnDate < f.departDate)) return "past-date";

  const [out, back] = parseItinerary(f.link) ?? [];
  if (out && (out.departs.slice(0, 10) !== f.departDate || (back?.departs.slice(0, 10) ?? null) !== f.returnDate ||
    (f.originAirport && out.airports[0] !== f.originAirport) || (f.destAirport && out.airports.at(-1) !== f.destAirport))) return "link-mismatch";

  const from = geo.city(f.originAirport ?? f.originCity);
  const to = geo.city(f.destAirport ?? f.destCity);
  const intl = !!from && !!to && from.country !== to.country &&
    !(DOMESTIC_COUNTRIES.has(from.country) && DOMESTIC_COUNTRIES.has(to.country));
  if (intl && f.priceUsd < minIntlPrice(f, from!, to!)) return "under-min-price";

  if (f.durationToMin !== undefined && from && to) {
    // Use airport coordinates when known (city centroids otherwise).
    const a = airportPoint(geo, f.originAirport) ?? from;
    const b = airportPoint(geo, f.destAirport) ?? to;
    if (f.durationToMin < minDurationMin(distanceKm(a, b), f.stops)) return "too-fast";
  }
  return null;
}

/** $50 for anything touching DC; HOPS.shortHopMinUsd for a short hop between two non-DC cities. */
export function minIntlPrice(f: Fare, from: { lat: number; lon: number }, to: { lat: number; lon: number }): number {
  const touchesHome = HOME_CITIES.has(f.originCity) || HOME_CITIES.has(f.destCity);
  if (touchesHome) return MIN_INTL_PRICE_USD;
  return distanceKm(from, to) <= HOPS.maxKm ? HOPS.shortHopMinUsd : MIN_INTL_PRICE_USD;
}

function airportPoint(geo: Geo, code: string | undefined): { lat: number; lon: number } | undefined {
  return code ? geo.point(code) : undefined;
}
