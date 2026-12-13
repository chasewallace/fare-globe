// Trip builder nightly pulls (docs/trip-builder-spec.md §6.2-6.3): what the saved trips are missing, handed
// to the non-DC pull (src/nondc.ts, PR #22) as extra needs. There is one puller and one cap: the saved trips
// add needs to it rather than making calls of their own (docs/nondc-prices.md, "Trip builder").
//
// - Needs come from the engine (routeNeeds, tb-engine) for active, unexpired trips whose cadence pulls
//   tonight (every night within TRIPS.dailyUntilDays of the first departure, else every 2nd night).
// - An origin sweep need ({ from }) adds that origin's catch-all and 12 monthly sweeps to the non-DC cells;
//   a route need ({ from, to }) adds one route cell. Cells are shared, due-based and kept in search_cells
//   (kind='nondc'), so a cell asked by two trips, or already in NONDC's config, is one call.
// - Order: origin sweeps, then targeted routes, then via-hub fallbacks, one need per trip per pass, so every
//   trip gets its first need before any gets a second. A trip adds at most TRIPS.perTripMax new cells.
// - Legs that start or end in DC are left to the existing nightly pull (sweep, fill, return legs): the
//   non-DC pull is one-way only and labels its fares 'nondc', and a one-way that touches DC would change
//   what the globe shows. Those needs are counted in `dcLegs` and not sent.
// - The non-DC phase's cap rises from NONDC.nightlyMax to TRIPS.nightlyMax while any trip adds a need; every
//   call counts in call_ledger, so BUDGET.hardCap holds whatever happens here.
import { HOME_CITIES, NONDC, TRIPS } from "../config";
import type { DB } from "../db";
import { desiredNonDcCells, type NonDcConfig, type NonDcNeed } from "../nondc";
import type { ISODate, LegSource, PlaceIndex, RouteNeed, TripResult, TripSpec } from "./types";
import { firstWindow, pullsTonight } from "./watch";

// ---- engine / places modules (tb-engine, tb-airports) --------------------------------------------

export interface TripEngine {
  priceTrip(spec: TripSpec, legs: LegSource, places: PlaceIndex, today: ISODate): TripResult;
  routeNeeds(spec: TripSpec, places: PlaceIndex, legs: LegSource, today: ISODate): RouteNeed[];
  sqliteLegSource(d: DB, today: ISODate): Promise<LegSource>;
}
export interface TripModules {
  engine: TripEngine;
  places: PlaceIndex;
}

/**
 * The engine and the places index, loaded by path so this branch builds before duet/tb-engine and
 * duet/tb-airports land. null (logged) while either module is missing: the trip steps then skip.
 */
export async function loadTripModules(log: (l: string) => void = () => {}): Promise<TripModules | null> {
  const enginePath = "./engine";
  const placesPath = "./places";
  try {
    const engine = (await import(/* @vite-ignore */ enginePath)) as TripEngine;
    const placesMod = (await import(/* @vite-ignore */ placesPath)) as { loadPlaces(): PlaceIndex };
    if (typeof engine.priceTrip !== "function" || typeof engine.routeNeeds !== "function" || typeof engine.sqliteLegSource !== "function" || typeof placesMod.loadPlaces !== "function") {
      log("trip builder: engine or places module has a different interface; saved trips skipped");
      return null;
    }
    return { engine, places: placesMod.loadPlaces() };
  } catch (e) {
    log(`trip builder: engine/places not available yet (${(e as Error).message.split("\n")[0]}); saved trips skipped`);
    return null;
  }
}

// ---- needs -> non-DC needs ------------------------------------------------------------------------

const isHome = (c: string) => HOME_CITIES.has(c);
const tierOf = (n: RouteNeed): 0 | 1 | 2 => (n.reason === "via-hub" ? 2 : n.to === null ? 0 : 1);

export interface TripWants {
  tripId: string;
  needs: RouteNeed[];
}

