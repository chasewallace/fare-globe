// Where the trip builder gets its places, prices and saved-trip files.
// The real pricer is tb-engine's priceTrip() over public/api/legs/<CITY>.json (spec §5, §7), and the real
// places are tb-airports' data/trip-places.json. Neither is on main yet, so this is a seam: once they
// merge, main wiring calls setTripPricer() and setPlaceLookup() once. Until then (and in ?fixtures=1)
// the UI runs on fixtures built from real rows in data/antipode.sqlite. There is no fallback that makes
// up a price: with no pricer the sheet says so.
import { usingFixtures } from "../api";
import type { TripFile, TripResult, TripSpec } from "../../../src/tripbuilder/types";
import type { PlaceLookup } from "./parse";
import { CITY_NAMES, COUNTRY_LABEL, fixtureLookup, fixtureResult, HAWAII_FILE, VEGAS_FILE } from "./fixtures";

export type TripPricer = (spec: TripSpec, today: string) => Promise<TripResult>;

let pricer: TripPricer | null = null;
let places: PlaceLookup | null = null;
let cityName: (code: string) => string | undefined = () => undefined;

export function setTripPricer(p: TripPricer | null): void {
  pricer = p;
}
export function setPlaceLookup(p: PlaceLookup | null, names?: (code: string) => string | undefined): void {
  places = p;
  if (names) cityName = names;
}

export class NoPricerError extends Error {
  constructor() {
    super("Trip pricing isn't connected yet");
  }
}

const fixturePricer: TripPricer = async (spec) => {
  await new Promise((r) => setTimeout(r, 350));
  return fixtureResult(spec);
};

export function activePricer(): TripPricer | null {
  return usingFixtures() ? fixturePricer : pricer;
}

export function activePlaces(): PlaceLookup {
  return (!usingFixtures() && places) || fixtureLookup();
}

export const nameOf = (code: string): string => cityName(code) ?? CITY_NAMES[code] ?? code;
export const countryOf = (cc: string): string => COUNTRY_LABEL[cc] ?? cc;

export async function priceTrip(spec: TripSpec, today: string): Promise<TripResult> {
  const p = activePricer();
  if (!p) throw new NoPricerError();
  return p(spec, today);
}

/** public/api/trips/<id>.json, written by the nightly once the file is committed; null = not there yet. */
export async function loadTripFile(id: string, fetcher: typeof fetch = fetch): Promise<TripFile | null> {
  if (!/^[0-9a-f]{16}$/.test(id)) return null;
  if (usingFixtures()) return [VEGAS_FILE, HAWAII_FILE].find((f) => f.spec.id === id) ?? null;
  try {
    const r = await fetcher(`/api/trips/${id}.json`, { cache: "no-cache" });
    if (!r.ok) return null;
    const f = (await r.json()) as TripFile;
    return f?.spec?.id === id ? f : null;
  } catch {
    return null;
  }
}
