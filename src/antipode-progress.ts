// Antipode progress (Antipode task 9): the cheapest complete round trip that gets closest to the antipode,
// and the best-so-far record. Pure except loadRecord/saveRecord; the nightly export
// (scripts/export-snapshot.ts) writes the result to public/api/antipode.json.
//
// Definitions
// - Complete round trip: starts and ends in DC (DCA/IAD/BWI/WAS). Today that is a round-trip fare from a DC
//   origin (the return leg comes back to the same origin city). One-ways never count.
// - km to go: great-circle km from the trip's closest destination airport to the antipode, with the same
//   point, airport table and formula as the cards (ui/src/antipode.ts), so the numbers match the UI.
//   A trip with several destinations (a chain, or a complete trip from duet/complete-trips) uses its closest one.
// - Closest, with ties: the smallest km to go wins, but trips within PROGRESS.tieKm of the smallest count as
//   the same distance (another airport in the same metro is not progress), and the cheapest of those wins,
//   then the earliest departure. There is no price cap: the record is about distance, so a pricey trip that
//   gets meaningfully closer still wins, and the card shows its price.
// - Best-so-far record: the closest distance any complete round trip has reached, and the first day it was
//   seen. It beats the previous record only by more than PROGRESS.tieKm. Kept in antipode_record (never
//   pruned) and seeded from price_history and the fares table, so the static site needs no browser storage.
import type { DatabaseSync } from "node:sqlite";
import { kmToGo, ANTIPODE } from "../ui/src/antipode";
import { PROGRESS, TIE_RULE, nextRecord, pickClosest, type AntipodeRecord, type Candidate, type ProgressDoc } from "../ui/src/progress/rule";
import { HOME_CITIES } from "./config";
import type { Geo } from "./geo";
import { rejectReason } from "./rejects";
import type { Fare } from "./types";
import type { Fare as ApiFare } from "../ui/src/types";

export type { AntipodeRecord, ProgressDoc };

/** Airport or city code -> [lat, lng] from the static places data. */
export const placeOf = (geo: Geo) => (code: string): [number, number] | null => {
  const p = geo.point(code);
  return p ? [p.lat, p.lon] : null;
};

/** One destination of a trip. */
export interface TripStop {
  airport?: string;
  city: string;
}

/** km to go for a trip: its closest destination. Null when no destination can be placed. */
export function tripKm(stops: TripStop[], geo: Geo): { km: number; stop: TripStop } | null {
  const place = placeOf(geo);
  let best: { km: number; stop: TripStop } | null = null;
  for (const s of stops) {
    const km = kmToGo({ destAirport: s.airport ?? s.city, destCity: s.city }, place);
    if (km != null && (!best || km < best.km)) best = { km, stop: s };
  }
  return best;
}

const isHome = (code: string | undefined) => !!code && HOME_CITIES.has(code);

/**
 * Complete round trips among single fares: observed round-trip fares that leave from DC (city or airport code).
 * Every row in `fares` is a real observed price; nothing estimated or summed from separate searches is read here
 * (no estimates anywhere, Chase, Dec 13).
 */
export function completeRoundTrips(fares: Fare[]): Fare[] {
  return fares.filter((f) => f.returnDate !== null && (isHome(f.originCity) || isHome(f.originAirport)) && f.priceUsd > 0);
}

/** Record candidates from route history ('<origin>-<dest>-rt' -> daily min prices): city-level, one per route. */
export function historyCandidates(history: Map<string, { day: string; price: number }[]> | undefined, geo: Geo): AntipodeRecord[] {
  const out: AntipodeRecord[] = [];
  for (const [key, obs] of history ?? []) {
    const m = key.match(/^([A-Z]{3})-([A-Z]{3})-rt$/);
    if (!m || !isHome(m[1]) || !obs.length) continue;
    const t = tripKm([{ city: m[2] }], geo);
    if (!t) continue;
    const first = obs.reduce((a, b) => (b.day < a.day || (b.day === a.day && b.price < a.price) ? b : a));
    out.push({ km: t.km, price: Math.round(first.price), origin: m[1], destCity: m[2], reachedOn: first.day });
  }
  return out;
}

