// Stub PlaceIndex for engine tests (the real one is tb-airports' src/tripbuilder/places.ts, reading
// data/trip-places.json). Mirrors spec §3: groups hawaii / las / central-texas, region japan-or-nearby.
import type { CityCode, Country, PlaceIndex, PlaceRef, ResolvedPlace } from "../../src/tripbuilder/types";

type C = { city: CityCode; country: Country; preferred?: boolean; extraDriveHours?: number };
const group = (id: string, label: string, cities: C[], sameExitCity = false): [string, ResolvedPlace] => [id, {
  ref: { kind: "group", id }, label, sameExitCity, preferredCountries: [], preferUsd: 0,
  cities: cities.map((c) => ({ city: c.city, country: c.country, preferred: !!c.preferred, extraDriveHours: c.extraDriveHours ?? 0 })),
}];

const GROUPS = new Map<string, ResolvedPlace>([
  group("hawaii", "Hawaii", [{ city: "HNL", country: "US", preferred: true }, { city: "OGG", country: "US" }, { city: "KOA", country: "US" }, { city: "LIH", country: "US" }], true),
  group("las", "Las Vegas", [{ city: "LAS", country: "US" }]),
  // HOU is optional and off by default (spec §2 case 3), so it is not resolved here.
  group("central-texas", "Central Texas", [
    { city: "AUS", country: "US", preferred: true }, { city: "SAT", country: "US", extraDriveHours: 1.3 }, { city: "DFW", country: "US", extraDriveHours: 3 },
  ]),
]);

const REGION_CITIES: Record<Country, CityCode[]> = {
  JP: ["OSA", "NGO", "TYO", "SPK"], KR: ["SEL", "PUS", "CJU"], TW: ["TPE", "KHH"], VN: ["SGN", "HAN", "DAD"], PH: ["MNL", "CEB"],
};
const REGIONS = new Map<string, ResolvedPlace>([["japan-or-nearby", {
  ref: { kind: "region", id: "japan-or-nearby" }, label: "Japan or nearby", sameExitCity: false,
  preferredCountries: ["JP"], preferUsd: 100,
  cities: Object.entries(REGION_CITIES).flatMap(([cc, cs]) => cs.map((city) => ({ city, country: cc, preferred: false, extraDriveHours: 0 }))),
}]]);

export function stubPlaces(overrides: Record<string, Partial<ResolvedPlace>> = {}): PlaceIndex {
  const resolve = (p: PlaceRef): ResolvedPlace => {
    if (p.kind === "cities") {
      return { ref: p, label: p.cities.join(", "), sameExitCity: false, preferredCountries: [], preferUsd: 0,
        cities: p.cities.map((city) => ({ city, country: "??", preferred: false, extraDriveHours: 0 })) };
    }
    const base = (p.kind === "group" ? GROUPS : REGIONS).get(p.id);
    if (!base) throw new Error(`unknown place ${p.kind}:${p.id}`);
    return { ...base, ...overrides[p.id] };
  };
  return { resolve, label: (p) => resolve(p).label };
}
