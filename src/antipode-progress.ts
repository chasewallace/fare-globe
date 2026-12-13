// Antipode progress (Antipode task 9): the cheapest complete round trip that gets closest to the antipode,
// and the best-so-far record. Pure except loadRecord/saveRecord; the nightly export
// (scripts/export-snapshot.ts) writes the result to public/api/antipode.json.
//
// Definitions
// - Complete trip: starts and ends in DC (DCA/IAD/BWI/WAS), priced only from real observed fares, exactly as the
//   rest of the app (src/complete.ts): a real round-trip ticket, or "2 tickets" (a real one-way out and a real
//   one-way home from the same city, 3-21 days later). A bare one-way never counts.
// - km to go: great-circle km from the trip's closest destination airport to the antipode, with the same
//   point, airport table and formula as the cards (ui/src/antipode.ts), so the numbers match the UI.
//   For 2 tickets that is the city the outbound flies to (the inbound leaves from the same city).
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
import { countryCands, tripFare, type Cand } from "./complete";
import { HOME_CITIES } from "./config";
import { outboundByCountry } from "./coverage";
import type { Geo } from "./geo";
import { indexLegs } from "./join";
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
 * Every complete trip today (src/complete.ts candidates, all countries): real round trips from DC and "2 tickets"
 * pairs. Every price is a sum of real observed fares (no estimates anywhere, Chase, Dec 13).
 */
export function completeTrips(fares: Fare[], geo: Geo, now: number): Cand[] {
  const today = new Date(now).toISOString().slice(0, 10);
  const idx = indexLegs(fares, now);
  const out: Cand[] = [];
  for (const [cc, outbound] of outboundByCountry(fares, geo, today)) {
    for (const c of countryCands({ geo, idx, now }, cc, outbound)) if (c.total > 0 && c.fares.every((f) => f.priceUsd > 0)) out.push(c);
  }
  return out;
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

/** Record candidate for one complete trip: reached the day its last piece was seen (never later than today). */
function tripRecord(c: Cand, km: number, today: string): AntipodeRecord {
  const f = c.fares[0];
  const seen = c.fares.map((x) => dayOf(x.foundAt)).sort().at(-1) ?? today;
  return {
    km,
    price: Math.round(c.total),
    origin: f.originAirport ?? f.originCity,
    destCity: f.destCity,
    destAirport: f.destAirport ?? f.destCity,
    depart: c.depart,
    return: c.ret,
    reachedOn: seen && seen < today ? seen : today,
  };
}

export interface ProgressInput {
  fares: Fare[];
  geo: Geo;
  now: number;
  history?: Map<string, { day: string; price: number }[]>;
  prev: AntipodeRecord | null;
  /** contract Fare for one internal fare (export.ts apiFare); the trip's pieces are built from it (complete.ts tripFare) */
  toApi: (f: Fare) => ApiFare;
  asOf?: string;
}

export function buildProgress(input: ProgressInput): { doc: ProgressDoc; record: AntipodeRecord | null } {
  const { geo, now } = input;
  const generatedAt = new Date(now).toISOString();
  const today = generatedAt.slice(0, 10);
  const trips = completeTrips(input.fares.filter((f) => !rejectReason(f, geo, now)), geo, now);
  const cands: Candidate<Cand>[] = [];
  for (const c of trips) {
    const f = c.fares[0];
    const t = tripKm([{ airport: f.destAirport, city: f.destCity }], geo);
    if (t) cands.push({ item: c, km: t.km, price: c.total, depart: c.depart });
  }
  const best = pickClosest(cands);
  const record = nextRecord(input.prev, [
    ...historyCandidates(input.history, geo),
    ...cands.map((c) => tripRecord(c.item, c.km, today)),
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
      closest: best ? { ...tripFare({ geo, now, months: [], fares: input.fares, toApi: input.toApi }, best.item), km: Math.round(best.km) } : null,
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
