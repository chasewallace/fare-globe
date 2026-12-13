// Static snapshot (v1): the nightly job writes the /api contract as files, and the UI reads them directly.
//   api/globe.json, api/cheapest.json, api/country/<CC>.json, api/combos/<CC>.json   all dates
//   api/globe/<YYYY-MM>.json, api/country/<CC>/<YYYY-MM>.json, api/combos/<CC>/<YYYY-MM>.json   one month (optional)
// A date range reads the month files and merges them here. When a month file is missing, the all-dates file
// is filtered to the range instead, so the filter still works, only less completely.
import type { CheapestResponse, Combo, CombosResponse, CountryResponse, Fare, GlobeResponse, Range } from "./types";

/** Every month from..to inclusive, YYYY-MM, capped at 24. */
export function monthsIn(r: Range): string[] {
  const out: string[] = [];
  let [y, m] = r.from.split("-").map(Number);
  const [ty, tm] = r.to.split("-").map(Number);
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

export const departsIn = (f: Pick<Fare, "depart">, r: Range) => {
  const ym = f.depart?.slice(0, 7) ?? "";
  return ym >= r.from && ym <= r.to;
};

/** The snapshot's time: `asOf` (last pull) when present, else the file's `generatedAt`. */
export function normalizeAsOf<T extends { asOf?: string }>(data: T & { generatedAt?: string }): T & { asOf: string } {
  const asOf = data.asOf ?? data.generatedAt ?? new Date(0).toISOString();
  return { ...data, asOf };
}

const latest = (xs: string[]) => xs.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a), xs[0]);

export function mergeGlobes(gs: GlobeResponse[]): GlobeResponse {
  const countries: GlobeResponse["countries"] = {};
  for (const g of gs) {
    for (const [cc, v] of Object.entries(g.countries)) {
      const cur = countries[cc]?.cheapest ?? null;
      const next = v.cheapest;
      if (!countries[cc] || (next && (!cur || next.price < cur.price))) countries[cc] = { cheapest: next };
    }
  }
  return { asOf: latest(gs.map((g) => g.asOf)), countries };
}

export function cheapestFromGlobe(g: GlobeResponse, limit: number): CheapestResponse {
  const fares = Object.values(g.countries)
    .map((v) => v.cheapest)
    .filter((f): f is Fare => !!f)
    .sort((a, b) => a.price - b.price);
  return { asOf: g.asOf, fares: fares.slice(0, limit) };
}

/** Cheapest fare per destination city, cheapest first. */
function cheapestPerCity(fares: Fare[]): Fare[] {
  const by = new Map<string, Fare>();
  for (const f of fares) {
    const cur = by.get(f.destCity);
    if (!cur || f.price < cur.price) by.set(f.destCity, f);
  }
  return [...by.values()].sort((a, b) => a.price - b.price);
}

export function mergeCountries(cs: CountryResponse[]): CountryResponse {
  const first = cs[0];
  const stitched = cs.flatMap((c) => c.stitched ?? []).sort((a, b) => a.total - b.total);
  return {
    ...first,
    asOf: latest(cs.map((c) => c.asOf)),
    fares: cheapestPerCity(cs.flatMap((c) => c.fares)),
    facts: cs.find((c) => c.facts)?.facts ?? null,
    reachable: cs.find((c) => c.reachable?.length)?.reachable,
    stitched: stitched.length ? stitched : undefined,
  };
}

/** The all-dates country file cut to a range: fares and stitched rungs that depart in it. */
export function filterCountry(c: CountryResponse, r: Range): CountryResponse {
  const stitched = c.stitched?.filter((x) => departsIn(x.legs[0], r));
  return { ...c, fares: c.fares.filter((f) => departsIn(f, r)), stitched: stitched?.length ? stitched : undefined };
}

const comboKey = (c: Combo) => (c.stops?.length ? c.stops.map((s) => s.city).join(">") : `${c.cityA}>${c.cityB}`);
const comboTotal = (c: Combo) => c.headline?.total ?? Infinity;

export function mergeCombos(rs: CombosResponse[]): CombosResponse {
  const by = new Map<string, Combo>();
  for (const c of rs.flatMap((r) => r.combos)) {
    const k = comboKey(c);
    const cur = by.get(k);
    if (!cur || comboTotal(c) < comboTotal(cur)) by.set(k, c);
  }
  return { asOf: latest(rs.map((r) => r.asOf)), combos: [...by.values()].sort((a, b) => comboTotal(a) - comboTotal(b)) };
}

/** The all-dates combos file cut to a range: options whose first leg departs in it; a combo with none is dropped. */
export function filterCombos(r: CombosResponse, range: Range): CombosResponse {
  const combos: Combo[] = [];
  for (const c of r.combos) {
    const options = c.options.filter((o) => o.legs[0] && departsIn(o.legs[0], range));
    if (!options.length) continue;
    const priced = options.filter((o) => o.total != null).sort((a, b) => a.total! - b.total!);
    const headline = c.headline && options.includes(c.headline) ? c.headline : (priced[0] ?? null);
    combos.push({ ...c, options, headline });
  }
  return { ...r, combos: combos.sort((a, b) => comboTotal(a) - comboTotal(b)) };
}
