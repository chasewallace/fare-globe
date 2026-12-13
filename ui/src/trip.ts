// Turns a combo option (one ticket structure) into the ordered route the card timeline and the
// globe both draw: home -> flights and ground legs -> home. Pure (unit-tested in trip.test.ts).
import { GROUND } from "../../src/config";
import type { Combo, Fare, GroundMode, Option, Structure } from "./types";

export const HOME_CODES = new Set(["WAS", "DCA", "IAD", "BWI"]);

export interface Place {
  city: string; // city code, or "WAS" for home
  cityName: string;
  airport?: string; // IATA airport when known
  date?: string;
  stopNumber?: number; // numbered disc for chains (1..n)
  home?: boolean;
}

export type Segment =
  | { kind: "flight"; n: number; from: Place; to: Place; fare: Fare | null; returnHalf: boolean }
  | { kind: "ground"; from: Place; to: Place; km: number | null; hint?: string; mode?: GroundMode };

export interface Route {
  places: Place[]; // places[i] -> segments[i] -> places[i+1]
  segments: Segment[];
  flights: number; // flight segment count
}

const isHome = (code: string | undefined) => !!code && HOME_CODES.has(code);

interface Stop {
  city: string;
  cityName: string;
}

function stopsOf(c: Combo): Stop[] {
  if (c.stops && c.stops.length >= 2) return c.stops.map((s) => ({ city: s.city, cityName: s.cityName }));
  return [
    { city: c.cityA, cityName: c.cityAName },
    { city: c.cityB, cityName: c.cityBName },
  ];
}

/** Ground distance between two stops: combo.ground first, then combo.groundKm for the A<->B pair. */
function groundBetween(c: Combo, a: string, b: string): { km: number | null; hint?: string; mode?: GroundMode } {
  const g = c.ground?.find((x) => (x.from === a && x.to === b) || (x.from === b && x.to === a));
  if (g) return { km: g.km, hint: g.hint, mode: g.mode ?? c.groundMode };
  const pair = new Set([c.cityA, c.cityB]);
  if (pair.has(a) && pair.has(b)) return { km: c.groundKm, hint: c.groundHint, mode: c.groundMode };
  return { km: null };
}

type Hop = { kind: "flight" | "ground"; from: string; to: string };

/** The skeleton of hops for a structure, before fares are matched in. */
export function skeleton(structure: Structure, c: Combo, legs: Fare[] = []): Hop[] {
  const s = stopsOf(c);
  const A = s[0].city;
  const B = s[1].city;
  switch (structure) {
    case "rt-a-ground-back":
      return [
        { kind: "flight", from: "WAS", to: A },
        { kind: "ground", from: A, to: B },
        { kind: "ground", from: B, to: A },
        { kind: "flight", from: A, to: "WAS" },
      ];
    case "rt-b-ground-start":
      return [
        { kind: "flight", from: "WAS", to: B },
        { kind: "ground", from: B, to: A },
        { kind: "ground", from: A, to: B },
        { kind: "flight", from: B, to: "WAS" },
      ];
    case "round-trip":
      return [
        { kind: "flight", from: "WAS", to: A },
        { kind: "flight", from: A, to: "WAS" },
      ];
    case "three-city-chain":
    case "two-one-ways":
    case "open-jaw-estimate":
    default: {
      const hops: Hop[] = [{ kind: "flight", from: "WAS", to: s[0].city }];
      for (let i = 0; i < s.length - 1; i++) {
        const from = s[i].city;
        const to = s[i + 1].city;
        // Between stops it is a flight when the option carries a leg into the next stop.
        const flown = legs.some((l) => l.destCity === to);
        hops.push({ kind: flown ? "flight" : "ground", from, to });
      }
      hops.push({ kind: "flight", from: s[s.length - 1].city, to: "WAS" });
      return hops;
    }
  }
}

