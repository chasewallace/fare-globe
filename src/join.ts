// One-way legs from and to DC, indexed for pairing into complete trips (src/complete.ts):
// an outbound one-way into a city and an inbound one-way home from the same city 3-21 days later
// (STAY_DAYS; issue #11). The inbound must leave after the outbound arrives. Only real observed fares.
import { HOME_CITIES } from "./config";
import type { Fare } from "./types";

const DAY_MS = 86_400_000;

export const ageDays = (foundAt: string, now: number) => Math.max(0, Math.floor((now - Date.parse(foundAt)) / DAY_MS));

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** Outbound arrival date (UTC). Unknown duration -> assume next day, so date order stays conservative. */
export function arrivalDate(f: Fare): string {
  if (f.departAt && f.durationToMin !== undefined && !isNaN(Date.parse(f.departAt))) {
    return new Date(Date.parse(f.departAt) + f.durationToMin * 60_000).toISOString().slice(0, 10);
  }
  return addDays(f.departDate, 1);
}

export interface LegIndex {
  outOW: Map<string, Fare[]>; // A -> one-ways home->A, price ascending
  inOW: Map<string, Fare[]>; // B -> one-ways B->home, price ascending
  rt: Map<string, Fare>; // `${city}|${month}` -> cheapest home->city round trip departing that month
  dailyOut: Set<string>; // cities with a per-day outbound calendar
  dailyIn: Set<string>;
}

export function indexLegs(fares: Fare[], now: number): LegIndex {
  const today = new Date(now).toISOString().slice(0, 10);
  const idx: LegIndex = { outOW: new Map(), inOW: new Map(), rt: new Map(), dailyOut: new Set(), dailyIn: new Set() };
  const push = (m: Map<string, Fare[]>, k: string, f: Fare) => (m.get(k) ?? m.set(k, []).get(k)!).push(f);
  for (const f of fares) {
    if (f.departDate < today) continue;
    const fromHome = HOME_CITIES.has(f.originCity);
    const toHome = HOME_CITIES.has(f.destCity);
    if (fromHome === toHome) continue; // domestic-to-domestic or unrelated
    if (f.returnDate === null) {
      if (fromHome) {
        push(idx.outOW, f.destCity, f);
        if (f.source === "route") idx.dailyOut.add(f.destCity);
      } else {
        push(idx.inOW, f.originCity, f);
        if (f.source === "route") idx.dailyIn.add(f.originCity);
      }
    } else if (fromHome) {
      const k = `${f.destCity}|${f.departDate.slice(0, 7)}`;
      const cur = idx.rt.get(k);
      if (!cur || f.priceUsd < cur.priceUsd) idx.rt.set(k, f);
    }
  }
  for (const m of [idx.outOW, idx.inOW]) for (const list of m.values()) list.sort((a, b) => a.priceUsd - b.priceUsd || a.departDate.localeCompare(b.departDate));
  return idx;
}

/** Cheapest (out, in) with in.departDate after out arrival and stay within [minStay, maxStay]. */
export function bestPair(outs: Fare[], ins: Fare[], minStay: number, maxStay: number): [Fare, Fare] | null {
  let best: [Fare, Fare] | null = null;
  for (const o of outs) {
    if (best && o.priceUsd + ins[0].priceUsd >= best[0].priceUsd + best[1].priceUsd) break; // both lists are price-sorted
    const arr = arrivalDate(o);
    for (const i of ins) {
      if (best && o.priceUsd + i.priceUsd >= best[0].priceUsd + best[1].priceUsd) break;
      const stay = daysBetween(arr, i.departDate);
      if (stay >= Math.max(1, minStay) && stay <= maxStay) {
        best = [o, i];
        break; // ins are price-sorted: first valid is cheapest for this o
      }
    }
  }
  return best;
}
