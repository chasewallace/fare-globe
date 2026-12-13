// Antipode features (docs/antipode-v1.md). Pure parts are unit-tested in antipode.test.ts.
import type { Fare } from "./types";

/** Chase's antipode: the point opposite Washington DC, in the Indian Ocean SW of Perth. */
export const ANTIPODE = { lat: -38.907, lng: 102.963 } as const;

const EARTH_KM = 6371.0088; // mean Earth radius

/** Great-circle distance in km. */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r;
  const dLng = (lng2 - lng1) * r;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

export const kmToAntipode = (lat: number, lng: number) => haversineKm(lat, lng, ANTIPODE.lat, ANTIPODE.lng);

/**
 * Airport coordinates for the codes where the static places file holds the city center rather than
 * the airport (the IATA city and airport codes are the same). These are the airports nearest the
 * antipode, where a few km matter for the km-to-go line. Source: OurAirports.
 */
export const AIRPORT_COORDS: Record<string, [number, number]> = {
  PER: [-31.9403, 115.9669],
  MEL: [-37.6733, 144.8433],
  ADL: [-34.945, 138.5306],
  SYD: [-33.9461, 151.1772],
  BNE: [-27.3842, 153.1175],
  DRW: [-12.4147, 130.8767],
  AKL: [-37.0081, 174.7917],
  CHC: [-43.4894, 172.5322],
};

/**
 * km to go for a fare: the backend's `km` when sent, else computed from the destination airport.
 * `place` looks an IATA code up in the static places file. Null when the airport is unknown.
 */
export function kmToGo(
  f: Pick<Fare, "destAirport" | "destCity"> & { km?: number },
  place: (code: string) => [number, number] | null,
): number | null {
  if (typeof f.km === "number" && Number.isFinite(f.km)) return f.km;
  const p = AIRPORT_COORDS[f.destAirport] ?? place(f.destAirport) ?? AIRPORT_COORDS[f.destCity] ?? place(f.destCity);
  return p ? kmToAntipode(p[0], p[1]) : null;
}

/** "1,408 km" */
export const formatKmToGo = (km: number) => `${Math.round(km).toLocaleString("en-US")} km`;

/**
 * Antipode Ladder: the Pareto staircase of price against km-to-go. A rung is kept only if nothing
 * cheaper (or equal) gets as close or closer. Returned cheapest first, so each rung costs more and
 * gets closer than the one before.
 */
export function ladder<T extends { price: number; km: number }>(points: T[]): T[] {
  const xs = points.filter((p) => Number.isFinite(p.price) && Number.isFinite(p.km));
  xs.sort((a, b) => a.price - b.price || a.km - b.km);
  const out: T[] = [];
  let best = Infinity;
  for (const p of xs) {
    if (p.km < best) {
      out.push(p);
      best = p.km;
    }
  }
  return out;
}

/** Whole days from a to b (YYYY-MM-DD, UTC). */
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

/**
 * A stitched two-ticket rung is valid when ticket 1 is a round trip from DC to the hub, ticket 2 is a
 * round trip from the hub, and ticket 2 sits strictly inside ticket 1's dates (leaves after the day
 * ticket 1 leaves DC, comes back before the day ticket 1 flies home). The UI drops a rung that fails
 * this, so a backend mistake can't show an impossible trip.
 */
export function isNested(outer: Pick<Fare, "depart" | "return" | "destAirport" | "destCity">, inner: Pick<Fare, "depart" | "return" | "originAirport">): boolean {
  if (!outer.return || !inner.return) return false;
  if (inner.originAirport !== outer.destAirport && inner.originAirport !== outer.destCity) return false;
  return dayDiff(outer.depart, inner.depart) >= 1 && dayDiff(inner.return, outer.return) >= 1;
}

/** Pairs DC round trips to hubs with hub round trips nested inside them; cheapest pair per destination airport. */
export function stitch(dcFares: Fare[], hubFares: Fare[]): { legs: [Fare, Fare]; total: number; via: string }[] {
  const best = new Map<string, { legs: [Fare, Fare]; total: number; via: string }>();
  for (const a of dcFares) {
    for (const b of hubFares) {
      if (!isNested(a, b)) continue;
      const total = a.price + b.price;
      const cur = best.get(b.destAirport);
      if (!cur || total < cur.total) best.set(b.destAirport, { legs: [a, b], total, via: a.destAirport });
    }
  }
  return [...best.values()].sort((x, y) => x.total - y.total);
}
