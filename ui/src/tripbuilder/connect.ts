// Connects the planner to real places and real fares when it opens (kept apart from real.ts, which stays
// free of browser globals so it can be tested in Node).
import { setPlaceLookup, setPricerPending, setTripPricer } from "./engine";
import { buildRealPlaces, loadTripGeo, type RealPlaces } from "./places-real";
import { cachedFetchJson, makeRealPricer } from "./real";

let ready: Promise<RealPlaces | null> | null = null;

/** Loads real places once and connects the planner to real fares. Resolves null when the place data is missing. */
export function connectRealPlanner(fetcher: typeof fetch = fetch): Promise<RealPlaces | null> {
  ready ??= loadTripGeo(fetcher).then((geo) => {
    if (!geo) return null;
    const real = buildRealPlaces(geo);
    setPlaceLookup(real.lookup, real.cityName, real.countryName);
    setTripPricer(makeRealPricer(real, cachedFetchJson(fetcher)));
    return real;
  });
  setPricerPending(ready);
  return ready;
}
