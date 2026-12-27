// Leg sources for the trip builder engine (docs/trip-builder-spec.md §4-§5). Every leg is a real cached fare.
//   memoryLegSource   CachedLeg[] in memory (tests, and the base of the two below)
//   sqliteLegSource   Node: fares from SQLite, rejects applied (src/rejects.ts), departures today or later
//   staticLegSource   browser: public/api/legs/<ORIGIN>.json written by the nightly (src/tripbuilder/legs-export.ts)
// Geo and rejects are imported lazily so a browser bundle that only uses staticLegSource doesn't pull
// data/geo.json in.
import { loadFares, type DB } from "../db";
import { ageDays, isShowable } from "../freshness";
import type { Fare } from "../types";
import type { CachedLeg, CityCode, ISODate, LegSource } from "./types";

/** Same retention as scripts/export-snapshot.ts RETENTION_DAYS (fares older than this are pruned). */
export const LEG_RETENTION_DAYS = 120;
const DAY_MS = 86_400_000;

export function fareToLeg(f: Fare, now: number): CachedLeg {
  const leg: CachedLeg = {
    from: f.originCity, to: f.destCity, depart: f.departDate, return: f.returnDate,
    priceUsd: f.priceUsd, airline: f.airline, stops: f.stops, foundAt: f.foundAt,
    seenDaysAgo: Math.max(0, Math.floor((now - Date.parse(f.foundAt)) / DAY_MS)),
  };
  if (f.originAirport) leg.fromAirport = f.originAirport;
  if (f.destAirport) leg.toAirport = f.destAirport;
  if (f.departAt) leg.departAt = f.departAt;
  if (f.durationToMin !== undefined) leg.durationMin = f.durationToMin;
  if (f.link) leg.link = f.link;
  if (f.fit !== undefined) leg.fit = f.fit;
  return leg;
}

/** In-memory source. `covered` = origins that were ever pulled (default: every origin that has a leg). */
export function memoryLegSource(legs: CachedLeg[], covered?: Iterable<CityCode>): LegSource {
  const ow = new Map<string, CachedLeg[]>();
  const rt = new Map<string, CachedLeg[]>();
  const origins = new Set<CityCode>(covered ?? []);
  for (const l of legs) {
    if (!covered) origins.add(l.from);
    const m = l.return === null ? ow : rt;
    const k = `${l.from}|${l.to}`;
    (m.get(k) ?? m.set(k, []).get(k)!).push(l);
  }
  for (const m of [ow, rt]) for (const list of m.values()) list.sort((a, b) => a.depart.localeCompare(b.depart) || a.priceUsd - b.priceUsd);
  return {
    oneWay: (from, to, departFrom, departTo) =>
      (ow.get(`${from}|${to}`) ?? []).filter((l) => l.depart >= departFrom && l.depart <= departTo),
    roundTrip: (from, to, departFrom, departTo, returnFrom, returnTo) =>
      (rt.get(`${from}|${to}`) ?? []).filter((l) => l.depart >= departFrom && l.depart <= departTo && l.return! >= returnFrom && l.return! <= returnTo),
    covers: (from) => origins.has(from),
  };
}

/** Node: every non-rejected cached fare departing `today` or later, found within the retention window. */
export async function sqliteLegSource(db: DB, today: ISODate): Promise<LegSource> {
  const [{ createGeo }, { rejectReason }] = await Promise.all([import("../geo"), import("../rejects")]);
  const geo = createGeo();
  const now = Date.parse(`${today}T12:00:00Z`);
  const fares = await loadFares(db, today, new Date(now - LEG_RETENTION_DAYS * DAY_MS).toISOString());
  const legs = fares.filter((f) => rejectReason(f, geo, now) === null).map((f) => fareToLeg(f, now));
  const { results } = await db.prepare("SELECT DISTINCT origin_city o FROM fares").all<{ o: string }>();
  return memoryLegSource(legs, results.map((r) => r.o));
}

/** One origin's file: CachedLeg[], or an index of month files when the origin was split (> 500 KB). */
export type LegFile = CachedLeg[] | { origin: CityCode; months: string[] };

/**
 * Browser: fetches legs/<ORIGIN>.json (path relative to public/api/) for each origin. An origin whose file
 * is missing counts as never pulled (covers() = false), which the engine reports as waiting, not "no flights".
 */
export async function staticLegSource(fetchJson: (path: string) => Promise<unknown>, origins: CityCode[], now: () => number = Date.now): Promise<LegSource> {
  const legs: CachedLeg[] = [];
  const covered: CityCode[] = [];
  await Promise.all([...new Set(origins)].map(async (o) => {
    let doc: LegFile;
    try {
      doc = (await fetchJson(`legs/${o}.json`)) as LegFile;
    } catch {
      return;
    }
    if (Array.isArray(doc)) legs.push(...doc);
    else if (doc && Array.isArray(doc.months)) {
      const parts = await Promise.all(doc.months.map((m) => fetchJson(`legs/${o}/${m}.json`).catch(() => [])));
      for (const p of parts) if (Array.isArray(p)) legs.push(...(p as CachedLeg[]));
    } else return;
    covered.push(o);
  }));
  // A build can be days old by the time you look: over 7 days, or undated, is not a price (Audit 1 2.3 e, Audit 4 C16).
  const t = now();
  const shown = legs.filter((l) => isShowable(l.foundAt, t)).map((l) => ({ ...l, seenDaysAgo: ageDays(l.foundAt, t) }));
  return memoryLegSource(shown, covered);
}
