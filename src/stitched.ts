// Stitched two-ticket rungs (docs/antipode-v1.md, Antipode feature 2): a DC round trip to a hub plus a
// hub round trip to the destination whose dates sit inside the first ticket's dates:
//   hub departure >= arrival at the hub (DC outbound arrival date), and hub return <= DC return date.
// total = sum of both tickets. One rung per (hub, destination): the cheapest valid combination.
// Hub round trips come from "hub_rt" routes (STITCH_ROUTES in config.ts).
import { HOME_CITIES } from "./config";
import { arrivalDate } from "./join";
import type { TripCtx } from "./trips";
import type { Fare } from "./types";
import type { Stitched as ApiStitched } from "../ui/src/types";

export type { ApiStitched };

export interface Rung {
  dc: Fare;
  hub: Fare;
  total: number;
  via: string;
}

/** True when the hub ticket sits inside the DC ticket's dates. */
export function nests(dc: Fare, hub: Fare): boolean {
  if (!dc.returnDate || !hub.returnDate) return false;
  return hub.departDate >= arrivalDate(dc) && hub.returnDate <= dc.returnDate;
}

/** Cheapest nested rung per (hub, destination city). */
export function findRungs(fares: Fare[], today: string): Rung[] {
  const dcToHub = new Map<string, Fare[]>(); // hub city -> DC round trips
  const hubRt: Fare[] = [];
  for (const f of fares) {
    if (!f.returnDate || f.departDate < today) continue;
    if (HOME_CITIES.has(f.originCity) && !HOME_CITIES.has(f.destCity)) {
      (dcToHub.get(f.destCity) ?? dcToHub.set(f.destCity, []).get(f.destCity)!).push(f);
    } else if (!HOME_CITIES.has(f.originCity) && !HOME_CITIES.has(f.destCity)) {
      hubRt.push(f);
    }
  }
  for (const list of dcToHub.values()) list.sort((a, b) => a.priceUsd - b.priceUsd);
  const best = new Map<string, Rung>();
  for (const h of hubRt) {
    const dcs = dcToHub.get(h.originCity);
    if (!dcs) continue;
    const dc = dcs.find((d) => nests(d, h)); // price-sorted: first nesting DC ticket is the cheapest
    if (!dc) continue;
    const k = `${h.originCity}|${h.destCity}`;
    const total = dc.priceUsd + h.priceUsd;
    const cur = best.get(k);
    if (!cur || total < cur.total) best.set(k, { dc, hub: h, total, via: h.originCity });
  }
  return [...best.values()].sort((a, b) => a.total - b.total);
}

/** Rungs grouped by destination country, in contract shape. */
export function buildStitched(ctx: TripCtx): Map<string, ApiStitched[]> {
  const today = new Date(ctx.now).toISOString().slice(0, 10);
  const out = new Map<string, ApiStitched[]>();
  for (const r of findRungs(ctx.fares, today)) {
    const cc = ctx.geo.city(r.hub.destAirport ?? r.hub.destCity)?.country;
    if (!cc) continue;
    const rung: ApiStitched = { legs: [ctx.toApi(r.dc), ctx.toApi(r.hub)], total: Math.round(r.total), via: r.dc.destAirport ?? r.via };
    (out.get(cc) ?? out.set(cc, []).get(cc)!).push(rung);
  }
  return out;
}
