// Answers the /api/* paths from per-file JSON documents, the way the Worker would have. Two sources share
// it: bundled sample data (fixtures mode) and the nightly static snapshot (public/api/*.json on the host).
// Static hosting can't read query strings, so date ranges are applied here: the globe merges per-month
// files (globe-YYYY-MM), cheapest-in-range comes from that merged globe, country fares are filtered by
// departure month. Every price is a complete trip from DC back to DC (shown.ts); there are no combos.
import { countryName } from "./countries";
import { etDay } from "./et-day";
import type { DatesFile } from "./dates";
import { shownFor } from "./shown";
import type { CheapestResponse, CountryResponse, Fare, GlobeEntry, GlobeResponse, StatesResponse } from "./types";

/** Loads a document by name: "globe", "globe-2027-01", "cheapest", "country-AR". null = absent. */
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

/** The 12 months from today's: "2026-12" .. "2027-11". */
export function monthsFrom(today: string, n = 12): string[] {
  const out: string[] = [];
  let y = +today.slice(0, 4);
  let m = +today.slice(5, 7);
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/**
 * `today` is the DC calendar day. A trip that leaves today or earlier is never shown: the snapshot can be days
 * old (prices are frozen while the nightly is paused), and a fare for a flight that has gone is not a price.
 */
export function createStaticApi(load: Loader, fixAsOf: (asOf: string | undefined) => string = (a) => a ?? "", today: () => string = () => etDay()) {
  const upcoming = (f: Fare | null | undefined): f is Fare => !!f && f.depart > today();
  /** A city row's other ticket options lose any whose first flight has left (the row itself is upcoming). */
  const freshOptions = (f: Fare): Fare => {
    if (!f.options?.length) return f;
    const options = f.options.filter((o) => o.legs.length > 0 && o.legs.every((l) => l.depart > today()));
    return options.length === f.options.length ? f : { ...f, options };
  };

  /** The all-dates globe. A country whose cheapest trip has left takes its cheapest upcoming one from the month files. */
  const globeAll = async (): Promise<GlobeResponse> => {
    const g = (await load<GlobeResponse>("globe")) ?? { asOf: "", countries: {} };
    const gone = Object.entries(g.countries).filter(([, e]) => {
      const f = shownFor(e).fare;
      return f && !upcoming(f);
    });
    if (!gone.length) return g;
    const later = await globeMonths(monthsFrom(today()));
    const countries = { ...g.countries };
    for (const [cc] of gone) countries[cc] = later?.countries[cc] ?? { cheapestTrip: null };
    return { ...g, countries };
  };

  /** A globe entry as { cheapestTrip, noWayHome } (older snapshots: round trips only). */
  const norm = (e: GlobeEntry): GlobeEntry => {
    const s = shownFor(e);
    return { cheapestTrip: s.fare, ...(s.noWayHome ? { noWayHome: true } : {}) };
  };

  async function globeFor(from: string | null, to: string | null): Promise<GlobeResponse> {
    if (!from || !to) return globeAll();
    return (await globeMonths(months(from, to))) ?? globeAll();
  }

  /** The month files merged, cheapest upcoming trip per country; null when none of the files exist. */
  async function globeMonths(list: string[]): Promise<GlobeResponse | null> {
    const parts = await Promise.all(list.map((ym) => load<GlobeResponse>(`globe-${ym}`)));
    const merged: GlobeResponse = { asOf: "", countries: {} };
    let found = false;
    const cheaper = (a: Fare | null | undefined, b: Fare | null | undefined) => (a && (!b || a.price < b.price) ? a : b ?? null);
    for (const g of parts) {
      if (!g) continue;
      found = true;
      if (!merged.asOf || g.asOf > merged.asOf) merged.asOf = g.asOf;
      for (const [cc, v] of Object.entries(g.countries)) {
        const cur = merged.countries[cc];
        const next = norm(v);
        if (next.cheapestTrip && !upcoming(next.cheapestTrip)) next.cheapestTrip = null;
        if (!cur) {
          merged.countries[cc] = next;
          continue;
        }
        cur.cheapestTrip = cheaper(next.cheapestTrip, cur.cheapestTrip);
        cur.noWayHome = !cur.cheapestTrip && (!!cur.noWayHome || !!next.noWayHome);
      }
    }
    return found ? merged : null;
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
          .map((v) => shownFor(v).fare)
          .filter(upcoming)
          .sort((a, b) => a.price - b.price);
      } else {
        const c = await load<CheapestResponse>("cheapest");
        asOf = c?.asOf;
        // older snapshots listed one-ways in `fares` too: keep complete trips only
        fares = (c?.fares ?? []).filter((f) => !f.oneWay && upcoming(f));
      }
      return { asOf: fixAsOf(asOf), fares: fares.slice(0, limit) } satisfies CheapestResponse;
    }
    const m = p.match(/^\/country\/([A-Za-z]{2})$/);
    if (m) {
      const cc = m[1].toUpperCase();
      const [file, g] = await Promise.all([load<CountryResponse>(`country-${cc}`), globeFor(from, to)]);
      const shown = shownFor(g.countries[cc]);
      const cheapest = shown.fare;
      if (file) {
        let fares = file.fares.filter((f) => !f.oneWay && upcoming(f) && inRange(f.depart, from, to)).map(freshOptions);
        if (!fares.length && cheapest) fares = [cheapest];
        return { ...file, fares, cheapestTrip: cheapest, noWayHome: shown.noWayHome, asOf: fixAsOf(file.asOf) } satisfies CountryResponse;
      }
      return {
        asOf: fixAsOf(g.asOf),
        country: { cc, name: countryName(cc) },
        fares: cheapest ? [cheapest] : [],
        cheapestTrip: cheapest,
        noWayHome: shown.noWayHome,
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
    throw new Error(`No data for ${path}`);
  };
}

/** Static snapshot file for a document name: "globe-2027-01" -> /api/globe/2027-01.json, "dates-2027-01" -> /api/dates/2027-01.json. */
export function snapshotUrl(name: string): string {
  const m = name.match(/^(globe|country|dates)-(.+)$/);
  return m ? `/api/${m[1]}/${m[2]}.json` : `/api/${name}.json`;
}
