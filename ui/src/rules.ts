// Product rules for the v1 additions (Dec 13). Pure, unit-tested in rules.test.ts.
import type { Fare, Layover, Option, Positioning } from "./types";

/** Layover worth exploring: in a third country, 8–23h = "day stop", 24h+ = "stopover". */
export interface LayoverStop {
  kind: "day stop" | "stopover";
  layover: Layover;
  text: string;
}

export function layoverStop(
  l: Layover,
  destCountry: string,
  airportCountry: string | undefined,
): LayoverStop | null {
  if (!Number.isFinite(l.hours) || l.hours < 8) return null;
  // Third country only: unknown airport country, the US or the destination country don't qualify.
  if (!airportCountry || airportCountry === "US" || airportCountry === destCountry) return null;
  if (l.hours < 24) {
    return { kind: "day stop", layover: l, text: `Explore ${l.city} on the way · ${Math.round(l.hours)}h day stop` };
  }
  const days = Math.floor(l.hours / 24);
  return { kind: "stopover", layover: l, text: `Explore ${l.city} on the way · ${days}-day stopover` };
}

export function bestLayoverStop(
  f: Fare,
  countryOfAirport: (code: string) => string | undefined,
): LayoverStop | null {
  let best: LayoverStop | null = null;
  for (const l of f.layovers ?? []) {
    const s = layoverStop(l, f.countryCode, countryOfAirport(l.airport));
    if (s && (!best || s.layover.hours > best.layover.hours)) best = s;
  }
  return best;
}

/** Positioning hint: savings >= $100 AND >= 20% of the trip's price, net of the ground cost. */
export const POSITIONING_MIN_SAVINGS = 100;
export const POSITIONING_MIN_PCT = 0.2;

export function showPositioning(p: Positioning | undefined, total: number | null): boolean {
  if (!p || !Number.isFinite(p.savings) || total == null || total <= 0) return false;
  return p.savings >= POSITIONING_MIN_SAVINGS && p.savings / total >= POSITIONING_MIN_PCT;
}

export function positioningText(p: Positioning): { lead: string; savings: string } {
  const ground = p.groundHint ? ` + ${p.groundHint}` : "";
  return { lead: `From ${p.origin}${ground}, save `, savings: "$" + Math.round(p.savings).toLocaleString("en-US") };
}

export interface StopoverProgram {
  airline: string; // IATA airline code
  airlineName: string;
  hubs: string[]; // IATA airports
  program: string;
  maxStay: string;
  source: string;
}

/** "free stopover possible": the fare is on a program airline and connects (does not end) at its hub. */
export function stopoverProgramFor(f: Fare, programs: StopoverProgram[]): StopoverProgram | null {
  if (!f.airline || f.stops < 1) return null;
  const p = programs.find((x) => x.airline === f.airline);
  if (!p || p.hubs.includes(f.destAirport)) return null;
  return p;
}

/** The four comparable structures for a two-city combo, in display order. */
export const FOUR_STRUCTURES = ["open-jaw-estimate", "two-one-ways", "rt-a-ground-back", "rt-b-ground-start"] as const;

/** Rare finds may top the Anywhere list; the rest stay in price order. Stable for equal prices. */
export function sortAnywhere(fares: Fare[]): Fare[] {
  return fares
    .map((f, i) => ({ f, i }))
    .sort((a, b) => {
      const ra = a.f.rareFind ? 0 : 1;
      const rb = b.f.rareFind ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return a.f.price - b.f.price || a.i - b.i;
    })
    .map((x) => x.f);
}

/** One row per country (the cheapest fare, or the rare find when there is one). */
export function dedupeByCountry(fares: Fare[]): Fare[] {
  const seen = new Set<string>();
  const out: Fare[] = [];
  for (const f of sortAnywhere(fares)) {
    if (seen.has(f.countryCode)) continue;
    seen.add(f.countryCode);
    out.push(f);
  }
  return out;
}

export function optionDelta(o: Option, headline: Option | null): number | null {
  if (!headline || o === headline || o.total == null || headline.total == null) return null;
  return o.total - headline.total;
}
