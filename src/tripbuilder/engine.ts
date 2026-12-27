// Trip builder search engine (docs/trip-builder-spec.md §5). Pure TypeScript, no Node imports: the UI bundles
// this file and runs the same code in the browser.
//
// NO ESTIMATES ANYWHERE (Chase, Dec 13). Every leg of every itinerary is a real cached fare returned by the
// LegSource. There is no estimate, gap, ground or half-round-trip leg type. A candidate with any leg that has
// no real fare is dropped; the missing legs go to `waitingFor` / `needs`. Nothing here reuses the estimate
// structures of src/trips.ts, src/join.ts or src/stitched.ts (only the Google Flights URL helpers).
//
// Ticket shapes (every one starts and ends in DC, every ticket a real cached fare):
//   one-ways   DC->first place and last place->DC on separate one-way tickets ("2 tickets"), inner hops one-way.
//              Off when TRIP_ENGINE.pairOneWays is false.
//   rt         one DC round trip to a city of the first place; inner one-ways go out and come back to it.
//   dc-rts     one DC round trip per segment ("two DC round trips"), a night or more at home in between.
// Separate tickets with unknown times never connect on the same day: the next leg departs the next calendar
// day or later ("self-transfer, overnight at X, hotel not included").
import { fareBeats } from "../freshness";
import { HOME_SEEDS, ROUTE_HOME, TRIP_ENGINE, TRIPS } from "../config";
import { segmentsUrl } from "../gflights";
import { parseItinerary } from "../itinerary";
import { gfMultiCity, gfRoundTrip } from "../trips";
import type {
  CachedLeg, CityCode, Country, FlexCell, FlexGrid, ISODate, Itinerary, LegSource, PlaceIndex, PricedLeg, RegionRow,
  ResolvedPlace, RouteNeed, Segment, SelfTransfer, Ticket, TripResult, TripSpec,
} from "./types";

export interface EngineOptions {
  pairOneWays: boolean;
  altMinNetSavingsUsd: number;
  driveUsdPerHour: number;
}
export const defaultEngineOptions = (): EngineOptions => ({
  pairOneWays: TRIP_ENGINE.pairOneWays,
  altMinNetSavingsUsd: TRIPS.altMinNetSavingsUsd,
  driveUsdPerHour: TRIPS.driveUsdPerHour,
});

const HOME: CityCode[] = [...HOME_SEEDS];
const isHome = (c: CityCode) => HOME.includes(c);

// ---------- dates ----------
const DAY_MS = 86_400_000;
export const addDays = (d: ISODate, n: number): ISODate => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a: ISODate, b: ISODate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const maxDate = (a: ISODate, b: ISODate) => (a > b ? a : b);
const minDate = (a: ISODate, b: ISODate) => (a < b ? a : b);
function monthsIn(from: ISODate, to: ISODate): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); ) {
    out.push(m);
    const [y, mo] = m.split("-").map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  }
  return out;
}

