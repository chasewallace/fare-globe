// Countries-per-dollar leaderboard: every complete DC trip in the snapshot that is priced entirely from
// real observed fares, ranked by the fuzzy score. Pure; tested in leaderboard.test.ts.
//
// Rules
// - Real fares only (Chase, Dec 13: "no estimates anywhere"). A trip is ranked only when every leg is an
//   observed fare, no leg is missing, and nothing in it is a guessed ground leg. So these are never
//   ranked: open-jaw estimates, round trip + bus/train/ferry, stitched rungs or chains with ground legs.
//   Complete-trip pricing (PR #24) removed all of those from the export, along with combos/CC.json, so
//   the board ranks the country files' city rows. A trip that can't be fully priced is simply absent.
// - Two real one-ways paired into one trip count (Chase, Dec 13, 10:03 AM): out from DC, home into DC,
//   both observed fares, labeled "2 tickets". Since complete-trip pricing (PR #24) the export carries no
//   estimate flags at all: every row is a complete trip whose pieces are observed fares.
// - Complete trips only: the first flight leaves DC (DCA, IAD, BWI or WAS) and the trip comes home to DC,
//   either on a DC round trip or on a final one-way into DC. One-way fares alone are never ranked.
// - Countries visited = distinct destination countries, never the US. Ground legs would have counted the
//   country they reach, but no ground leg has a real price today, so none is ranked.
// - Distance = great-circle km from DC (IAD) to the farthest stop.
import { haversineKm } from "../antipode";
import { countryName } from "../countries";
import { ORIGIN } from "../geo";
import type { CountryResponse, Fare, Option } from "../types";
import { fuzzyScore } from "./score";

export const DC_CODES = new Set(["DCA", "IAD", "BWI", "WAS"]);
const HOME_COUNTRY = "US";

export type EntryKind = "single" | "multi";

export interface Entry {
  /** dedupe key: the set of cities, order-free */
  key: string;
  kind: EntryKind;
  /** country card a tap opens: the first destination country */
  cc: string;
  title: string;
  /** destination countries, in trip order, US excluded */
  countries: string[];
  price: number;
  km: number;
  score: number;
  /** how the trip is built, e.g. "round trip" */
  label: string;
  depart: string | null;
  return: string | null;
  /** oldest leg, in days */
  seenDaysAgo: number;
  legs: Fare[];
}

/** IATA code -> [lat, lng], or null when unknown. */
export type PlaceLookup = (code: string) => [number, number] | null;

const isDc = (code: string | null | undefined) => !!code && DC_CODES.has(code);
const isDcRoundTrip = (f: Fare) => !f.oneWay && !!f.return && isDc(f.originAirport);

/** Starts and ends in DC. */
export function isCompleteDcTrip(legs: Fare[]): boolean {
  if (!legs.length || !isDc(legs[0].originAirport)) return false;
  if (legs.some(isDcRoundTrip)) return true;
  const last = legs[legs.length - 1];
  return last.oneWay && (isDc(last.destAirport) || isDc(last.destCity));
}

/** Label for two real one-ways paired into one complete trip. */
export const TWO_TICKETS = "2 tickets";

/**
 * Two observed one-ways: out from DC, home into DC, home departing after the outbound.
 */
export function isRealOneWayPair(o: Option): boolean {
  if (o.structure !== "two-one-ways" || o.total == null || o.legs.length !== 2) return false;
  const [out, home] = o.legs;
  if (!out.oneWay || !home.oneWay || !isDc(out.originAirport) || !(isDc(home.destAirport) || isDc(home.destCity))) return false;
  if (!(home.depart > out.depart)) return false;
  if (o.legs.some((l) => !Number.isFinite(l.price) || l.price <= 0)) return false;
  return Math.abs(out.price + home.price - o.total) < 1;
}

/** Every leg is a real observed fare, nothing is missing or guessed, and the total is the sum of the legs. */
export function isRealOption(o: Option): boolean {
  if (o.structure === "two-one-ways") return isRealOneWayPair(o);
  if (o.structure !== "round-trip" || o.total == null) return false;
  if (!o.legs.length || o.legs.some((l) => !Number.isFinite(l.price) || l.price <= 0)) return false;
  return Math.abs(o.legs.reduce((s, l) => s + l.price, 0) - o.total) < 1;
}

/** Distinct destination countries in order, without the US. */
export function destinationCountries(codes: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const c of codes) if (c && c !== HOME_COUNTRY && !out.includes(c)) out.push(c);
  return out;
}

function farthestKm(codes: string[], place: PlaceLookup): number | null {
  let best: number | null = null;
  for (const code of codes) {
    const p = place(code);
    if (!p) continue;
    const km = haversineKm(ORIGIN.lat, ORIGIN.lng, p[0], p[1]);
    if (best === null || km > best) best = km;
  }
  return best;
}

/** First and last dates across the legs. */
function span(legs: Fare[]): { depart: string | null; return: string | null } {
  const ds = legs.map((l) => l.depart).filter(Boolean).sort();
  const rs = legs.map((l) => l.return ?? (l.oneWay ? l.depart : null)).filter((x): x is string => !!x).sort();
  return { depart: ds[0] ?? null, return: rs[rs.length - 1] ?? null };
}

const labelOf = (o: Option) => (o.structure === "two-one-ways" ? TWO_TICKETS : o.label);

const cityKey = (cities: string[]) => [...new Set(cities)].sort().join("+");

/** Legs flown to a destination (not the one-way home). */
const destLegs = (legs: Fare[]) => legs.filter((l) => !(l.oneWay && (isDc(l.destAirport) || isDc(l.destCity))));

