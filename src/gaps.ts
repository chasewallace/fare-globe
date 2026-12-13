// Coverage gaps: why a country with a commercial airport has no fare from DC, and whether a country with an
// outbound fare has a fare home. Pure functions over what the pull has already stored (fares, search_cells,
// route_state), so the gap report (scripts/coverage-report.ts, docs/coverage.md) costs no API calls.
//
// Outbound causes, for a country with no outbound fare (either trip type):
//   inbound-only   the cache has fares from the country into WAS/BWI but none out: the sweep, catch-alls and
//                  per-destination calls from DC come back empty. A source gap (the cache is filled by what
//                  travellers searched, and nobody searched this direction recently).
//   source-empty   every city the fill searches for the country was asked from WAS, round trip and one-way,
//                  and every call came back empty. A source gap, shown from the cache.
//   source-likely  the country's first city (its hub) was asked from WAS both ways and came back empty;
//                  smaller cities are still queued. Probably a source gap; the rest of the cities test it.
//   pending        the fill has not asked the country's first city both ways yet.
//   dropped        a call returned rows but no valid outbound fare survives (rejected, departed or too old).
// Return causes, for a country with an outbound fare:
//   has-return     at least one fare city -> WAS/BWI departing today or later.
//   return-empty   a per-route call city -> WAS (combo leg or return fill) was made and came back empty, and no
//                  fare home exists. A source gap for the cities asked.
//   return-pending no per-route call home has been made yet. Fixable: the return fill asks these first.
import { DOMESTIC_COUNTRIES, HOME_CITIES } from "./config";
import { countryOf, type CountryStatus, type Trip } from "./coverage";
import type { Geo } from "./geo";
import type { Cell } from "./search";
import type { Fare, RouteState } from "./types";

/** International fares into home (WAS/BWI/IAD/DCA) departing today or later, by origin country. */
export function inboundByCountry(fares: Fare[], geo: Geo, today: string): Map<string, Fare[]> {
  const out = new Map<string, Fare[]>();
  for (const f of fares) {
    if (!HOME_CITIES.has(f.destCity) || f.departDate < today) continue;
    const cc = countryOf(geo, { destAirport: f.originAirport, destCity: f.originCity });
    if (!cc || DOMESTIC_COUNTRIES.has(cc)) continue;
    (out.get(cc) ?? out.set(cc, []).get(cc)!).push(f);
  }
  return out;
}

export type OutboundGap = "covered" | "inbound-only" | "source-empty" | "source-likely" | "pending" | "dropped";
export type ReturnGap = "has-return" | "return-empty" | "return-pending";

export const OUTBOUND_GAPS: OutboundGap[] = ["covered", "inbound-only", "source-empty", "source-likely", "pending", "dropped"];
export const RETURN_GAPS: ReturnGap[] = ["has-return", "return-empty", "return-pending"];

export interface CountryGap {
  cc: string;
  outbound: OutboundGap;
  /** only for countries with an outbound fare */
  ret?: ReturnGap;
  /** covered countries missing one trip type */
  missingTrip?: Trip;
  /** cities the fill searches for this country, and how many were asked from WAS both ways */
  cities: number;
  citiesAskedBothWays: number;
}

export interface GapInput {
  countries: Iterable<string>;
  status: Map<string, CountryStatus>;
  /** countries with a fare home */
  inbound: Set<string>;
  /** fill and return cells (search_cells) */
  cells: Iterable<Cell>;
  /** route_state rows; in_route rows count as a per-route call home */
  routes: RouteState[];
  /** the fill's ranked city list for a country (search.ts rankCities) */
  citiesFor: (cc: string) => string[];
  geo: Geo;
}

const asked = (c: Cell | undefined) => !!c && c.lastChecked !== null;

