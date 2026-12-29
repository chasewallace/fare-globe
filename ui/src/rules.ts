// Product rules for the v1 additions (Dec 13). Pure, unit-tested in rules.test.ts.
import { byFitThenFresh } from "../../src/freshness";
import type { Fare, Layover, Option } from "./types";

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

/** A rare find counts as one only once verified; until then it is labeled "Unverified" (product, Dec 13). */
export const isRareFind = (f: Pick<Fare, "rareFind" | "verified">) => f.rareFind === true && f.verified === true;
export const isUnverified = (f: Pick<Fare, "rareFind" | "verified">) => f.rareFind === true && f.verified !== true;

export type TagKind = "deal" | "rare" | "stop" | "unverified" | "stopover-program";
export interface Tag {
  kind: TagKind;
  text: string;
  /** country to open when tapped (layover badges) */
  country?: string;
}

/**
 * Tag family in priority order (spec §16.10): Deal > Rare find > Day stop/Stopover > Unverified.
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
  if (opts.countryOfAirport) {
    const s = bestLayoverStop(f, opts.countryOfAirport);
    if (s) tags.push({ kind: "stop", text: s.text, country: s.country });
  }
  if (isUnverified(f)) tags.push({ kind: "unverified", text: "Rare find · check live" }); // C32: never "unverified" on screen
  if (opts.programs) {
    const p = stopoverProgramFor(f, opts.programs);
    if (p) tags.push({ kind: "stopover-program", text: p.tag });
  }
  return tags;
}

/** Anywhere order: by price only. Rare finds keep their tag but are not pinned to the top (Pushback). */
export function sortAnywhere(fares: Fare[], now: number = Date.now()): Fare[] {
  // C22: trips you'd take first, then fresh first (A1's freshFirst), then cheapest; ties keep their order.
  return fares
    .map((f, i) => ({ f, i }))
    .sort((a, b) => byFitThenFresh(a.f, b.f, now) || a.i - b.i)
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
  if (!headline || o === headline) return null;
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

/** C32: `Rare find · check live`, never "unverified". It loses `· check live` only once a live check confirms it (the fare sheet). */
export const rareFindLabel = (_f?: Pick<Fare, "verified">) => "Rare find · check live";
