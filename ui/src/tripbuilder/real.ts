// The real trip pricer: tb-engine's priceTrip() over the committed legs files (public/api/legs/), with the
// places from /generated/trip-geo.json. Every price it returns is a whole trip from DC and back built only
// from fares Antipode actually saw. Nothing here makes up a price.
//
// Two things make it more useful than a date-exact search on cached data, without bending that rule:
//  - Closest real dates: when nothing real fits the dates asked, it searches wider (two weeks, then about
//    six weeks either side) and says plainly that the trip is outside the dates, by how many days.
//  - Cheapest month: for a one-stop trip it prices each of the next 11 months the same way, so the sheet can
//    show which months have a real trip and what it costs.
import { addDays, priceTrip as enginePrice } from "../../../src/tripbuilder/engine";
import { staticLegSource } from "../../../src/tripbuilder/legs";
import type { ISODate, Itinerary, LegSource, MonthCell, RegionRow, Segment, TripResult, TripSpec } from "../../../src/tripbuilder/types";
import type { RealPlaces } from "./places-real";

export type TripPricer = (spec: TripSpec, today: string, opts?: { plain?: boolean }) => Promise<TripResult>;

const HOME = ["WAS", "BWI"];
/**
 * Widening steps for "closest real trip": days added either side of the dates asked, and whether the stay
 * length may stretch too (cached round trips come in whatever lengths people searched, so a 9-night trip is
 * often the nearest real thing to "a week"). Dates first, because Chase's dates matter more than his stay.
 */
export const WIDEN_STEPS: { days: number; stay: boolean }[] = [
  { days: 14, stay: false },
  { days: 45, stay: false },
  { days: 14, stay: true },
  { days: 45, stay: true },
];
/** How far a stretched stay may go: a few nights shorter, a week longer. */
export const stretchStay = (s: { min: number; max: number }) => ({ min: Math.max(1, s.min - 3), max: s.max + 7 });
export const MONTHS_AHEAD = 11;

type FetchJson = (path: string) => Promise<unknown>;

/** /api/<path>, fetched once per page load. A missing file rejects, which staticLegSource reads as "not pulled". */
export function cachedFetchJson(fetcher: typeof fetch = fetch, base = "/api/"): FetchJson {
  const memo = new Map<string, Promise<unknown>>();
  return (path) => {
    let p = memo.get(path);
    if (!p) {
      p = fetcher(base + path).then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.json();
      });
      p.catch(() => memo.delete(path));
      memo.set(path, p);
    }
    return p;
  };
}

/** Origins that have a legs file (legs/index.json); null when the index is missing (then try every origin). */
async function legOrigins(fetchJson: FetchJson): Promise<Set<string> | null> {
  try {
    const doc = (await fetchJson("legs/index.json")) as { origins?: string[] };
    return Array.isArray(doc?.origins) ? new Set(doc.origins) : null;
  } catch {
    return null;
  }
}

/** Every city the engine could need a fare from for this spec: home plus each stop's cities. */
export function originsFor(spec: TripSpec, real: Pick<RealPlaces, "index">): string[] {
  const out = new Set(HOME);
  for (const s of spec.segments) for (const c of real.index.resolve(s.place).cities) out.add(c.city);
  return [...out];
}

/** The days the first dated stop asked for: [from, to] of its arrival (or event) window. */
export function askedWindow(spec: TripSpec): { from: ISODate; to: ISODate } | null {
  const s = spec.segments.find((x) => x.kind !== "explore");
  if (!s) return null;
  if (s.kind === "anchor") return { from: addDays(s.arrive.date, -s.arrive.flexDays), to: addDays(s.arrive.date, s.arrive.flexDays) };
  if (s.kind === "event") return { from: addDays(s.eventDate, -s.arriveDaysBefore - s.flexDays), to: addDays(s.eventDate, -s.arriveDaysBefore + s.flexDays) };
  return null;
}

/** The same trip with every dated stop's window widened by `days` either side (never before tomorrow). */
export function widen(spec: TripSpec, days: number, today: ISODate, stay = false): TripSpec {
  const tomorrow = addDays(today, 1);
  const segments: Segment[] = spec.segments.map((s) => {
    if (s.kind === "explore") return stay ? { ...s, stay: stretchStay(s.stay) } : s;
    if (s.kind === "anchor") {
      let flex = s.arrive.flexDays + days;
      let date = s.arrive.date;
      // Keep the window's start from sliding into the past: move the middle forward instead.
      const start = addDays(date, -flex);
      if (start < tomorrow) {
        const end = addDays(date, flex);
        const span = Math.round((Date.parse(end) - Date.parse(tomorrow)) / 86_400_000);
        flex = Math.max(0, Math.ceil(span / 2));
        date = addDays(tomorrow, flex);
      }
      return { ...s, arrive: { date, flexDays: flex }, stay: stay ? stretchStay(s.stay) : s.stay };
    }
    if (s.kind === "event") return { ...s, flexDays: s.flexDays + days };
    return s;
  });
  return { ...spec, segments };
}

