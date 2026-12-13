// Product rules for the v1 additions (Dec 13). Pure, unit-tested in rules.test.ts.
import type { Fare, Layover, Option, Positioning } from "./types";

/** Layover worth exploring: in a third country, 8–23h = "day stop", 24h+ = "stopover". */
export interface LayoverStop {
  kind: "day stop" | "stopover";
  layover: Layover;
  text: string;
  country: string; // the third country, so the badge can open its card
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
    return { kind: "day stop", layover: l, text: `Day stop in ${l.city} · ${Math.round(l.hours)}h`, country: airportCountry };
  }
  const days = Math.floor(l.hours / 24);
  return { kind: "stopover", layover: l, text: `Stopover in ${l.city} · ${days} ${days === 1 ? "day" : "days"}`, country: airportCountry };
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
  /** Tag text the app shows, e.g. "Free stopover possible" */
  tag: string;
  source: string;
  url: string;
  checkedOn: string; // YYYY-MM-DD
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

/** A rare find counts as one only once verified; until then it is labeled "Unverified" (product, Dec 13). */
export const isRareFind = (f: Pick<Fare, "rareFind" | "verified">) => f.rareFind === true && f.verified === true;
export const isUnverified = (f: Pick<Fare, "rareFind" | "verified">) => f.rareFind === true && f.verified !== true;

export type TagKind = "deal" | "rare" | "estimate" | "stop" | "unverified" | "stopover-program";
export interface Tag {
  kind: TagKind;
  text: string;
  /** country to open when tapped (layover badges) */
  country?: string;
}

/**
 * Tag family in priority order (spec §16.10): Deal > Rare find > Estimate > Day stop/Stopover > Unverified.
 * "Free stopover possible" (stopover programs) comes last. Lists show at most 2, cards up to 3 per line.
 */
export function tagsFor(
  f: Fare,
  opts: { countryOfAirport?: (iata: string) => string | undefined; programs?: StopoverProgram[] } = {},
): Tag[] {
  const tags: Tag[] = [];
  if (typeof f.pctBelowUsual === "number" && f.pctBelowUsual > 0)
    tags.push({ kind: "deal", text: `${Math.round(f.pctBelowUsual)}% below usual` });
  if (isRareFind(f)) tags.push({ kind: "rare", text: "Rare find" });
  if (f.estimate) tags.push({ kind: "estimate", text: "Estimate" });
  if (opts.countryOfAirport) {
    const s = bestLayoverStop(f, opts.countryOfAirport);
    if (s) tags.push({ kind: "stop", text: s.text, country: s.country });
  }
  if (isUnverified(f)) tags.push({ kind: "unverified", text: "Unverified" });
  if (opts.programs) {
    const p = stopoverProgramFor(f, opts.programs);
    if (p) tags.push({ kind: "stopover-program", text: p.tag });
  }
  return tags;
}

/** Anywhere order: by price only. Rare finds keep their tag but are not pinned to the top (Pushback). */
export function sortAnywhere(fares: Fare[]): Fare[] {
  return fares
    .map((f, i) => ({ f, i }))
    .sort((a, b) => a.f.price - b.f.price || a.i - b.i)
    .map((x) => x.f);
}

/** One row per country: its cheapest fare. */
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

/**
 * The one rare-find slot above the Anywhere/Dates list (coordinator, Dec 13): the cheapest fare the
 * backend flagged rareFind, verified or not. It is shown apart from the ranked list and does not take
 * rank #1; the fare also keeps its normal place in the list.
 */
export function pinnedRareFind(fares: Fare[]): Fare | null {
  return sortAnywhere(fares.filter((f) => f.rareFind === true))[0] ?? null;
}

/** "Rare find · unverified" until the backend sets verified, then "Rare find". */
export const rareFindLabel = (f: Pick<Fare, "verified">) => (f.verified === true ? "Rare find" : "Rare find · unverified");
