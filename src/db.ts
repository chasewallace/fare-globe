// D1 access. Only uses prepare/bind/run/all/first/batch, so tests can back it with node:sqlite.
import type { Combo, CountryBest, Fare, RouteState, CityPair } from "./types";

export interface Stmt {
  bind(...values: unknown[]): Stmt;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}
export interface DB {
  prepare(sql: string): Stmt;
  batch(stmts: Stmt[]): Promise<unknown>;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const ms = (s: unknown) => (s === null || s === undefined ? null : Date.parse(String(s)));

/** Upsert fares. An existing key is only overwritten by an observation that is at least as recent. */
export async function upsertFares(db: DB, fares: Fare[]): Promise<void> {
  if (!fares.length) return;
  const sql = `INSERT INTO fares (origin_city, dest_city, depart_date, return_date, airline, stops, market, price_usd, found_at, pulled_at,
      origin_airport, dest_airport, depart_at, duration_to_min, source, link)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (origin_city, dest_city, depart_date, return_date, airline, stops, market) DO UPDATE SET
      price_usd = excluded.price_usd, found_at = excluded.found_at, pulled_at = excluded.pulled_at,
      origin_airport = excluded.origin_airport, dest_airport = excluded.dest_airport, depart_at = excluded.depart_at,
      duration_to_min = excluded.duration_to_min, source = excluded.source, link = excluded.link
    WHERE excluded.found_at >= fares.found_at`;
  const stmts = fares.map((f) =>
    db.prepare(sql).bind(
      f.originCity, f.destCity, f.departDate, f.returnDate ?? "", f.airline, f.stops, f.market, f.priceUsd, f.foundAt, f.pulledAt,
      f.originAirport ?? null, f.destAirport ?? null, f.departAt ?? null, f.durationToMin ?? null, f.source, f.link ?? null,
    ),
  );
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
}

/** Fares departing on/after `fromDate` and found within `maxAgeDays`. */
export async function loadFares(db: DB, fromDate: string, minFoundAt: string): Promise<Fare[]> {
  const { results } = await db
    .prepare("SELECT * FROM fares WHERE depart_date >= ? AND found_at >= ?")
    .bind(fromDate, minFoundAt)
    .all<any>();
  return results.map((r) => ({
    originCity: r.origin_city, destCity: r.dest_city, departDate: r.depart_date, returnDate: r.return_date || null,
    airline: r.airline, stops: r.stops, market: r.market, priceUsd: r.price_usd, foundAt: r.found_at, pulledAt: r.pulled_at,
    originAirport: r.origin_airport ?? undefined, destAirport: r.dest_airport ?? undefined, departAt: r.depart_at ?? undefined,
    durationToMin: r.duration_to_min ?? undefined, source: r.source, link: r.link ?? undefined,
  }));
}

export async function loadRoutes(db: DB): Promise<RouteState[]> {
  const { results } = await db.prepare("SELECT * FROM route_state").all<any>();
  return results.map((r) => ({
    key: r.route_key, kind: r.kind, origin: r.origin ?? undefined, destination: r.destination ?? undefined, month: r.month ?? undefined,
    oneWay: r.one_way === null ? undefined : !!r.one_way, market: r.market, value: r.value, lastPulled: ms(r.last_pulled),
    emptyStreak: r.empty_streak, nextDue: ms(r.next_due), volatility: r.volatility, lastMinPrice: r.last_min_price ?? null, pulls: r.pulls,
  }));
}

export async function saveRoutes(db: DB, routes: RouteState[]): Promise<void> {
  const sql = `INSERT INTO route_state (route_key, kind, origin, destination, month, one_way, market, value, last_pulled, empty_streak, next_due, volatility, last_min_price, pulls)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (route_key) DO UPDATE SET value = excluded.value, last_pulled = excluded.last_pulled, empty_streak = excluded.empty_streak,
      next_due = excluded.next_due, volatility = excluded.volatility, last_min_price = excluded.last_min_price, pulls = excluded.pulls, market = excluded.market`;
  const stmts = routes.map((r) =>
    db.prepare(sql).bind(
      r.key, r.kind, r.origin ?? null, r.destination ?? null, r.month ?? null, r.oneWay === undefined ? null : r.oneWay ? 1 : 0, r.market,
      r.value, iso(r.lastPulled), r.emptyStreak, iso(r.nextDue), r.volatility, r.lastMinPrice, r.pulls,
    ),
  );
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
}

export interface Ledger {
  day: string;
  scheduled: number;
  reserve: number;
}

export async function getLedger(db: DB, day: string): Promise<Ledger> {
  const r = await db.prepare("SELECT day, scheduled, reserve FROM call_ledger WHERE day = ?").bind(day).first<Ledger>();
  return r ?? { day, scheduled: 0, reserve: 0 };
}

export async function addToLedger(db: DB, day: string, scheduled: number, reserve: number, nowIso: string): Promise<void> {
  await db
    .prepare(`INSERT INTO call_ledger (day, scheduled, reserve, updated_at) VALUES (?,?,?,?)
      ON CONFLICT (day) DO UPDATE SET scheduled = scheduled + excluded.scheduled, reserve = reserve + excluded.reserve, updated_at = excluded.updated_at`)
    .bind(day, scheduled, reserve, nowIso)
    .run();
}

export async function getCursor(db: DB, day: string): Promise<{ queue: string[]; cursor: number } | null> {
  const r = await db.prepare("SELECT queue_json, cursor FROM pull_cursor WHERE day = ?").bind(day).first<any>();
  return r ? { queue: JSON.parse(r.queue_json), cursor: r.cursor } : null;
}

export async function setCursor(db: DB, day: string, queue: string[], cursor: number): Promise<void> {
  await db
    .prepare("INSERT INTO pull_cursor (day, queue_json, cursor) VALUES (?,?,?) ON CONFLICT (day) DO UPDATE SET queue_json = excluded.queue_json, cursor = excluded.cursor")
    .bind(day, JSON.stringify(queue), cursor)
    .run();
}

export async function replacePairs(db: DB, pairs: CityPair[]): Promise<void> {
  const stmts = [db.prepare("DELETE FROM city_pairs"), ...pairs.map((p) => db.prepare("INSERT INTO city_pairs (a_city, b_city, km) VALUES (?,?,?)").bind(p.a, p.b, Math.round(p.km)))];
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
}

export async function replaceCombos(db: DB, combos: Combo[], nowIso: string): Promise<void> {
  const sql = `INSERT INTO combos (a_city, b_city, month, kind, total_usd, out_price_usd, in_price_usd, out_date, in_date, out_airline, in_airline,
      out_market, in_market, flexible_dates, estimate, age_days, stale, label, km, computed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;
  const stmts = [
    db.prepare("DELETE FROM combos"),
    ...combos.map((c) =>
      db.prepare(sql).bind(
        c.a, c.b, c.month, c.kind, c.totalUsd, c.outPriceUsd, c.inPriceUsd, c.out?.departDate ?? null, c.inb?.departDate ?? null,
        c.out?.airline ?? null, c.inb?.airline ?? null, c.out?.market ?? null, c.inb?.market ?? null, c.flexibleDates ? 1 : 0, c.estimate ? 1 : 0,
        c.ageDays, c.stale ? 1 : 0, c.label, Math.round(c.km), nowIso,
      ),
    ),
  ];
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
}

export async function replaceCountryBest(db: DB, rows: CountryBest[], nowIso: string): Promise<void> {
  const sql = `INSERT INTO country_best (country, month, price_usd, dest_city, trip, depart_date, return_date, airline, age_days, stale, computed_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`;
  const stmts = [
    db.prepare("DELETE FROM country_best"),
    ...rows.map((r) => db.prepare(sql).bind(r.country, r.month, r.priceUsd, r.destCity, r.trip, r.departDate, r.returnDate, r.airline, r.ageDays, r.stale ? 1 : 0, nowIso)),
  ];
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
}