const dayDiff = (a: ISODate, b: ISODate) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Price a spec; if nothing real fits, the closest real trip outside the dates, marked as shifted. */
export function priceWithFallback(spec: TripSpec, legs: LegSource, real: Pick<RealPlaces, "index">, today: ISODate): TripResult {
  const raw = enginePrice(spec, legs, real.index, today);
  // The engine keeps arrivals after today, but an overnight flight can still leave today: drop those too.
  const upcoming = [raw.best, ...raw.alternatives].filter((x): x is Itinerary => !!x && x.legs[0].depart > today);
  const kept = raw.best ? 1 + raw.alternatives.length : 0;
  const exact: TripResult = upcoming.length === kept ? raw : { ...raw, best: upcoming[0] ?? null, alternatives: upcoming.slice(1) };
  if (exact.best) return exact;
  const asked = askedWindow(spec);
  if (!asked) return exact;
  const first = spec.segments.find((x) => x.kind === "anchor");
  for (const step of WIDEN_STEPS) {
    if (step.stay && !first) continue;
    const wide = enginePrice(widen(spec, step.days, today, step.stay), legs, real.index, today);
    if (!wide.best) continue;
    // Prefer the trips nearest the dates asked over the cheapest anywhere in the wider window.
    // Never offer a trip that leaves today or earlier: the fare is a day old and the flight may be gone.
    const all = [wide.best, ...wide.alternatives].filter((x) => x.legs[0].depart > today);
    if (!all.length) continue;
    const dist = (d: ISODate) => (d < asked.from ? dayDiff(d, asked.from) : d > asked.to ? dayDiff(asked.to, d) : 0);
    all.sort((a, b) => dist(a.legs[0].depart) - dist(b.legs[0].depart) || a.rankUsd - b.rankUsd);
    const best = all[0];
    const leave = best.legs[0].depart;
    const off = leave < asked.from ? -dayDiff(leave, asked.from) : leave > asked.to ? dayDiff(asked.to, leave) : 0;
    return {
      ...wide,
      best,
      alternatives: all.slice(1, 4),
      // The grid and region rows were priced over the wider window, so they stay, but the needs are the exact ones:
      // the nightly should pull the dates Chase asked for.
      needs: exact.needs,
      waitingFor: exact.waitingFor,
      shifted: { askedFrom: asked.from, askedTo: asked.to, days: off, ...(step.stay && first ? stayShift(best, first.stay) : {}) },
    };
  }
  return exact;
}

/** Nights at the first stop when they fall outside the stay asked, for "closest real trip is 9 nights". */
function stayShift(it: Itinerary, asked: { min: number; max: number }): { nights?: number } {
  const n = it.legs.length > 1 ? dayDiff(it.legs[0].depart, it.legs[1].depart) : null;
  return n != null && (n < asked.min || n > asked.max) ? { nights: n } : {};
}

/** Cheapest real whole trip per month for a one-stop trip (an anchor with nothing after it). */
export function monthStrip(spec: TripSpec, legs: LegSource, real: Pick<RealPlaces, "index">, today: ISODate): { cells: MonthCell[]; loose: boolean } | undefined {
  if (spec.segments.length !== 1 || spec.segments[0].kind !== "anchor") return undefined;
  const exact = monthCells(spec, legs, real, today, false);
  if (exact) return { cells: exact, loose: false };
  const loose = monthCells(spec, legs, real, today, true);
  return loose ? { cells: loose, loose: true } : undefined;
}

function monthCells(spec: TripSpec, legs: LegSource, real: Pick<RealPlaces, "index">, today: ISODate, stretch: boolean): MonthCell[] | undefined {
  const seg0 = spec.segments[0] as Extract<Segment, { kind: "anchor" }>;
  const seg = stretch ? { ...seg0, stay: stretchStay(seg0.stay) } : seg0;
  const cells: MonthCell[] = [];
  const first = today.slice(0, 7);
  for (let i = 0; i < MONTHS_AHEAD; i++) {
    const d = new Date(Date.UTC(+first.slice(0, 4), +first.slice(5, 7) - 1 + i, 1));
    const month = d.toISOString().slice(0, 7);
    const start = i === 0 ? addDays(today, 1) : `${month}-01`;
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    if (end < start) continue;
    const flex = Math.ceil(dayDiff(start, end) / 2);
    const s: TripSpec = { ...spec, segments: [{ ...seg, arrive: { date: addDays(start, flex), flexDays: flex } }] };
    const r = enginePrice(s, legs, real.index, today);
    const ok = [r.best, ...r.alternatives].filter((x): x is Itinerary => !!x && x.legs[0].depart > today);
    cells.push({ month, bestTotalUsd: ok.length ? Math.min(...ok.map((x) => x.totalUsd)) : null });
  }
  return cells.some((c) => c.bestTotalUsd != null) ? cells : undefined;
}