const dayOf = (iso: string) => iso.slice(0, 10);

/** Record candidate for one fare (seen on its foundAt day, never later than today). */
function fareRecord(f: Fare, km: number, today: string): AntipodeRecord {
  const seen = dayOf(f.foundAt);
  return {
    km,
    price: Math.round(f.priceUsd),
    origin: f.originAirport ?? f.originCity,
    destCity: f.destCity,
    destAirport: f.destAirport ?? f.destCity,
    depart: f.departDate,
    return: f.returnDate ?? undefined,
    reachedOn: seen && seen < today ? seen : today,
  };
}

export interface ProgressInput {
  fares: Fare[];
  geo: Geo;
  now: number;
  history?: Map<string, { day: string; price: number }[]>;
  prev: AntipodeRecord | null;
  /** contract Fare for an internal Fare (export.ts apiFare), so the card gets links and provenance */
  toApi: (f: Fare) => ApiFare;
  asOf?: string;
}

export function buildProgress(input: ProgressInput): { doc: ProgressDoc; record: AntipodeRecord | null } {
  const { geo, now } = input;
  const generatedAt = new Date(now).toISOString();
  const today = generatedAt.slice(0, 10);
  const trips = completeRoundTrips(input.fares.filter((f) => !rejectReason(f, geo, now)));
  const cands: Candidate<Fare>[] = [];
  for (const f of trips) {
    const t = tripKm([{ airport: f.destAirport, city: f.destCity }], geo);
    if (t) cands.push({ item: f, km: t.km, price: f.priceUsd, depart: f.departDate });
  }
  const best = pickClosest(cands);
  const record = nextRecord(input.prev, [
    ...historyCandidates(input.history, geo),
    ...cands.map((c) => fareRecord(c.item, c.km, today)),
  ]);
  const round = (r: AntipodeRecord | null) => (r ? { ...r, km: Math.round(r.km), destCityName: geo.city(r.destCity)?.name ?? r.destCity } : null);
  return {
    record,
    doc: {
      generatedAt,
      asOf: input.asOf ?? generatedAt,
      antipode: { lat: ANTIPODE.lat, lng: ANTIPODE.lng },
      halfEarthKm: Math.round(PROGRESS.halfEarthKm),
      tieKm: PROGRESS.tieKm,
      rule: TIE_RULE,
      closest: best ? { ...input.toApi(best.item), km: Math.round(best.km) } : null,
      trips: cands.length,
      record: round(record),
    },
  };
}

// ---- persistence (antipode_record, migrations/0004_antipode_record.sql) ------------------------------

export function loadRecord(raw: DatabaseSync): AntipodeRecord | null {
  const r = raw.prepare("SELECT * FROM antipode_record WHERE id = 1").get() as Record<string, any> | undefined;
  if (!r) return null;
  return {
    km: r.km,
    price: r.price_usd,
    origin: r.origin,
    destCity: r.dest_city,
    ...(r.dest_airport ? { destAirport: r.dest_airport } : {}),
    ...(r.depart_date ? { depart: r.depart_date } : {}),
    ...(r.return_date ? { return: r.return_date } : {}),
    reachedOn: r.reached_on,
  };
}

export function saveRecord(raw: DatabaseSync, r: AntipodeRecord | null, nowIso: string): void {
  if (!r) return;
  raw.prepare(
    `INSERT INTO antipode_record (id, km, price_usd, origin, dest_city, dest_airport, depart_date, return_date, reached_on, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET km = excluded.km, price_usd = excluded.price_usd, origin = excluded.origin,
       dest_city = excluded.dest_city, dest_airport = excluded.dest_airport, depart_date = excluded.depart_date,
       return_date = excluded.return_date, reached_on = excluded.reached_on, updated_at = excluded.updated_at`,
  ).run(r.km, r.price, r.origin, r.destCity, r.destAirport ?? null, r.depart ?? null, r.return ?? null, r.reachedOn, nowIso);
}
