// Where the trip builder gets its places, prices and saved-trip files.
// The real pricer and places are connected by real.ts (connectRealPlanner) when the planner opens. In
// ?fixtures=1, and until that has loaded, the UI runs on fixtures built from real rows in
// data/antipode.sqlite. There is no fallback that makes up a price: with no pricer the sheet says so.
import { usingFixtures } from "../api";
import type { TripFile, TripResult, TripSpec } from "../../../src/tripbuilder/types";
import type { PlaceLookup } from "./parse";
import type { VerifyLive } from "../verify-live";
import { CITY_NAMES, COUNTRY_LABEL, fixtureLookup, fixtureResult, HAWAII_FILE, VEGAS_FILE } from "./fixtures";

/** plain: price exactly what was asked (no closest-trip fallback, month row or country list). */
export interface PriceOptions { plain?: boolean }
export type TripPricer = (spec: TripSpec, today: string, opts?: PriceOptions) => Promise<TripResult>;

let pricer: TripPricer | null = null;
let places: PlaceLookup | null = null;
let cityName: (code: string) => string | undefined = () => undefined;
let countryName: (cc: string) => string | undefined = () => undefined;

export function setTripPricer(p: TripPricer | null): void {
  pricer = p;
}
export function setPlaceLookup(p: PlaceLookup | null, names?: (code: string) => string | undefined, countries?: (cc: string) => string | undefined): void {
  places = p;
  if (names) cityName = names;
  if (countries) countryName = countries;
}

/** True once real places are loaded (the parser knows every city and country, not just the fixtures). */
export function hasRealPlaces(): boolean {
  return !usingFixtures() && places != null;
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
export const countryOf = (cc: string): string => countryName(cc) ?? COUNTRY_LABEL[cc] ?? cc;

/** Verify live (FLAGS.verifyLive): the device's live checker, set by main.ts with the globe's. */
let verifier: Pick<VerifyLive, "ready" | "state" | "verify"> | null = null;
export function setTripVerifier(v: Pick<VerifyLive, "ready" | "state" | "verify"> | null): void {
  verifier = v;
}
export const tripVerifier = () => verifier;

let pending: Promise<unknown> | null = null;
/** A search made while real places are still loading waits for them instead of failing. */
export function setPricerPending(p: Promise<unknown> | null): void {
  pending = p;
}

export async function priceTrip(spec: TripSpec, today: string, opts?: PriceOptions): Promise<TripResult> {
  if (!activePricer() && pending) await pending.catch(() => {});
  const p = activePricer();
  if (!p) throw new NoPricerError();
  return p(spec, today, opts);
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
