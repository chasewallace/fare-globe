// US states on the globe (feature flag `usStates`, off by default in the UI): domestic round trips from
// home, by destination state. Written by buildSnapshot (src/export.ts) as one static file:
//
//   states.json   { generatedAt, asOf, coverage: { states, withRoundTrip, basis },
//                   states: { [ST]: { name, cheapestRoundTrip: Fare|null, fares: Fare[] } } }
//
// Every one of the 50 states is present; cheapestRoundTrip null = grey, no fare. Rules (Chase, Dec 13):
// - Complete round trips only: a real observed round-trip fare from home (WAS = DCA/IAD, or BWI) to a city in
//   the state and back to the same home city. No one-ways, no sums of two one-ways (those are separate
//   searches, which docs/api-contract.md calls an estimate), no ground legs, nothing estimated.
// - A fare's state is its destination city's state (data/us-city-states.json, scripts/build-us-states.ts).
//   A metro city counts once, at its city point: NYC (JFK/LGA/EWR) is New York.
// - `fares`: the cheapest round trip per destination city per departure week (weeks start Monday, UTC), as
//   the date files do, so the UI's date filter can match state fares client-side. Sorted by price.
// Each fare carries `state` (postal code); countryCode stays "US".
import cityStatesJson from "../data/us-city-states.json";
import { HOME_CITIES } from "./config";
import { betterFare } from "./coverage";
import { fareOrder } from "./freshness";
import { weekStart } from "./dates";
import type { Geo } from "./geo";
import type { ApiFare } from "./trips";
import type { Fare } from "./types";
import { US_STATES } from "./us-states";

export const CITY_STATES: Readonly<Record<string, string>> = (cityStatesJson as { cities: Record<string, string> }).cities;

export interface StateEntry {
  name: string;
  cheapestRoundTrip: ApiFare | null;
  fares: ApiFare[];
}

export interface StatesCoverage {
  states: number;
  withRoundTrip: number;
  basis: string;
}

export interface StatesDoc {
  generatedAt: string;
  asOf: string;
  coverage: StatesCoverage;
  states: Record<string, StateEntry>;
}

/** The state a fare flies to, or undefined when it is not a US state (or is home). */
export function stateOf(geo: Geo, f: Pick<Fare, "destCity" | "destAirport">, table: Readonly<Record<string, string>> = CITY_STATES): string | undefined {
  const city = geo.city(f.destCity)?.code ?? f.destCity;
  if (HOME_CITIES.has(city)) return undefined;
  return table[city];
}

/** A real, complete round trip from home to a US state: kept. Everything else: not a state fare. */
export function isStateRoundTrip(geo: Geo, f: Fare, today: string, table: Readonly<Record<string, string>> = CITY_STATES): boolean {
  return HOME_CITIES.has(f.originCity) && f.returnDate !== null && f.returnDate >= f.departDate && f.departDate >= today && !!stateOf(geo, f, table);
}

/**
 * states.json from validated fares (rejects already applied). `toApi` is the export's Fare -> contract Fare.
 * Pure: the same input always gives the same document.
 */
export function buildStatesDoc(
  fares: Fare[],
  geo: Geo,
  today: string,
  toApi: (f: Fare) => ApiFare,
  head: { generatedAt: string; asOf: string },
  table: Readonly<Record<string, string>> = CITY_STATES,
  now = Date.parse(head.generatedAt),
): StatesDoc {
  const best = new Map<string, Map<string, Fare>>(); // state -> city|week -> cheapest
  for (const f of fares) {
    if (!isStateRoundTrip(geo, f, today, table)) continue;
    const st = stateOf(geo, f, table)!;
    const city = geo.city(f.destCity)?.code ?? f.destCity;
    const k = `${city}|${weekStart(f.departDate)}`;
    const m = best.get(st) ?? best.set(st, new Map()).get(st)!;
    if (betterFare(f, m.get(k), now)) m.set(k, f);
  }
  const states: Record<string, StateEntry> = {};
  let withRoundTrip = 0;
  for (const s of US_STATES) {
    const list = [...(best.get(s.code)?.values() ?? [])].sort(
      (a, b) => fareOrder(a, b, now) || a.departDate.localeCompare(b.departDate) || a.destCity.localeCompare(b.destCity), // C22
    );
    const rows: ApiFare[] = list.map((f) => {
      const { weak: _w, options: _o, ...api } = toApi(f); // the country weak rule and trip options don't apply here
      return { ...api, state: s.code };
    });
    if (rows.length) withRoundTrip++;
    states[s.code] = { name: s.name, cheapestRoundTrip: rows[0] ?? null, fares: rows };
  }
  return {
    ...head,
    coverage: { states: US_STATES.length, withRoundTrip, basis: "real round-trip fares from DCA/IAD/BWI departing today or later" },
    states,
  };
}
