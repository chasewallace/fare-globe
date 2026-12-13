// Open-jaw combos whose ground leg is a real surface route (bus, train or ferry) from the graph
// (src/surface/graph.ts), replacing the old "same landmass + per-km bus guess" pairs.
//
// - A pair (A, B) exists only when the graph has a route between A and B. A ferry leg is valid over water;
//   the route being real replaces the same-landmass check (src/landmass.ts) and the land-path check
//   (src/water.ts). The straight line A-B is still capped at GROUND.maxKm.
// - The ground leg's price is the route's real fare. A route with no real fare (null, or only a published
//   "from" floor while SURFACE_ACCEPTS_FROM_FARES is false) makes no combo: its ground options carry no
//   total, so the trip cannot be fully priced from real fares and is never shown (Chase, Dec 13). The
//   ground-leg rule in src/export.ts checks the same thing again.
import { DOMESTIC_COUNTRIES, GROUND, HOME_CITIES } from "../config";
import { distanceKm } from "../geo";
import { candidateCities } from "../pairs";
import { buildCombo, type ApiCombo, type GroundQuote, type TripCtx } from "../trips";
import { bestRoute, surfaceHint, type SurfaceIndex, type SurfaceRoute } from "./graph";

/**
 * Operator pages publish only "from" fares (e.g. "from $55, subject to availability"). Chase (Dec 13): no
 * estimates anywhere, only real observed fares. A "from" floor is not a fare for the trip's dates, so it does
 * not price a leg unless this is switched on.
 */
export const SURFACE_ACCEPTS_FROM_FARES = false;

/** The route's fare when it counts as real, else null. */
export function realFareUsd(r: SurfaceRoute, acceptFrom = SURFACE_ACCEPTS_FROM_FARES): number | null {
  if (r.priceUsd === null) return null;
  if ((r.priceKind ?? "from") === "from" && !acceptFrom) return null;
  return r.priceUsd;
}

export function quoteFor(r: SurfaceRoute, acceptFrom = SURFACE_ACCEPTS_FROM_FARES): GroundQuote {
  return {
    usd: realFareUsd(r, acceptFrom),
    mode: r.mode,
    hint: surfaceHint(r),
    minutes: r.minutes,
    ...(r.operator ? { operator: r.operator } : {}),
    sourceUrl: r.sourceUrl,
  };
}

/** Combos for every candidate pair joined by a real surface route, grouped by the countries of A and B. */
export function buildSurfaceCombos(ctx: TripCtx, idx: SurfaceIndex, acceptFrom = SURFACE_ACCEPTS_FROM_FARES): Map<string, ApiCombo[]> {
  const { geo } = ctx;
  const cand = new Set(candidateCities(ctx.fares, geo));
  const out = new Map<string, ApiCombo[]>();
  for (const k of [...idx.pairs].sort()) {
    const [x, y] = k.split("|");
    const cx = geo.city(x);
    const cy = geo.city(y);
    if (!cx || !cy || cx.code === cy.code) continue;
    if (!cand.has(cx.code) || !cand.has(cy.code)) continue;
    if ([cx, cy].some((c) => DOMESTIC_COUNTRIES.has(c.country) || HOME_CITIES.has(c.code))) continue;
    const km = distanceKm(cx, cy);
    if (km > GROUND.maxKm) continue;
    for (const [a, b] of [[cx.code, cy.code], [cy.code, cx.code]] as const) {
      const r = bestRoute(idx, a, b, (x) => realFareUsd(x, acceptFrom) !== null);
      if (!r) continue; // a one-way route
      const quote = quoteFor(r, acceptFrom);
      if (quote.usd === null) continue; // no real ground fare: the trip can't be fully priced, never shown
      const c = buildCombo(ctx, { a, b, km }, quote);
      if (!c?.headline) continue; // not fully priced from real fares (flights and ground): never shown
      for (const cc of new Set([c.countryA, c.countryB])) (out.get(cc) ?? out.set(cc, []).get(cc)!).push(c);
    }
  }
  return out;
}
