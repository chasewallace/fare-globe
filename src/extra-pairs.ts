// Wishlist hop fares (data/extra-pairs.json): the legs a multi-stop wishlist trip needs between places outside
// DC, like Madrid -> Marrakech -> Windhoek. The cache rarely holds such hops, because every other pull starts
// in DC, so a trip like "Madrid, Morocco and Namibia in one spring" almost never prices.
//
// Each group lists cities; every city is pulled to every other city in its group, both ways, as one-way
// "route" cells of the non-DC pull (src/nondc.ts). Nothing new calls the API: the pairs join the saved-trip
// needs, so they share that pull's nightly cap, call ledger and recheck rotation (3 days for a route with fares,
// 10 without). Every stored row is still a fare Travelpayouts returned; nothing here makes a price.
//
// Off unless the file says "enabled": true. The pull pipeline is being redesigned (docs on live prices); this
// is deliberately just a list plus the reader, so the new design can take the list as it is.
import { existsSync, readFileSync } from "node:fs";
import type { NonDcNeed } from "./nondc";

/** Hard cap on pairs, so a long list can't crowd out the saved trips that share the pull's cap. */
export const MAX_EXTRA_PAIRS = 40;

export interface ExtraPairsFile {
  enabled: boolean;
  note?: string;
  groups: { label: string; cities: string[] }[];
}

const CODE = /^[A-Z]{3}$/;

/** Every ordered pair between different cities of each group, deduplicated, at most MAX_EXTRA_PAIRS. */
export function expandGroups(groups: ExtraPairsFile["groups"]): NonDcNeed[] {
  const seen = new Set<string>();
  const out: NonDcNeed[] = [];
  for (const g of groups) {
    const cities = [...new Set(g.cities.filter((c) => CODE.test(c)))];
    for (const from of cities)
      for (const to of cities) {
        if (from === to || seen.has(`${from}-${to}`)) continue;
        seen.add(`${from}-${to}`);
        if (out.length < MAX_EXTRA_PAIRS) out.push({ from, to });
      }
  }
  return out;
}

/** Problems with the file, in words; [] when it is fine. */
export function checkExtraPairs(f: unknown): string[] {
  const errs: string[] = [];
  const x = f as Partial<ExtraPairsFile> | null;
  if (!x || typeof x !== "object") return ["not an object"];
  if (typeof x.enabled !== "boolean") errs.push("enabled must be true or false");
  if (!Array.isArray(x.groups)) return [...errs, "groups must be a list"];
  x.groups.forEach((g, i) => {
    if (!g || !Array.isArray(g.cities)) return void errs.push(`group ${i + 1} has no cities list`);
    for (const c of g.cities) if (typeof c !== "string" || !CODE.test(c)) errs.push(`group ${i + 1}: "${String(c)}" is not a 3-letter code`);
  });
  return errs;
}

/** Tonight's extra pairs: [] when the file is missing, off or broken (a broken file is logged, never fatal). */
export function loadExtraPairs(path: string, log: (l: string) => void = () => {}): NonDcNeed[] {
  if (!existsSync(path)) return [];
  let f: unknown;
  try {
    f = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    log(`extra pairs: ${path} is not valid JSON, skipped`);
    return [];
  }
  const errs = checkExtraPairs(f);
  if (errs.length) {
    log(`extra pairs skipped: ${errs.slice(0, 3).join("; ")}`);
    return [];
  }
  const file = f as ExtraPairsFile;
  return file.enabled ? expandGroups(file.groups) : [];
}
