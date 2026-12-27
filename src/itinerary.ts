// What a fare's Aviasales link says about its flights (Audit 1, 4.3 and 4.4; Audit 2, 4.6; Audit 4 C22, C23, C66).
// The link's `t=` part lists, per direction, the departure and arrival as local clock times, the minutes of
// flying and every airport the trip touches. Nothing here guesses: a link that can't be read whole is null.
// Owned by Data. Light on purpose (no geo.json import), so the phone can import it too.

export interface ItinLeg {
  /** local clock time at the origin, "2027-03-22T16:00" */
  departs: string;
  /** local clock time at the destination */
  arrives: string;
  /** minutes from departure to arrival, as the link states them */
  minutes: number;
  /** every airport in order, "DCA", "YUL", "LIS" */
  airports: string[];
}

/** Anything that can say where an airport is. `createGeo()` fits. */
export type PointOf = { point(code: string): { lat: number; lon: number } | undefined };

/** Closer than this in mid-trip = by road. Longest transfer in the data: 87 km. Shortest mid-trip flight: 151 km. */
export const GROUND_KM = 120;
const DAY_MS = 86_400_000;
const wall = (epoch: string) => new Date(Number(epoch) * 1000).toISOString().slice(0, 16);

export function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** The link's flights, one entry per direction. null when it can't be read whole, never a guess. */
export function parseItinerary(link: string | null | undefined): ItinLeg[] | null {
  const t = link?.match(/[?&]t=[A-Z0-9]{2}([^&_]+)/)?.[1];
  if (!t || !/^(\d{26}([A-Z]{3}){2,})+$/.test(t)) return null;
  return [...t.matchAll(/(\d{10})(\d{10})(\d{6})((?:[A-Z]{3})+)/g)].map((m) => ({
    departs: wall(m[1]), arrives: wall(m[2]), minutes: Number(m[3]), airports: m[4].match(/.{3}/g)!,
  }));
}

/** The two-letter carrier the link was sold under ("LX"). null = no readable link. */
export const linkCarrier = (link: string | null | undefined): string | null => link?.match(/[?&]t=([A-Z0-9]{2})\d/)?.[1] ?? null;

/** [["LHR","STN"]] = land at Heathrow, leave from Stansted. Pairs closer than GROUND_KM in mid-trip. */
export function airportChanges(leg: ItinLeg, geo: PointOf): [string, string][] {
  const a = leg.airports, out: [string, string][] = [];
  for (let i = 1; i < a.length - 2; i++) {
    const p = geo.point(a[i]), q = geo.point(a[i + 1]);
    if (p && q && km(p, q) < GROUND_KM) out.push([a[i], a[++i]]);
  }
  return out;
}

/** Stops on one direction: an airport change by road isn't a stop (C23). Use this everywhere, never airports - 2. */
export const stopsOf = (leg: ItinLeg, geo: PointOf) => leg.airports.length - 2 - airportChanges(leg, geo).length;

/** Every road change of a fare, one list per direction; null when there are none or the link can't be read. */
export function changesOf(link: string | null | undefined, geo: PointOf): [string, string][][] | null {
  const legs = parseItinerary(link);
  if (!legs) return null;
  const all = legs.map((l) => airportChanges(l, geo));
  return all.some((c) => c.length) ? all : null;
}

/** Days between leaving and landing, local clocks: 0 the same day, 1 shows as "+1" (C66). */
export const landingDays = (leg: ItinLeg) =>
  Math.round((Date.parse(`${leg.arrives.slice(0, 10)}T00:00:00Z`) - Date.parse(`${leg.departs.slice(0, 10)}T00:00:00Z`)) / DAY_MS);

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * The day the first flight lands (A1 4.4). From the link when it can be read; otherwise leave room: the next day
 * for a nonstop, two days for anything else. `duration_to` counts flying time only, so it is never used.
 */
export function arrivalDate(f: { link?: string | null; departDate: string; stops: number }): string {
  const leg = parseItinerary(f.link)?.[0];
  return leg ? leg.arrives.slice(0, 10) : addDays(f.departDate, f.stops === 0 ? 1 : 2);
}

/** Longest direction a normal trip should take: flying time at 480 mph plus 10 hours for stops. Ranks trips, never prices them. */
export const capMinutes = (miles: number) => Math.round((miles / 480 + 10) * 60);

/**
 * C22 and C23: 0 a trip you'd take, 1 times unknown, 2 long, 2+ stops, or a change of airports by road.
 * `miles` is the great-circle distance between the trip's two ends. Ranks trips; never hides or prices one.
 */
export function fitOf(link: string | null | undefined, miles: number, geo: PointOf, maxStops = 1): 0 | 1 | 2 {
  const legs = parseItinerary(link);
  if (!legs?.length) return 1;
  const ok = legs.every((l) => airportChanges(l, geo).length === 0 && stopsOf(l, geo) <= maxStops && l.minutes <= capMinutes(miles));
  return ok ? 0 : 2;
}

/** Bag terms the seller put in the link (A2 4.6). checked 0 means "not stated", never "not included". */
export function statedBags(link: string | null | undefined): { carryOn: boolean; checked: number } | null {
  const k = link?.match(/static_fare_key=([^&]+)/)?.[1];
  let s: string;
  try {
    s = k ? decodeURIComponent(k) : "";
  } catch {
    return null;
  }
  const m = s && /\|H(\d).*?\|L(\d)(?:_(\d))?/.exec(s);
  return m ? { carryOn: m[1] !== "0", checked: m[2] === "0" ? 0 : Number(m[3] ?? 1) } : null;
}