/**
 * A region as the first stop ("Anywhere", "Southern Europe", "Morocco"): the best real trip for each country,
 * so the sheet can rank countries the way it does for an explore stop. Only for regions with 2+ countries.
 */
export function countryRows(spec: TripSpec, legs: LegSource, real: Pick<RealPlaces, "index">, today: ISODate, result: TripResult): Pick<TripResult, "region" | "countryPicks"> {
  const seg = spec.segments[0];
  if (!seg || seg.kind !== "anchor" || result.region) return {};
  const cities = real.index.resolve(seg.place).cities;
  const byCountry = new Map<string, string[]>();
  for (const c of cities) (byCountry.get(c.country) ?? byCountry.set(c.country, []).get(c.country)!).push(c.city);
  if (byCountry.size < 2) return {};
  const region: RegionRow[] = [];
  const picks: Itinerary[] = [];
  for (const [country, codes] of byCountry) {
    const s: TripSpec = { ...spec, segments: [{ ...seg, place: { kind: "cities", cities: codes } }, ...spec.segments.slice(1)] };
    const r = enginePrice(s, legs, real.index, today);
    const best = [r.best, ...r.alternatives].filter((x): x is Itinerary => !!x && x.legs[0].depart > today).sort((a, b) => a.rankUsd - b.rankUsd)[0];
    region.push({ country, bestTotalUsd: best?.totalUsd ?? null, rankUsd: best?.rankUsd ?? Number.POSITIVE_INFINITY, key: best?.key });
    if (best) picks.push(best);
  }
  return { region, countryPicks: picks };
}

/**
 * A multi-stop trip with no whole price yet: each stop on its own as a DC round trip (its own dates if it
 * has them, else any time in the next ~11 months). Each is a whole trip from real fares, so it's honest to
 * show; it is never added up into a fake multi-stop total.
 */
export function stopsAlone(spec: TripSpec, legs: LegSource, real: Pick<RealPlaces, "index">, today: ISODate): TripResult["stopsAlone"] {
  if (spec.segments.length < 2) return undefined;
  const span = 165;
  const anyTimeArrive = { date: addDays(today, span + 1), flexDays: span };
  const rows = spec.segments.map((seg) => {
    const label = real.index.label(seg.place);
    const one: Segment =
      seg.kind === "anchor" ? seg
      : seg.kind === "explore" ? { kind: "anchor", place: seg.place, arrive: anyTimeArrive, stay: seg.stay }
      : seg;
    let r = priceWithFallback({ ...spec, segments: [one] }, legs, real, today);
    if (!r.best && one.kind === "anchor" && one !== seg) r = enginePrice({ ...spec, segments: [{ ...one, stay: stretchStay(one.stay) }] }, legs, real.index, today);
    // Nothing near the asked dates: the stop's soonest real trip at any time, so the row still shows what exists
    // (the row names its date, so it never reads as the asked month).
    if (!r.best && seg.kind === "anchor") r = priceWithFallback({ ...spec, segments: [{ ...seg, arrive: anyTimeArrive }] }, legs, real, today);
    const best = r.best && r.best.legs[0].depart > today ? r.best : null;
    return { label, best };
  });
  return rows.some((x) => x.best) ? rows : undefined;
}

export function makeRealPricer(real: RealPlaces, fetchJson: FetchJson): TripPricer {
  let origins: Promise<Set<string> | null> | null = null;
  return async (spec, today, opts) => {
    origins ??= legOrigins(fetchJson);
    const have = await origins;
    const want = originsFor(spec, real).filter((o) => !have || have.has(o));
    const legs = await staticLegSource(fetchJson, want);
    if (opts?.plain) return enginePrice(spec, legs, real.index, today);
    const priced = priceWithFallback(spec, legs, real, today);
    const result = priced.shifted ? priced : { ...priced, ...countryRows(spec, legs, real, today, priced) };
    if (!result.best) {
      const alone = stopsAlone(spec, legs, real, today);
      if (alone) result.stopsAlone = alone;
    }
    const strip = monthStrip(spec, legs, real, today);
    return strip ? { ...result, months: strip.cells, monthsLoose: strip.loose || undefined } : result;
  };
}
