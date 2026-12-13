// Answers the /api/* paths from per-file JSON documents, the way the Worker would have. Two sources share
// it: bundled sample data (fixtures mode) and the nightly static snapshot (public/api/*.json on the host).
// Static hosting can't read query strings, so date ranges are applied here: the globe merges per-month
// files (globe-YYYY-MM), cheapest-in-range comes from that merged globe, country fares are filtered by
// departure month. Combos are not range-filtered.
import { countryName } from "./countries";
import type { DatesFile } from "./dates";
import type { CheapestResponse, CombosResponse, CountryResponse, Fare, GlobeResponse, StatesResponse } from "./types";

/** Loads a document by name: "globe", "globe-2027-01", "cheapest", "country-AR", "combos-AR". null = absent. */
export type Loader = <T>(name: string) => Promise<T | null>;

export function months(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 24) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

const inRange = (date: string, from?: string | null, to?: string | null) =>
  !from || !to || (date.slice(0, 7) >= from && date.slice(0, 7) <= to);

export function createStaticApi(load: Loader, fixAsOf: (asOf: string | undefined) => string = (a) => a ?? "") {
  const globeAll = async () => (await load<GlobeResponse>("globe")) ?? { asOf: "", countries: {} };

  async function globeFor(from: string | null, to: string | null): Promise<GlobeResponse> {
    if (!from || !to) return globeAll();
    const parts = await Promise.all(months(from, to).map((ym) => load<GlobeResponse>(`globe-${ym}`)));
    const merged: GlobeResponse = { asOf: "", countries: {} };
    let found = false;
    const cheaper = (a: Fare | null | undefined, b: Fare | null | undefined) => (a && (!b || a.price < b.price) ? a : b ?? null);
    for (const g of parts) {
      if (!g) continue;
      found = true;
      if (!merged.asOf || g.asOf > merged.asOf) merged.asOf = g.asOf;
      for (const [cc, v] of Object.entries(g.countries)) {
        const cur = merged.countries[cc];
        if (!cur) {
          merged.countries[cc] = { ...v };
          continue;
        }
        if (v.cheapestRoundTrip !== undefined) cur.cheapestRoundTrip = cheaper(v.cheapestRoundTrip, cur.cheapestRoundTrip);
        if (v.cheapestOneWay !== undefined) cur.cheapestOneWay = cheaper(v.cheapestOneWay, cur.cheapestOneWay);
        cur.cheapest = cur.cheapestRoundTrip !== undefined || cur.cheapestOneWay !== undefined
          ? cur.cheapestRoundTrip ?? cur.cheapestOneWay ?? null
          : cheaper(v.cheapest, cur.cheapest);
      }
    }
    if (!found) return globeAll();
    return merged;
  }

  return async function handle(path: string): Promise<unknown> {
    const url = new URL(path, "https://static.local/");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const p = url.pathname;

    if (p === "/globe") {
      const g = await globeFor(from, to);
      return { ...g, asOf: fixAsOf(g.asOf) } satisfies GlobeResponse;
    }
    if (p === "/cheapest") {
      const limit = Number(url.searchParams.get("limit") ?? 50);
      let fares: Fare[];
      let asOf: string | undefined;
      if (from && to) {
        const g = await globeFor(from, to);
        asOf = g.asOf;
        fares = Object.values(g.countries)
          .map((v) => v.cheapest)
          .filter((f): f is Fare => !!f)
          .sort((a, b) => a.price - b.price);
      } else {
        const c = await load<CheapestResponse>("cheapest");
        asOf = c?.asOf;
        fares = c?.fares ?? [];
      }
      return { asOf: fixAsOf(asOf), fares: fares.slice(0, limit) } satisfies CheapestResponse;
    }
    const m = p.match(/^\/country\/([A-Za-z]{2})$/);
    if (m) {
      const cc = m[1].toUpperCase();
      const [file, g] = await Promise.all([load<CountryResponse>(`country-${cc}`), globeFor(from, to)]);
      const cheapest = g.countries[cc]?.cheapest ?? null;
      if (file) {
        let fares = file.fares.filter((f) => inRange(f.depart, from, to));
        if (!fares.length && cheapest) fares = [cheapest];
        const stitched = file.stitched?.filter((s) => inRange(s.legs[0].depart, from, to));
        return { ...file, fares, ...(file.stitched ? { stitched } : {}), asOf: fixAsOf(file.asOf) } satisfies CountryResponse;
      }
      return {
        asOf: fixAsOf(g.asOf),
        country: { cc, name: countryName(cc) },
        fares: cheapest ? [cheapest] : [],
        facts: null,
      } satisfies CountryResponse;
    }
    if (p === "/states") {
      // US states (FLAGS.usStates): one file, all 50 states; null when the snapshot has none yet.
      const s = await load<StatesResponse>("states");
      return s ? ({ ...s, asOf: fixAsOf(s.asOf) } satisfies StatesResponse) : null;
    }
    const dm = p.match(/^\/dates\/(\d{4}-\d{2})$/);
    if (dm) return (await load<DatesFile>(`dates-${dm[1]}`)) ?? null; // null = no file for that month
    const cm = p === "/combos" ? url.searchParams.get("country") : p.match(/^\/combos\/([A-Za-z]{2})$/)?.[1];
    if (cm != null) {
      const cc = cm.toUpperCase();
      const file = await load<CombosResponse>(`combos-${cc}`);
      return { asOf: fixAsOf(file?.asOf), allFlight: file?.allFlight ?? null, combos: file?.combos ?? [] } satisfies CombosResponse;
    }
    throw new Error(`No data for ${path}`);
  };
}

/** Static snapshot file for a document name: "globe-2027-01" -> /api/globe/2027-01.json, "dates-2027-01" -> /api/dates/2027-01.json. */
export function snapshotUrl(name: string): string {
  const m = name.match(/^(globe|country|combos|dates)-(.+)$/);
  return m ? `/api/${m[1]}/${m[2]}.json` : `/api/${name}.json`;
}