export interface TripNeedsPlan {
  /** what goes to runNonDc(..., { needs }) */
  needs: NonDcNeed[];
  /** new non-DC cells each trip added (beyond NONDC's config and the trips before it) */
  perTrip: Record<string, number>;
  /** needs left to the existing DC pull (a leg that starts or ends in DC) */
  dcLegs: number;
  /** needs dropped because the trip had already added TRIPS.perTripMax cells */
  overCap: number;
}

/** Turn the trips' route needs into non-DC needs, deduplicated, ordered and capped per trip. Pure. */
export function tripNeedsToNonDc(wants: TripWants[], cfg: NonDcConfig, now: number, perTripMax: number = TRIPS.perTripMax): TripNeedsPlan {
  const out: TripNeedsPlan = { needs: [], perTrip: {}, dcLegs: 0, overCap: 0 };
  const known = new Set(desiredNonDcCells(cfg, now).map((c) => c.key));
  const queues = wants.map((w) => {
    out.perTrip[w.tripId] = 0;
    const keep: RouteNeed[] = [];
    for (const n of w.needs) {
      if (isHome(n.from) || (n.to !== null && isHome(n.to))) out.dcLegs++;
      else keep.push(n);
    }
    return { tripId: w.tripId, q: keep.map((n, i) => ({ n, i })).sort((a, b) => tierOf(a.n) - tierOf(b.n) || a.i - b.i).map((x) => x.n) };
  });
  const seen = new Set<string>();
  for (let pass = 0; queues.some((t) => t.q.length); pass++) {
    for (const t of queues) {
      const n = t.q.shift();
      if (!n) continue;
      const need: NonDcNeed = n.to === null ? { from: n.from } : { from: n.from, to: n.to };
      const id = `${need.from}>${need.to ?? "*"}`;
      if (seen.has(id)) continue;
      const fresh = desiredNonDcCells({ origins: [], routes: [], dueSlackHours: cfg.dueSlackHours }, now, [need]).map((c) => c.key).filter((k) => !known.has(k));
      if (out.perTrip[t.tripId] + fresh.length > perTripMax) {
        out.overCap++;
        continue;
      }
      seen.add(id);
      for (const k of fresh) known.add(k);
      out.perTrip[t.tripId] += fresh.length;
      out.needs.push(need);
    }
  }
  return out;
}

export interface TripNeedsResult extends TripNeedsPlan {
  trips: number; // saved trips considered
  pulling: number; // trips whose cadence allows calls tonight
}

/** The needs of tonight's trips (active, unexpired, cadence), from the engine. */
export async function tripNeedsTonight(
  d: DB,
  now: number,
  today: ISODate,
  input: { specs: TripSpec[]; modules: TripModules; cfg?: NonDcConfig; log?: (line: string) => void },
): Promise<TripNeedsResult> {
  const log = input.log ?? (() => {});
  const legs = await input.modules.engine.sqliteLegSource(d, today);
  const wants: TripWants[] = [];
  let pulling = 0;
  for (const spec of input.specs) {
    if (!spec.watch) continue;
    const w = firstWindow(spec);
    if (!w || today > w.to) continue; // expired: no more calls
    if (!pullsTonight(spec, today)) continue;
    pulling++;
    try {
      wants.push({ tripId: spec.id, needs: input.modules.engine.routeNeeds(spec, input.modules.places, legs, today) });
    } catch (e) {
      log(`trip ${spec.id}: routeNeeds failed: ${(e as Error).message}`);
    }
  }
  const plan = tripNeedsToNonDc(wants, input.cfg ?? NONDC, now);
  log(`trips: ${input.specs.length} saved, ${pulling} pulling tonight, ${plan.needs.length} non-DC needs (${plan.needs.filter((n) => !n.to).length} origin sweeps), ${plan.dcLegs} DC legs left to the main pull${plan.overCap ? `, ${plan.overCap} over the per-trip cap` : ""}`);
  return { trips: input.specs.length, pulling, ...plan };
}