/** Local date/time at the origin + duration, from an ISO timestamp with offset ("2027-05-01T10:59:00-04:00"). */
function originClockArrival(departAt: string, durationMin: number): ISODate | null {
  const t = Date.parse(departAt);
  const m = /([+-])(\d\d):?(\d\d)$/.exec(departAt);
  if (isNaN(t) || !m) return null;
  const off = (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  return new Date(t + (off + durationMin) * 60_000).toISOString().slice(0, 10);
}

/**
 * Arrival date of one flight (§5.2). With a departure time and a duration: departure + duration on the origin's
 * clock (the cache has no destination time zone; westbound across the date line this can read one day early).
 * Otherwise: same day when shorter than 8 h, next day when longer or unknown (the return half of a round trip,
 * whose duration the cache doesn't carry, counts as unknown), so connection checks stay conservative.
 */
export function arrivalOf(depart: ISODate, departAt?: string, durationMin?: number, landing?: string): ISODate {
  // The link's own landing day wins (Audit 1 4.4, Audit 4 C66): duration_to counts flying time only.
  if (landing && /^\d{4}-\d{2}-\d{2}/.test(landing)) return maxDate(landing.slice(0, 10), depart);
  const clock = departAt && durationMin !== undefined ? originClockArrival(departAt, durationMin) : null;
  if (clock) return maxDate(clock, depart);
  return durationMin !== undefined && durationMin < 480 ? depart : addDays(depart, 1);
}

// ---------- internal search state ----------
interface TDraft { kind: "round-trip" | "one-way"; fare: CachedLeg }
interface Fl { from: CityCode; to: CityCode; depart: ISODate; arrive: ISODate; fare: CachedLeg; t: TDraft; ret: boolean }
interface STDraft { at: CityCode; afterFl: number }
interface Path { fls: Fl[]; to: CityCode; arrive: ISODate; st: { at: CityCode; idx: number }[] }
type Frame = { kind: "one-ways" } | { kind: "rt"; c: CityCode; back: Fl } | { kind: "dc-rts" };
interface Cand { fls: Fl[]; st: STDraft[]; frame: Frame["kind"]; seg: { entry: CityCode; exit: CityCode }[] }

const owFl = (l: CachedLeg): Fl => {
  const t: TDraft = { kind: "one-way", fare: l };
  return { from: l.from, to: l.to, depart: l.depart, arrive: arrivalOf(l.depart, l.departAt, l.durationMin, parseItinerary(l.link)?.[0]?.arrives), fare: l, t, ret: false };
};
const rtFls = (l: CachedLeg): [Fl, Fl] => {
  const t: TDraft = { kind: "round-trip", fare: l };
  const it = parseItinerary(l.link);
  return [
    { from: l.from, to: l.to, depart: l.depart, arrive: arrivalOf(l.depart, l.departAt, l.durationMin, it?.[0]?.arrives), fare: l, t, ret: false },
    { from: l.to, to: l.from, depart: l.return!, arrive: arrivalOf(l.return!, undefined, undefined, it?.[1]?.arrives), fare: l, t, ret: true },
  ];
};

/** Two flights on separate tickets: may the second leave on the first one's arrival day? (§5.2, times known) */
function sameDayOk(a: Fl, b: Fl): boolean {
  if (a.ret || b.ret) return false;
  // Both links read: a's landing and b's departure are local clock times in the same city (C66).
  const la = parseItinerary(a.fare.link)?.[0], lb = parseItinerary(b.fare.link)?.[0];
  const linked = la && lb ? [Date.parse(`${la.arrives}Z`), Date.parse(`${lb.departs}Z`)] : null;
  if (!linked && (!a.fare.departAt || a.fare.durationMin === undefined || !b.fare.departAt)) return false;
  const arr = linked ? linked[0] : Date.parse(a.fare.departAt!) + a.fare.durationMin! * 60_000;
  const dep = linked ? linked[1] : Date.parse(b.fare.departAt!);
  if (isNaN(arr) || isNaN(dep)) return false;
  const differentAirports = !!a.fare.toAirport && !!b.fare.fromAirport && a.fare.toAirport !== b.fare.fromAirport;
  const needH = differentAirports ? 6 : 4; // treated as international (4 h) because hub countries aren't known here
  return dep - arr >= needH * 3_600_000;
}

const gfOneWay = (from: string, to: string, date: ISODate) => segmentsUrl([{ from, to, date }]);
const fromCode = (f: Fl) => (f.ret ? f.fare.toAirport : f.fare.fromAirport) ?? f.from;
const toCode = (f: Fl) => (f.ret ? f.fare.fromAirport : f.fare.toAirport) ?? f.to;

function hash16(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

let regionNames: Intl.DisplayNames | null = null;
export function countryName(cc: Country): string {
  try {
    regionNames ??= new Intl.DisplayNames(["en"], { type: "region" });
    return regionNames.of(cc) ?? cc;
  } catch {
    return cc;
  }
}
const usd = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
/** One-way drive time to the nearest 5 minutes: 1.3 -> "1h 20m", 3 -> "3h". */
export function driveText(hours: number): string {
  const min = Math.round((hours * 60) / 5) * 5;
  const h = Math.floor(min / 60), m = min % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

// ---------- windows ----------
interface Win { from: ISODate; to: ISODate }
/** Loose arrival/departure date bounds per segment, used for query windows and needs (§5.2, §6.2). */
function segmentWindows(segs: Segment[], today: ISODate): { arr: Win[]; dep: Win[] } {
  const arr: Win[] = [], dep: Win[] = [];
  let prev: Win | null = null;
  for (const s of segs) {
    let a: Win, d: Win;
    if (s.kind === "anchor") {
      a = { from: addDays(s.arrive.date, -s.arrive.flexDays), to: addDays(s.arrive.date, s.arrive.flexDays) };
      d = { from: addDays(a.from, s.stay.min), to: addDays(a.to, s.stay.max) };
    } else if (s.kind === "event") {
      a = { from: addDays(s.eventDate, -s.arriveDaysBefore - s.flexDays), to: addDays(s.eventDate, -s.arriveDaysBefore) };
      d = { from: addDays(s.eventDate, s.leaveDaysAfter), to: addDays(s.eventDate, s.leaveDaysAfter + s.flexDays) };
    } else {
      a = prev ? { from: prev.from, to: addDays(prev.to, 1 + TRIP_ENGINE.maxHubWaitDays + 1) } : { from: addDays(today, 1), to: addDays(today, 365) };
      d = { from: addDays(a.from, s.stay.min), to: addDays(a.to, s.stay.max) };
    }
    if (a.from <= today) a.from = addDays(today, 1);
    arr.push(a);
    dep.push(d);
    prev = d;
  }
  return { arr, dep };
}

// ---------- helpers for the grid and the UI's switched-off codes ----------
/** Columns in the flex grid: the pick's nights ±2 (Design spec 19 §19.3.6). */
export const GRID_NIGHT_COLUMNS = 5;

/** Nights at the place for a single-place trip: from the first leg's arrival day to the last leg's departure. */
export function nightsAt(it: { legs: { depart: ISODate; fare: CachedLeg }[] }): number {
  const a = it.legs[0];
  return daysBetween(arrivalOf(a.depart, a.fare.departAt, a.fare.durationMin), it.legs[it.legs.length - 1].depart);
}

/**
 * Drops fares that touch a code switched off in the UI (TripSpec.excludeCodes, airport tokens or cities).
 * A WAS fare whose airport is unknown is kept only while both DCA and IAD are on (spec §7).
 */
export function excludeLegs(src: LegSource, excl: Set<string>): LegSource {
  const washOff = excl.has("DCA") || excl.has("IAD");
  const endOk = (city: CityCode, airport?: string) =>
    !excl.has(city) && !(airport && excl.has(airport)) && !(city === "WAS" && !airport && washOff);
  const ok = (l: CachedLeg) => endOk(l.from, l.fromAirport) && endOk(l.to, l.toAirport);
  return {
    oneWay: (f, t, a, b) => src.oneWay(f, t, a, b).filter(ok),
    roundTrip: (f, t, a, b, c, d) => src.roundTrip(f, t, a, b, c, d).filter(ok),
    covers: (f) => src.covers(f),
  };
}

// ---------- the search ----------
export function priceTrip(spec: TripSpec, legs: LegSource, places: PlaceIndex, today: ISODate, opts: Partial<EngineOptions> = {}): TripResult {
  const o: EngineOptions = { ...defaultEngineOptions(), ...opts };
  const segs = spec.segments;
  const n = segs.length;
  const travelers = Math.max(1, spec.travelers || 1);
  const excl = new Set((spec.excludeCodes ?? []).map((c) => c.toUpperCase()));
  if (excl.size) legs = excludeLegs(legs, excl);
  const res: ResolvedPlace[] = segs.map((s) => {
    const r = places.resolve(s.place);
    return excl.size ? { ...r, cities: r.cities.filter((c) => !excl.has(c.city)) } : r;
  });
  const win = segmentWindows(segs, today);
  const now = Date.parse(`${today}T12:00:00Z`); // the legs' ages, for C22's order
  const seen = new Set<CachedLeg>();
  let dataAsOf = "";
  const note = (ls: CachedLeg[]) => {
    for (const l of ls) {
      seen.add(l);
      if (l.foundAt > dataAsOf) dataAsOf = l.foundAt;
    }
    return ls;
  };
  const result: TripResult = {
    tripId: spec.id, pricedAt: today, dataAsOf: "", best: null, alternatives: [], needs: [], waitingFor: [], notes: [],
  };
  if (n === 0) {
    result.notes.push("This trip has no places yet.");
    return result;
  }

  // Cached one-way lookups, cheapest leg per (to, depart, arrive) only.
  const owCache = new Map<string, Fl[]>();
  const ow = (from: CityCode, to: CityCode, dFrom: ISODate, dTo: ISODate): Fl[] => {
    if (dFrom > dTo || from === to) return [];
    const k = `${from}|${to}|${dFrom}|${dTo}`;
    let v = owCache.get(k);
    if (!v) {
      const best = new Map<string, Fl>();
      for (const l of note(legs.oneWay(from, to, dFrom, dTo))) {
        const f = owFl(l);
        const kk = `${f.depart}|${f.arrive}`;
        const cur = best.get(kk);
        if (fareBeats(l, cur?.fare, now)) best.set(kk, f); // C22: fit, then fresh first
      }
      v = [...best.values()];
      owCache.set(k, v);
    }
    return v;
  };
  const rtq = (from: CityCode, to: CityCode, dFrom: ISODate, dTo: ISODate, rFrom: ISODate, rTo: ISODate): [Fl, Fl][] => {
    if (dFrom > dTo || rFrom > rTo) return [];
    const best = new Map<string, CachedLeg>();
    for (const l of note(legs.roundTrip(from, to, dFrom, dTo, rFrom, rTo))) {
      const kk = `${l.depart}|${l.return}`;
      const cur = best.get(kk);
      if (fareBeats(l, cur, now)) best.set(kk, l); // C22
    }
    return [...best.values()].map(rtFls);
  };

  /** Direct one-way hop, or (between two non-home places, when nothing direct exists) via a hub overnight. */
  const hop = (from: CityCode, tos: CityCode[], dFrom: ISODate, dTo: ISODate, allowHub: boolean): Path[] => {
    const out: Path[] = [];
    for (const to of tos) for (const f of ow(from, to, dFrom, dTo)) out.push({ fls: [f], to, arrive: f.arrive, st: [] });
    if (out.length || !allowHub || isHome(from) || tos.some(isHome)) return out;
    for (const hub of TRIP_ENGINE.viaHubs) {
      if (hub === from || tos.includes(hub)) continue;
      for (const f1 of ow(from, hub, dFrom, dTo)) {
        for (const to of tos) {
          for (const f2 of ow(hub, to, f1.arrive, addDays(f1.arrive, TRIP_ENGINE.maxHubWaitDays))) {
            if (f2.depart === f1.arrive ? !sameDayOk(f1, f2) : f2.depart < f1.arrive) continue;
            out.push({ fls: [f1, f2], to, arrive: f2.arrive, st: [{ at: hub, idx: 0 }] });
          }
        }
      }
    }
    return out;
  };

  const arrivalOk = (i: number, a: ISODate): boolean => {
    const s = segs[i];
    if (s.kind === "anchor") return a >= addDays(s.arrive.date, -s.arrive.flexDays) && a <= addDays(s.arrive.date, s.arrive.flexDays);
    if (s.kind === "event") return a >= addDays(s.eventDate, -s.arriveDaysBefore - s.flexDays) && a <= addDays(s.eventDate, -s.arriveDaysBefore);
    return a >= win.arr[i].from && a <= win.arr[i].to;
  };
  /** Departure window from segment i for an arrival on `a` (never the arrival day itself). */
  const depWindow = (i: number, a: ISODate): Win => {
    const s = segs[i];
    const w = s.kind === "event"
      ? { from: addDays(s.eventDate, s.leaveDaysAfter), to: addDays(s.eventDate, s.leaveDaysAfter + s.flexDays) }
      : { from: addDays(a, s.stay.min), to: addDays(a, s.stay.max) };
    return { from: maxDate(w.from, addDays(a, 1)), to: w.to };
  };

  const cands: Cand[] = [];
  let capped = false;
  const push = (c: Cand) => {
    if (cands.length >= TRIP_ENGINE.maxCandidates) capped = true;
    else cands.push(c);
  };
  const withPath = (acc: Fl[], st: STDraft[], p: Path) => ({
    fls: [...acc, ...p.fls],
    st: [...st, ...p.st.map((s) => ({ at: s.at, afterFl: acc.length + s.idx }))],
  });

  const finish = (frame: Frame, exit: CityCode, w: Win, acc: Fl[], st: STDraft[], seg: Cand["seg"]) => {
    if (frame.kind === "one-ways") {
      for (const h of HOME) for (const f of ow(exit, h, w.from, w.to)) push({ fls: [...acc, f], st, frame: "one-ways", seg });
      return;
    }
    if (frame.kind !== "rt") return;
    const r = frame.back.depart;
    if (exit === frame.c) {
      if (r >= w.from && r <= w.to) push({ fls: [...acc, frame.back], st, frame: "rt", seg });
      return;
    }
    // Back to the round-trip city on its own ticket, at least one night before the round trip's return flight.
    for (const p of hop(exit, [frame.c], w.from, minDate(w.to, addDays(r, -1)), true)) {
      const gap = daysBetween(p.arrive, r);
      if (gap < 1 || gap > TRIP_ENGINE.maxRejoinDays) continue;
      const x = withPath(acc, st, p);
      push({ fls: [...x.fls, frame.back], st: [...x.st, { at: frame.c, afterFl: x.fls.length - 1 }], frame: "rt", seg });
    }
  };

  const walk = (i: number, entry: CityCode, a: ISODate, acc: Fl[], st: STDraft[], frame: Frame, seg: Cand["seg"]) => {
    if (capped) return;
    const D = depWindow(i, a);
    if (D.from > D.to) return;
    // Exit from the arrival city, or from another city of the place when a real fare covers the hop (§5.2).
    const exits: { city: CityCode; ready: ISODate; path?: Path }[] = [{ city: entry, ready: D.from }];
    for (const c of res[i].cities) {
      if (c.city === entry) continue;
      for (const p of hop(entry, [c.city], addDays(a, 1), addDays(D.to, -1), false)) exits.push({ city: c.city, ready: addDays(p.arrive, 1), path: p });
    }
    for (const ex of exits) {
      const w = { from: maxDate(D.from, ex.ready), to: D.to };
      if (w.from > w.to) continue;
      const base = ex.path ? withPath(acc, st, ex.path) : { fls: acc, st };
      const s2 = [...seg, { entry, exit: ex.city }];
      if (i === n - 1) {
        finish(frame, ex.city, w, base.fls, base.st, s2);
        continue;
      }
      for (const p of hop(ex.city, res[i + 1].cities.map((c) => c.city), w.from, w.to, true)) {
        if (!arrivalOk(i + 1, p.arrive)) continue;
        const x = withPath(base.fls, base.st, p);
        walk(i + 1, p.to, p.arrive, x.fls, x.st, frame, s2);
      }
    }
  };

  const firstDep = { from: addDays(win.arr[0].from, -1), to: win.arr[0].to };
  const tripEnd = addDays(win.dep[n - 1].to, TRIP_ENGINE.maxRejoinDays + 1);

  // Frame 1: separate one-ways out of and back into DC ("2 tickets").
  if (o.pairOneWays) {
    for (const h of HOME) {
      for (const p of hop(h, res[0].cities.map((c) => c.city), firstDep.from, firstDep.to, false)) {
        if (arrivalOk(0, p.arrive)) walk(0, p.to, p.arrive, p.fls, [], { kind: "one-ways" }, []);
      }
    }
  }
  // Frame 2: one DC round trip to a city of the first place, inner one-ways from and back to it.
  for (const h of HOME) {
    for (const c of res[0].cities) {
      for (const [out, back] of rtq(h, c.city, firstDep.from, firstDep.to, addDays(firstDep.from, 1), tripEnd)) {
        if (arrivalOk(0, out.arrive)) walk(0, c.city, out.arrive, [out], [], { kind: "rt", c: c.city, back }, []);
      }
    }
  }
  // Frame 3: one DC round trip per segment, at home in between ("two DC round trips").
  if (n >= 2) {
    const chain = (i: number, dFrom: ISODate, dTo: ISODate, acc: Fl[], seg: Cand["seg"]) => {
      if (capped) return;
      const df = maxDate(dFrom, addDays(win.arr[i].from, -1));
      const dt = minDate(dTo, win.arr[i].to);
      for (const h of HOME) {
        for (const c of res[i].cities) {
          for (const [out, back] of rtq(h, c.city, df, dt, addDays(df, 1), addDays(win.dep[i].to, 1))) {
            if (!arrivalOk(i, out.arrive)) continue;
            const D = depWindow(i, out.arrive);
            if (back.depart < D.from || back.depart > D.to) continue;
            const fls = [...acc, out, back];
            const s2 = [...seg, { entry: c.city, exit: c.city }];
            if (i === n - 1) push({ fls, st: [], frame: "dc-rts", seg: s2 });
            else chain(i + 1, addDays(back.arrive, 1), addDays(back.arrive, TRIP_ENGINE.maxHomeGapDays), fls, s2);
          }
        }
      }
    };
    chain(0, firstDep.from, firstDep.to, [], []);
  }

  // ---------- build, rank, pick ----------
  const exploreIdx = segs.findIndex((s) => s.kind === "explore");
  const cityInfo = (i: number, c: CityCode) => res[i].cities.find((x) => x.city === c);
  const hasPreferred = (i: number) => segs[i].kind !== "explore" && res[i].cities.some((c) => c.preferred);
  type Built = Itinerary & { frame: Cand["frame"]; driveHours: number; altUsed: { seg: number; pref: CityCode; alt: CityCode; hours: number }[]; exploreCountry?: Country; homeOneWays: boolean };

  const build = (c: Cand): Built => {
    const tdrafts: TDraft[] = [];
    for (const f of c.fls) if (!tdrafts.includes(f.t)) tdrafts.push(f.t);
    const tickets: Ticket[] = tdrafts.map((t) => ({ kind: t.kind, legs: [], priceUsd: t.fare.priceUsd }));
    const pl: PricedLeg[] = c.fls.map((f, i) => {
      const ti = tdrafts.indexOf(f.t);
      tickets[ti].legs.push(i);
      const url = f.t.kind === "round-trip"
        ? gfRoundTrip(f.t.fare.fromAirport ?? f.t.fare.from, f.t.fare.toAirport ?? f.t.fare.to, f.t.fare.depart, f.t.fare.return!)
        : gfOneWay(fromCode(f), toCode(f), f.depart);
      return { from: f.from, to: f.to, depart: f.depart, priceUsd: f.t.fare.priceUsd, ticket: ti, fare: f.fare, checkLiveUrl: url };
    });
    const selfTransfers: SelfTransfer[] = c.st.map((s) => ({
      at: s.at, afterLeg: s.afterFl, overnight: true, note: `Self-transfer, overnight at ${s.at}, hotel not included`,
    }));
    const totalUsd = Math.round(tickets.reduce((a, t) => a + t.priceUsd, 0) * travelers);
    const oldest = Math.max(0, ...tdrafts.map((t) => daysBetween(t.fare.foundAt.slice(0, 10), today)));
    let rank = totalUsd
      + TRIP_ENGINE.staleUsdPerDay * Math.min(TRIP_ENGINE.staleCapDays, Math.max(0, oldest - TRIP_ENGINE.staleAfterDays))
      + TRIP_ENGINE.selfTransferUsd * selfTransfers.length;
    let exploreCountry: Country | undefined;
    if (exploreIdx >= 0 && c.seg[exploreIdx]) {
      exploreCountry = cityInfo(exploreIdx, c.seg[exploreIdx].entry)?.country;
      const pc = res[exploreIdx].preferredCountries;
      if (pc.length && exploreCountry && !pc.includes(exploreCountry)) rank += res[exploreIdx].preferUsd;
    }
    let driveHours = 0;
    const altUsed: Built["altUsed"] = [];
    c.seg.forEach((s, i) => {
      if (!hasPreferred(i)) return;
      const pref = res[i].cities.find((x) => x.preferred)!.city;
      for (const city of [s.entry, s.exit]) {
        const h = cityInfo(i, city)?.extraDriveHours ?? 0;
        driveHours += h;
        if (city !== pref && !altUsed.some((u) => u.seg === i && u.alt === city)) altUsed.push({ seg: i, pref, alt: city, hours: h });
      }
    });
    rank += driveHours * o.driveUsdPerHour; // once per party (one car), §5.4
    const sig = pl.map((l) => `${l.from}>${l.to}@${l.depart}#${l.ticket}`).join(",") + "|" + tickets.map((t) => t.kind[0]).join("");
    return {
      key: hash16(sig), legs: pl, tickets, totalUsd, ticketCount: tickets.length, selfTransfers,
      rankUsd: Math.round(rank), why: "",
      googleFlightsUrl: gfMultiCity(c.fls.map((f) => ({ from: fromCode(f), to: toCode(f), date: f.depart }))),
      frame: c.frame, driveHours, altUsed, exploreCountry,
      homeOneWays: tickets.some((t) => t.kind === "one-way" && t.legs.some((li) => isHome(pl[li].from) || isHome(pl[li].to))),
    };
  };

  const byKey = new Map<string, Built>();
  for (const c of cands) {
    const it = build(c);
    const cur = byKey.get(it.key);
    if (!cur || it.rankUsd < cur.rankUsd) byKey.set(it.key, it);
  }
  const all = [...byKey.values()].sort((a, b) => a.rankUsd - b.rankUsd || a.totalUsd - b.totalUsd || a.key.localeCompare(b.key));

  // Alternate airports (§5.4): an itinerary using a non-preferred group city is shown only when it nets
  // >= altMinNetSavingsUsd after driving, against the best preferred-only itinerary.
  const prefBest = all.find((it) => it.altUsed.length === 0) ?? null;
  const netSavings = (it: Built) => (prefBest ? prefBest.totalUsd - it.totalUsd - it.driveHours * o.driveUsdPerHour : Infinity);
  const eligible = all.filter((it) => it.altUsed.length === 0 || netSavings(it) >= o.altMinNetSavingsUsd);
  const nearMiss = prefBest ? all.find((it) => it.altUsed.length > 0 && it.totalUsd < prefBest.totalUsd && netSavings(it) < o.altMinNetSavingsUsd) : undefined;

  const strip = (it: Built): Itinerary => {
    const { frame: _f, driveHours: _d, altUsed: _a, exploreCountry: _e, homeOneWays: _h, ...rest } = it;
    return rest;
  };

  // Region ranking (first explore segment): best eligible itinerary per entry country.
  if (exploreIdx >= 0) {
    const countries: Country[] = [];
    for (const c of res[exploreIdx].cities) if (!countries.includes(c.country)) countries.push(c.country);
    const rows: RegionRow[] = countries.map((cc) => {
      const b = eligible.find((it) => it.exploreCountry === cc);
      return b ? { country: cc, bestTotalUsd: b.totalUsd, rankUsd: b.rankUsd, key: b.key } : { country: cc, bestTotalUsd: null, rankUsd: 0 };
    });
    rows.sort((a, b) => (a.bestTotalUsd === null ? 1 : 0) - (b.bestTotalUsd === null ? 1 : 0) || a.rankUsd - b.rankUsd);
    result.region = rows;
  }

  // Flex grid (§5.5): event trips with a single place. Rows = departure dates, columns = nights at the place.
  if (n === 1 && segs[0].kind === "event") {
    const s = segs[0];
    const outDates: ISODate[] = [];
    for (let k = s.flexDays; k >= 0; k--) outDates.push(addDays(s.eventDate, -s.arriveDaysBefore - k));
    // Centre on the pick's nights; with no pick, start at the shortest stay that covers the event.
    const minStay = Math.max(1, s.arriveDaysBefore + s.leaveDaysAfter);
    const lo = eligible.length ? Math.max(1, nightsAt(eligible[0]) - 2) : minStay;
    const nights = Array.from({ length: GRID_NIGHT_COLUMNS }, (_, i) => lo + i);
    const cells: FlexCell[][] = outDates.map((od) => nights.map((nt) => {
      const it = eligible.find((x) => x.legs[0].depart === od && nightsAt(x) === nt);
      return it ? { out: od, nights: nt, totalUsd: it.totalUsd, key: it.key } : { out: od, nights: nt, totalUsd: null };
    }));
    result.grid = { outDates, nights, cells, stayOf: `in ${res[0].label}` } satisfies FlexGrid;
  }

  if (eligible.length) {
    const best = eligible[0];
    best.why = whyLine(best, eligible, all, prefBest, nearMiss, result.region, o);
    const sn = savingsNote(best, prefBest, o, result.region, exploreIdx >= 0 ? res[exploreIdx] : undefined);
    if (sn) best.savingsNote = sn;
    result.best = strip(best);
    result.alternatives = eligible.slice(1, 1 + TRIP_ENGINE.alternatives).map((it) => {
      it.why = altWhy(it, best);
      return strip(it);
    });
  }

  // Needs and waiting list (§6.2), from the trip's structure, independent of which candidates were found.
  const sn = structuralNeeds(segs, res, win, legs, note);
  result.needs = sn.needs;
  // Grid routes (§6.2 step 2): blank flex-grid cells need the route calendars both ways and the round trips.
  if (result.grid && result.grid.cells.some((row) => row.some((c) => c.totalUsd === null))) {
    const g = result.grid;
    const outM = monthsIn(g.outDates[0], g.outDates[g.outDates.length - 1]);
    const backM = monthsIn(addDays(g.outDates[0], g.nights[0]), addDays(g.outDates[g.outDates.length - 1], g.nights[g.nights.length - 1] + 1));
    for (const c of res[0].cities) {
      for (const nd of [
        { from: ROUTE_HOME, to: c.city, oneWay: true, months: outM, reason: "anchor" },
        { from: ROUTE_HOME, to: c.city, oneWay: false, months: outM, reason: "anchor" },
        { from: c.city, to: ROUTE_HOME, oneWay: true, months: backM, reason: "home" },
      ] as RouteNeed[]) {
        if (!result.needs.some((x) => x.from === nd.from && x.to === nd.to && x.oneWay === nd.oneWay)) result.needs.push(nd);
      }
    }
  }
  if (!result.best) {
    result.waitingFor = sn.waitingFor;
    result.notes.push("No complete trip from real fares yet.");
    if (sn.uncovered.length) {
      const shown = sn.uncovered.slice(0, 4);
      const more = sn.uncovered.length - shown.length;
      result.notes.push(`No fares have been pulled yet from ${shown.join(", ")}${more ? ` and ${more} more` : ""}.`);
    }
    if (!sn.waitingFor.length) result.notes.push("Real fares exist for each part of this trip, but none fit these dates and stay lengths together.");
  }
  if (capped) result.notes.push("Search stopped early: too many combinations. Narrow the dates or places.");
  result.dataAsOf = dataAsOf;
  return result;
}

function altWhy(it: Itinerary & { frame: string }, best: Itinerary): string {
  const d = it.totalUsd - best.totalUsd;
  const shape = it.frame === "dc-rts" ? "Two DC round trips" : it.ticketCount === 1 ? "One round trip" : `${it.ticketCount} tickets`;
  return `${shape}, ${d === 0 ? "same total as the best trip" : `${usd(d)} more than the best trip`}`;
}

type BuiltLike = Itinerary & { frame: string; driveHours: number; altUsed: { seg: number; pref: CityCode; alt: CityCode; hours: number }[]; exploreCountry?: Country; homeOneWays: boolean };

/** One line from the rank components (§5.6). */
function whyLine(best: BuiltLike, eligible: BuiltLike[], all: BuiltLike[], prefBest: BuiltLike | null, nearMiss: BuiltLike | undefined, region: RegionRow[] | undefined, o: EngineOptions): string {
  const parts: string[] = [];
  if (best.frame === "dc-rts") {
    const pairing = all.find((it) => it.frame === "one-ways");
    parts.push(pairing ? `Two DC round trips: ${usd(pairing.totalUsd - best.totalUsd)} less than the cheapest one-way pairing` : "Two DC round trips");
  } else if (best.homeOneWays) {
    const rt = all.find((it) => !it.homeOneWays);
    parts.push(rt ? `${best.ticketCount} tickets: ${usd(rt.totalUsd - best.totalUsd)} less than the cheapest round trip` : `${best.ticketCount} tickets: no round trip fits these dates`);
  } else {
    parts.push("Cheapest complete trip");
  }
  if (region && best.exploreCountry) {
    const other = region.find((r) => r.country !== best.exploreCountry && r.bestTotalUsd !== null);
    if (other) {
      const d = other.bestTotalUsd! - best.totalUsd;
      const me = countryName(best.exploreCountry), them = countryName(other.country);
      parts.push(d >= 0 ? `${me} beat ${them} by ${usd(d)}` : `${me} kept over ${them}, which was ${usd(d)} cheaper (within your ${me} preference)`);
    }
  }
  if (nearMiss && prefBest && best.altUsed.length === 0) {
    const a = nearMiss.altUsed[0];
    const fareSave = prefBest.totalUsd - nearMiss.totalUsd;
    const net = fareSave - nearMiss.driveHours * o.driveUsdPerHour;
    parts.push(`${a.pref}: ${a.alt} was ${usd(fareSave)} cheaper on fares, ${net <= 0 ? "$0" : usd(net)} after ${driveText(nearMiss.driveHours)} of driving`);
  }
  if (best.selfTransfers.length) {
    parts.push(best.selfTransfers.length === 1 ? `1 self-transfer, overnight at ${best.selfTransfers[0].at}` : `${best.selfTransfers.length} self-transfers`);
  }
  return parts.join("; ");
}

/** Canonical copy (Design, Dec 13): "Fly from SAT instead of AUS · save $212 after 1h 20m drive". */
function savingsNote(best: BuiltLike, prefBest: BuiltLike | null, o: EngineOptions, region?: RegionRow[], explore?: ResolvedPlace): string | undefined {
  if (region && explore && best.exploreCountry && explore.preferredCountries.length && !explore.preferredCountries.includes(best.exploreCountry)) {
    const pref = region.find((r) => explore.preferredCountries.includes(r.country) && r.bestTotalUsd !== null);
    const name = countryName(best.exploreCountry);
    return pref
      ? `${name} instead of ${countryName(pref.country)} · save ${usd(pref.bestTotalUsd! - best.totalUsd)}`
      : `${name}: no complete trip through ${explore.preferredCountries.map(countryName).join(" or ")} from real fares`;
  }
  const a = best.altUsed[0];
  if (!a) return undefined;
  if (!prefBest) return `Fly from ${a.alt} instead of ${a.pref} · no real fare from ${a.pref} for these dates · ${driveText(a.hours)} drive`;
  const net = prefBest.totalUsd - best.totalUsd - best.driveHours * o.driveUsdPerHour;
  return `Fly from ${a.alt} instead of ${a.pref} · save ${usd(net)} after ${driveText(a.hours)} drive`;
}

/**
 * What the engine lacked, from the trip's structure (§6.2): for each move (DC -> first place, place -> place,
 * last place -> DC), an origin sweep for origins never pulled, a targeted route call for pairs with no fare in the
 * window, and via-hub sweeps when a pulled origin still has nothing direct into the next place.
 */
function structuralNeeds(segs: Segment[], res: ResolvedPlace[], win: { arr: Win[]; dep: Win[] }, legs: LegSource, note: (l: CachedLeg[]) => CachedLeg[]) {
  const needs: RouteNeed[] = [];
  const waitingFor: { from: CityCode; to: CityCode }[] = [];
  const uncovered: CityCode[] = [];
  const add = (nd: RouteNeed) => {
    const cur = needs.find((x) => x.from === nd.from && x.to === nd.to && x.oneWay === nd.oneWay);
    if (cur) {
      for (const m of nd.months) if (!cur.months.includes(m)) cur.months.push(m);
      cur.months.sort();
    } else needs.push(nd);
  };
  const reasonOf = (s: Segment): RouteNeed["reason"] => (s.kind === "explore" ? "explore" : "anchor");
  const ordered = (r: ResolvedPlace) => {
    const pc = r.preferredCountries;
    return [...r.cities].sort((a, b) => Number(b.preferred) - Number(a.preferred) || (pc.includes(a.country) ? 0 : 1) - (pc.includes(b.country) ? 0 : 1));
  };
  const n = segs.length;
  for (let t = 0; t <= n; t++) {
    const fromHome = t === 0, toHome = t === n;
    const w = fromHome ? { from: addDays(win.arr[0].from, -1), to: win.arr[0].to } : win.dep[t - 1];
    const months = monthsIn(w.from, w.to);
    const froms = fromHome ? [ROUTE_HOME] : ordered(res[t - 1]).map((c) => c.city);
    const tos = toHome ? [ROUTE_HOME] : ordered(res[t]).map((c) => c.city);
    const reason: RouteNeed["reason"] = toHome ? "home" : reasonOf(segs[t]);
    const missing: { from: CityCode; to: CityCode }[] = [];
    let anyFare = false;
    for (const from of froms) {
      const covered = fromHome || legs.covers(from);
      // Into DC, a targeted route call is cheaper than a sweep of the whole origin (spec §6.2).
      if (!covered && !toHome && !uncovered.includes(from)) uncovered.push(from);
      if (!covered && !toHome) add({ from, to: null, oneWay: true, months: [...months], reason });
      for (const to of tos) {
        const homes = fromHome || toHome ? HOME : [];
        const fromSet = fromHome ? homes : [from];
        const toSet = toHome ? homes : [to];
        let has = false;
        for (const f of fromSet) for (const tt of toSet) {
          if (note(legs.oneWay(f, tt, w.from, w.to)).length) has = true;
          if ((fromHome || toHome) && note(legs.roundTrip(fromHome ? f : tt, fromHome ? tt : f, fromHome ? w.from : "0000-01-01", fromHome ? w.to : "9999-12-31", toHome ? w.from : "0000-01-01", toHome ? w.to : "9999-12-31")).length) has = true;
        }
        if (has) anyFare = true;
        else {
          missing.push({ from, to });
          if (covered || toHome) add({ from, to, oneWay: true, months: [...months], reason });
        }
      }
    }
    if (anyFare) continue;
    // Nothing at all for this move: it is what the trip waits for. A group with a preferred city waits on it.
    const prefFrom = !fromHome && res[t - 1].cities.find((c) => c.preferred)?.city;
    for (const m of missing) {
      if (prefFrom && m.from !== prefFrom) continue;
      if (waitingFor.length < TRIP_ENGINE.maxWaitingFor && !waitingFor.some((x) => x.from === m.from && x.to === m.to)) waitingFor.push(m);
    }
    if (!fromHome && !toHome) {
      for (const from of froms) {
        if (!legs.covers(from)) continue;
        for (const hub of TRIP_ENGINE.viaHubs) {
          if (hub === from) continue;
          add({ from: hub, to: null, oneWay: true, months: [...months], reason: "via-hub" });
          add({ from, to: hub, oneWay: true, months: [...months], reason: "via-hub" });
        }
      }
    }
  }
  return { needs, waitingFor, uncovered };
}

/** What the engine wished it had for this trip; tb-watches turns these into calls (§6.2). */
export function routeNeeds(spec: TripSpec, places: PlaceIndex, legs: LegSource, today: ISODate): RouteNeed[] {
  return priceTrip(spec, legs, places, today).needs;
}

export { sqliteLegSource, staticLegSource } from "./legs";