function entry(base: Omit<Entry, "score" | "km" | "depart" | "return" | "seenDaysAgo">, placeCodes: string[], place: PlaceLookup): Entry | null {
  const km = farthestKm(placeCodes, place);
  if (km === null) return null;
  const score = fuzzyScore({ price: base.price, countries: base.countries.length, km });
  if (score === null) return null;
  return { ...base, km, score, ...span(base.legs), seenDaysAgo: Math.max(0, ...base.legs.map((l) => l.seenDaysAgo ?? 0)) };
}

/** Real, complete options on one country file's city rows: DC round trips and "2 tickets" pairs. */
export function singleEntries(file: CountryResponse, place: PlaceLookup): Entry[] {
  const out: Entry[] = [];
  for (const row of file.fares) {
    const opts: Option[] = row.options?.length
      ? row.options
      : row.trip
        ? [{ structure: row.trip.kind, label: row.trip.kind === "two-one-ways" ? TWO_TICKETS : "round trip", total: row.price, legs: row.trip.pieces, googleFlightsUrl: row.trip.googleFlightsUrl }]
        : isDcRoundTrip(row)
          ? [{ structure: "round-trip", label: "round trip", total: row.price, legs: [row], googleFlightsUrl: "" }]
          : [];
    for (const o of opts) {
      if (!isRealOption(o) || !isCompleteDcTrip(o.legs)) continue;
      const dests = destLegs(o.legs);
      const countries = destinationCountries(dests.map((l) => l.countryCode));
      if (!countries.length) continue;
      const e = entry(
        {
          key: cityKey(dests.map((l) => l.destCity)),
          kind: countries.length > 1 ? "multi" : "single",
          cc: countries[0],
          title: countries.length > 1 ? countries.map(countryName).join(" + ") : `${row.destCityName}, ${countryName(countries[0])}`,
          countries,
          price: o.total!,
          label: labelOf(o),
          legs: o.legs,
        },
        dests.flatMap((l) => [l.destAirport, l.destCity]),
        place,
      );
      if (e) out.push(e);
    }
  }
  return out;
}

/** One trip of multi.json (src/multi.ts): every leg a real fare, DC to DC. */
export interface MultiTripDoc {
  shape: "open-jaw" | "side-trip";
  cities: string[];
  countries: string[];
  label: string;
  price: number;
  depart: string;
  return: string;
  nights: number;
  legs: Fare[];
  googleFlightsUrl: string;
}

export interface MultiDoc {
  trips: MultiTripDoc[];
}

/**
 * multi.json's trips as entries, checked again here: complete DC to DC, every leg priced, the total the sum of
 * the legs, every leg leaving after the one before, at least two destination countries.
 */
export function multiEntries(doc: MultiDoc | null | undefined, place: PlaceLookup): Entry[] {
  const out: Entry[] = [];
  for (const t of doc?.trips ?? []) {
    const legs = Array.isArray(t?.legs) ? t.legs : [];
    if (legs.length < 3 || !isCompleteDcTrip(legs)) continue;
    if (legs.some((l) => !Number.isFinite(l.price) || l.price <= 0)) continue;
    if (Math.abs(legs.reduce((s, l) => s + l.price, 0) - t.price) >= 1) continue;
    if (legs.slice(1).some((l, i) => !(l.depart > legs[i].depart))) continue;
    const dests = destLegs(legs);
    const countries = destinationCountries(dests.map((l) => l.countryCode));
    if (countries.length < 2) continue;
    const stops = t.shape === "side-trip" ? dests.slice(0, -1) : dests;
    const e = entry(
      {
        key: cityKey(dests.map((l) => l.destCity)),
        kind: "multi",
        cc: countries[0],
        title: stops.map((l) => l.destCityName || l.destCity).join(" → "),
        countries,
        price: t.price,
        label: t.label,
        legs,
      },
      dests.flatMap((l) => [l.destAirport, l.destCity]),
      place,
    );
    if (e) out.push({ ...e, depart: t.depart ?? e.depart, return: t.return ?? e.return });
  }
  return out;
}

export interface Snapshot {
  countries: CountryResponse[];
  /** multi.json (null when the snapshot has none) */
  multi?: MultiDoc | null;
}

const byScore = (a: Entry, b: Entry) => b.score - a.score || a.price - b.price || a.title.localeCompare(b.title);

/** The best entry per set of cities, in the order given. */
export function bestPerKey(entries: Entry[]): Entry[] {
  const best = new Map<string, Entry>();
  for (const e of entries) {
    const cur = best.get(e.key);
    if (!cur || e.score > cur.score || (e.score === cur.score && e.price < cur.price)) best.set(e.key, e);
  }
  return [...best.values()].sort(byScore);
}

/**
 * Every real, complete DC trip, best score first, every version of each set of cities kept: the board applies
 * the shared filters first and then keeps the best per set of cities (bestPerKey), so a trip-length filter
 * still finds a 7-night version of a city whose cheapest trip is 25 nights.
 */
export function allTrips(snap: Snapshot, place: PlaceLookup): Entry[] {
  return [...snap.countries.flatMap((f) => singleEntries(f, place)), ...multiEntries(snap.multi, place)].sort(byScore);
}

/** Every real, complete DC trip, best score first (ties: cheaper first). One entry per set of cities. */
export function rankTrips(snap: Snapshot, place: PlaceLookup): Entry[] {
  return bestPerKey(allTrips(snap, place));
}