/** Build the full route for one option of a combo. */
export function buildRoute(c: Combo, opt: Option): Route {
  const names = new Map<string, string>();
  for (const s of stopsOf(c)) names.set(s.city, s.cityName);
  names.set("WAS", "Washington");

  const hops = skeleton(opt.structure, c, opt.legs);
  const used = new Set<Fare>();
  // Match each flight hop to a leg: outbound/intermediate by destCity, home-bound by a US destination.
  // A round-trip fare (return date set) covers both its outbound hop and the hop home from the same city.
  const fareFor = (h: Hop): { fare: Fare | null; returnHalf: boolean } => {
    const match = opt.legs.find(
      (l) => !used.has(l) && (h.to === "WAS" ? isHome(l.destCity) || isHome(l.destAirport) : l.destCity === h.to),
    );
    if (match) {
      used.add(match);
      return { fare: match, returnHalf: false };
    }
    if (h.to === "WAS") {
      const rt = opt.legs.find((l) => l.return && l.destCity === h.from);
      if (rt) return { fare: rt, returnHalf: true };
    }
    return { fare: null, returnHalf: false };
  };

  const places: Place[] = [];
  const segments: Segment[] = [];
  let flightN = 0;
  let stopN = 0;
  const isChain = opt.structure === "three-city-chain" || (c.stops?.length ?? 0) > 2;
  const stopNumbers = new Map<string, number>();

  const placeFor = (city: string): Place => {
    if (city === "WAS") return { city: "WAS", cityName: "Washington", home: true };
    if (isChain && !stopNumbers.has(city)) stopNumbers.set(city, ++stopN);
    return { city, cityName: names.get(city) ?? city, stopNumber: isChain ? stopNumbers.get(city) : undefined };
  };

  let current = placeFor(hops[0].from);
  places.push(current);
  for (const h of hops) {
    const next = placeFor(h.to);
    if (h.kind === "flight") {
      const { fare, returnHalf } = fareFor(h);
      if (fare && returnHalf) {
        current.airport ??= fare.destAirport;
        current.date = fare.return ?? undefined;
        next.airport = fare.originAirport;
        next.date = fare.return ?? undefined;
      } else if (fare) {
        current.airport ??= fare.originAirport;
        current.date ??= fare.depart;
        next.airport = fare.destAirport;
        next.date = fare.depart;
      }
      segments.push({ kind: "flight", n: ++flightN, from: current, to: next, fare, returnHalf });
    } else {
      const g = groundBetween(c, h.from, h.to);
      segments.push({ kind: "ground", from: current, to: next, km: g.km, hint: g.hint, mode: g.mode });
    }
    places.push(next);
    current = next;
  }
  // Ground legs that return to an earlier stop reuse that stop's airport code.
  for (const p of places) {
    if (!p.airport) p.airport = places.find((q) => q.city === p.city && q.airport)?.airport;
  }
  return { places, segments, flights: flightN };
}

/** Options sorted for the comparison list: priced first by total, unpriced (partial) last. */
export function sortOptions(options: Option[]): Option[] {
  return [...options].sort((a, b) => {
    if (a.total == null && b.total == null) return 0;
    if (a.total == null) return 1;
    if (b.total == null) return -1;
    return a.total - b.total;
  });
}

/** Headline per contract: backend's headline, else the cheapest option with a total. */
export function headlineOf(c: Combo): Option | null {
  if (c.headline) return c.headline;
  return sortOptions(c.options).find((o) => o.total != null) ?? null;
}

/**
 * Ground-leg rule (src/config.ts GROUND, shared with the backend): every combo has a ground leg, so an
 * option is shown only when it saves at least GROUND.minSavingsUsd against flying; anything without a
 * `savings` figure (an older snapshot) is not shown. Combos left with no option are dropped.
 */
export function groundCombos(list: Combo[], minSavings: number = GROUND.minSavingsUsd): Combo[] {
  const out: Combo[] = [];
  for (const c of list) {
    const options = sortOptions(c.options.filter((o) => o.total != null && o.savings != null && o.savings >= minSavings));
    if (!options.length) continue;
    const headline = c.headline && options.includes(c.headline) ? c.headline : options[0];
    out.push({ ...c, options, headline });
  }
  return out;
}

/** "saves $1,111 vs flying" for a ground option with a savings figure. */
export function savingsText(o: Option | null | undefined): string | null {
  return o?.savings != null && o.savings > 0 ? `saves $${Math.round(o.savings).toLocaleString("en-US")} vs flying` : null;
}

/** Title for a combo card: "Argentina + Chile", "São Paulo + Rio" (domestic), "Lisbon · Rome · Athens" (chain). */
export function comboTitle(c: Combo, countryName: (cc: string) => string): string {
  if (c.stops && c.stops.length > 2) return c.stops.map((s) => s.cityName).join(" · ");
  if (c.countryA === c.countryB) return `${c.cityAName} + ${c.cityBName}`;
  return `${countryName(c.countryA)} + ${countryName(c.countryB)}`;
}

/** Ticket count for an option's sub-line: one per priced fare (an open-jaw estimate is one ticket). */
export function ticketCount(o: Option): number {
  if (o.structure === "open-jaw-estimate") return 1;
  return Math.max(1, o.legs.length);
}
