// Dates pull (docs/dates-anywhere.md): more real dates per route, so a date filter or a month in the
// Anywhere list has trips to show. Behind DATES_PULL.enabled (off by default).
//
// The Travelpayouts cache keeps quotes from other people's searches. The sweep asks it with unique=true,
// which returns ONE row per destination per month: that is why 99% of round-trip route-months in the Dec 13
// snapshot had a single date pair. Per-route calls (unique=false, no departure_at) return every cached date for
// the route at once: on Dec 13 they averaged 2.7 dates per route-month for one-ways (max 24) against 1.0 from the
// sweep. So this phase spends calls on routes that already have fares, cheapest countries first:
//
//   per city: rt WAS -> city, ow city -> WAS (the leg home; WAS route queries include BWI arrivals),
//             ow WAS -> city, rt BWI -> city (only where a BWI fare was seen)
//
// Rotation: round-robin over countries in price order, one cell per country per round. A cell with rows is
// asked again after DATES_PULL.recheckHours, an empty one after recheckEmptyDays. Refresh runs (several a day)
// only touch the refreshTop cheapest countries, with a shorter recheck, so the top of the list is re-read
// from the cache more often. Every call counts in call_ledger with everything else.
//
// No estimates: this only pulls real fares into the same `fares` table; complete trips are built from them by
// src/complete.ts exactly as before.
import { DATES_PULL, DOMESTIC_COUNTRIES, HOME_CITIES, ROUTE_HOME } from "./config";
import * as db from "./db";
import type { DB } from "./db";
import type { TpClient } from "./fetchers";
import type { Geo } from "./geo";
import { DAY_MS } from "./planner";
import { rejectReason } from "./rejects";
import { cellKey, loadCells, runFill, type Cell, type FillResult } from "./search";
import type { Fare } from "./types";

const HOUR_MS = 3_600_000;
export const DATES_KIND = "dates" as const;

export interface DatesTarget {
  cc: string;
  /** ordering only: cheapest round trip seen, else twice the cheapest one-way out (never shown anywhere) */
  rank: number;
  /** cities in this country with the most fares to or from DC, best first */
  cities: string[];
  /** cities with a fare from BWI */
  bwi: Set<string>;
}

export interface DatesMode {
  /** refresh run: only the top countries, shorter recheck */
  refresh: boolean;
}

const isHome = (code: string) => HOME_CITIES.has(code);

/** Countries that already have a DC fare, cheapest first, with their busiest cities. */
export function datesTargets(fares: Fare[], geo: Geo, citiesPerCountry: number = DATES_PULL.citiesPerCountry): DatesTarget[] {
  const by = new Map<string, { rt: number; ow: number; count: Map<string, number>; bwi: Set<string> }>();
  for (const f of fares) {
    const out = isHome(f.originCity) && !isHome(f.destCity);
    const inb = isHome(f.destCity) && !isHome(f.originCity);
    if (!out && !inb) continue;
    const far = out ? f.destCity : f.originCity;
    const cc = geo.city(far)?.country;
    if (!cc || DOMESTIC_COUNTRIES.has(cc)) continue;
    const t = by.get(cc) ?? { rt: Infinity, ow: Infinity, count: new Map(), bwi: new Set<string>() };
    by.set(cc, t);
    t.count.set(far, (t.count.get(far) ?? 0) + 1);
    if (out && f.originCity === "BWI") t.bwi.add(far);
    if (out && f.returnDate !== null) t.rt = Math.min(t.rt, f.priceUsd);
    if (out && f.returnDate === null) t.ow = Math.min(t.ow, f.priceUsd);
  }
  const out: DatesTarget[] = [];
  for (const [cc, t] of by) {
    const rank = Math.min(t.rt, 2 * t.ow);
    const cities = [...t.count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, citiesPerCountry).map(([c]) => c);
    out.push({ cc, rank, cities, bwi: t.bwi });
  }
  return out.sort((a, b) => a.rank - b.rank || a.cc.localeCompare(b.cc));
}

const blankCell = (cc: string, origin: string, dest: string, trip: "rt" | "ow"): Cell => ({
  key: cellKey(DATES_KIND, origin, dest, "", trip), kind: DATES_KIND, origin, dest, country: cc, month: "", trip,
  lastChecked: null, rows: 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: 0, emptyStreak: 0,
});

/** The cells of one country, in the order they are asked. */
export function targetCells(t: DatesTarget): Cell[] {
  const out: Cell[] = [];
  for (const city of t.cities) {
    out.push(blankCell(t.cc, ROUTE_HOME, city, "rt"));
    out.push(blankCell(t.cc, city, ROUTE_HOME, "ow")); // the leg home, for "2 tickets"
    out.push(blankCell(t.cc, ROUTE_HOME, city, "ow"));
    if (t.bwi.has(city)) out.push(blankCell(t.cc, "BWI", city, "rt"));
  }
  return out;
}

/** Due when never asked, or `recheckHours` after a call with rows, `recheckEmptyDays` after an empty one. */
export function isDatesDue(c: Cell | undefined, now: number, mode: DatesMode): boolean {
  if (!c || c.lastChecked === null) return true;
  const wait = c.rows > 0 ? (mode.refresh ? DATES_PULL.refreshHours : DATES_PULL.recheckHours) * HOUR_MS : DATES_PULL.recheckEmptyDays * DAY_MS;
  return now - c.lastChecked >= wait;
}

/** Tonight's cells: round-robin over countries in price order, one due cell per country per round. */
export function planDates(targets: DatesTarget[], stored: Map<string, Cell>, now: number, budget: number, mode: DatesMode): Cell[] {
  const list = mode.refresh ? targets.slice(0, DATES_PULL.refreshTop) : targets;
  const queues = list.map((t) =>
    targetCells(t)
      .map((c) => stored.get(c.key) ?? c)
      .filter((c) => isDatesDue(c, now, mode)),
  );
  const out: Cell[] = [];
  for (let round = 0; out.length < budget; round++) {
    let any = false;
    for (const q of queues) {
      if (round < q.length) {
        any = true;
        out.push(q[round]);
        if (out.length >= budget) break;
      }
    }
    if (!any) break;
  }
  return out;
}

export interface DatesResult extends Omit<FillResult, "pulledFares"> {
  targets: number;
  refresh: boolean;
}

/** Run the phase: plan from the fares in the DB, pull, persist (fares, history, cells, ledger) per batch. */
export async function runDates(
  d: DB,
  geo: Geo,
  now: number,
  budget: number,
  makeClient: (maxRequests: number) => TpClient,
  log: (line: string) => void = () => {},
  mode: DatesMode = { refresh: false },
  windowDays = 30,
): Promise<DatesResult> {
  const today = new Date(now).toISOString().slice(0, 10);
  const fares = (await db.loadFares(d, today, new Date(now - windowDays * DAY_MS).toISOString())).filter((f) => !rejectReason(f, geo, now));
  const targets = datesTargets(fares, geo);
  const plan = planDates(targets, await loadCells(d, DATES_KIND), now, budget, mode);
  log(`dates${mode.refresh ? " (refresh)" : ""}: ${targets.length} countries with a DC fare, ${plan.length} cells planned, budget ${budget}`);
  const { pulledFares: _p, ...r } = await runFill(d, geo, now, plan, budget, makeClient, log, { label: mode.refresh ? "dates refresh" : "dates", markCountries: false });
  return { ...r, targets: targets.length, refresh: mode.refresh };
}