export function classifyGaps(input: GapInput): CountryGap[] {
  const fill = new Map<string, Cell>();
  const homeCalls = new Map<string, { asked: number; withRows: number }>();
  const bump = (cc: string | undefined, rows: boolean) => {
    if (!cc) return;
    const h = homeCalls.get(cc) ?? { asked: 0, withRows: 0 };
    h.asked++;
    if (rows) h.withRows++;
    homeCalls.set(cc, h);
  };
  const fillRows = new Set<string>();
  for (const c of input.cells) {
    if (c.kind === "fill") {
      fill.set(c.key, c);
      if (c.rows > 0) fillRows.add(c.country);
    } else if (c.kind === "return" && asked(c)) bump(c.country, c.rows > 0);
  }
  for (const r of input.routes) {
    if (r.kind !== "in_route" || r.pulls === 0 || !r.origin) continue;
    bump(input.geo.city(r.origin)?.country, r.lastMinPrice !== null);
  }

  const out: CountryGap[] = [];
  for (const cc of input.countries) {
    const s = input.status.get(cc);
    const cities = input.citiesFor(cc);
    const both = (city: string) => (["rt", "ow"] as Trip[]).every((t) => asked(fill.get(`fill:WAS:${city}:-:${t}`)));
    const emptyBoth = (city: string) => (["rt", "ow"] as Trip[]).every((t) => fill.get(`fill:WAS:${city}:-:${t}`)?.rows === 0);
    const askedCities = cities.filter(both);
    const g: CountryGap = { cc, outbound: "pending", cities: cities.length, citiesAskedBothWays: askedCities.length };
    if (s && (s.rt || s.ow)) {
      g.outbound = "covered";
      if (!s.rt) g.missingTrip = "rt";
      else if (!s.ow) g.missingTrip = "ow";
      const h = homeCalls.get(cc);
      g.ret = input.inbound.has(cc) ? "has-return" : h && h.asked > 0 && h.withRows === 0 ? "return-empty" : "return-pending";
    } else if (input.inbound.has(cc)) g.outbound = "inbound-only";
    else if (fillRows.has(cc)) g.outbound = "dropped";
    else if (cities.length > 0 && askedCities.length === cities.length && cities.every(emptyBoth)) g.outbound = "source-empty";
    else if (cities.length > 0 && both(cities[0]) && emptyBoth(cities[0])) g.outbound = "source-likely";
    out.push(g);
  }
  return out.sort((a, b) => a.cc.localeCompare(b.cc));
}

export interface GapSummary {
  countries: number;
  outbound: Record<OutboundGap, string[]>;
  ret: Record<ReturnGap, string[]>;
  missingRt: string[];
  missingOw: string[];
}

export function summarizeGaps(gaps: CountryGap[]): GapSummary {
  const outbound = Object.fromEntries(OUTBOUND_GAPS.map((k) => [k, [] as string[]])) as Record<OutboundGap, string[]>;
  const ret = Object.fromEntries(RETURN_GAPS.map((k) => [k, [] as string[]])) as Record<ReturnGap, string[]>;
  const sum: GapSummary = { countries: gaps.length, outbound, ret, missingRt: [], missingOw: [] };
  for (const g of gaps) {
    outbound[g.outbound].push(g.cc);
    if (g.ret) ret[g.ret].push(g.cc);
    if (g.missingTrip === "rt") sum.missingRt.push(g.cc);
    if (g.missingTrip === "ow") sum.missingOw.push(g.cc);
  }
  return sum;
}

const LABEL: Record<OutboundGap | ReturnGap, string> = {
  covered: "Has an outbound fare",
  "inbound-only": "No fare out, but fares into DC exist (source)",
  "source-empty": "Every searched city empty from WAS both ways (source)",
  "source-likely": "Hub empty from WAS both ways, smaller cities queued (probably source)",
  pending: "Not asked per destination yet (fixable by the fill)",
  dropped: "Rows came back but no valid fare survived",
  "has-return": "Has a fare home",
  "return-empty": "Asked per route home, empty (source, for the cities asked)",
  "return-pending": "Never asked per route home (fixable: return fill)",
};

/** Markdown tables of the summary, with the country codes in each bucket. */
export function gapMarkdown(sum: GapSummary, names: Record<string, string> = {}): string {
  const list = (ccs: string[]) => (ccs.length ? ccs.map((cc) => (names[cc] ? `${cc} ${names[cc]}` : cc)).join(", ") : "none");
  const lines: string[] = [];
  lines.push(`Countries with a commercial airport: **${sum.countries}**`, "");
  lines.push("| Outbound (DC to the country) | Countries |", "|---|---|");
  for (const k of OUTBOUND_GAPS) lines.push(`| ${LABEL[k]} | ${sum.outbound[k].length} |`);
  lines.push("", "| Return (the country to DC), of the countries with an outbound fare | Countries |", "|---|---|");
  for (const k of RETURN_GAPS) lines.push(`| ${LABEL[k]} | ${sum.ret[k].length} |`);
  lines.push("", `Outbound fare but no round trip: ${sum.missingRt.length}. No one-way: ${sum.missingOw.length}.`, "");
  for (const k of OUTBOUND_GAPS.filter((k) => k !== "covered")) lines.push(`- **${LABEL[k]}** (${sum.outbound[k].length}): ${list(sum.outbound[k])}`);
  for (const k of RETURN_GAPS.filter((k) => k !== "has-return")) lines.push(`- **${LABEL[k]}** (${sum.ret[k].length}): ${list(sum.ret[k])}`);
  return lines.join("\n") + "\n";
}
