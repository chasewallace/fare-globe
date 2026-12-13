// Nightly join: legs -> open-jaw combos (fly WAS->A, ground travel, fly B->WAS), per pair and outbound month.
//
// 1. Real: cheapest outbound one-way into A departing in the month + cheapest inbound one-way from B whose
//    departure date is after the outbound arrival date. When both legs have per-day data (route calendars),
//    the stay must be 3-21 days; otherwise (monthly-cheapest data only, or nothing fits the window) the combo
//    is labelled "flexible dates" and only date order (plus a 45-day sanity bound) is enforced.
// 2. Estimate: 0.5 x RT(WAS-A) + 0.5 x RT(WAS-B) for the month, flagged estimate=true.
// 3. Otherwise "no recent fare for this leg".
// Real one-ways always win over an estimate, even a cheaper one. Ages come from found_at/search_date;
// combos older than STALE_DAYS are marked stale.
import { FLEX_MAX_STAY_DAYS, HOME_CITIES, STALE_DAYS, STAY_DAYS } from "./config";
import type { CityPair, Combo, Fare } from "./types";

const DAY_MS = 86_400_000;
export const NO_FARE_LABEL = "no recent fare for this leg";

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

function ageLabel(age: number, stale: boolean) {
  return `seen ${age} day${age === 1 ? "" : "s"} ago${stale ? " (stale)" : ""}`;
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

export function joinPair(p: CityPair, month: string, idx: LegIndex, now: number): Combo {
  const base = { a: p.a, b: p.b, month, km: p.km };
  const outs = (idx.outOW.get(p.a) ?? []).filter((f) => f.departDate.startsWith(month));
  const ins = idx.inOW.get(p.b) ?? [];
  if (outs.length && ins.length) {
    const daily = idx.dailyOut.has(p.a) && idx.dailyIn.has(p.b);
    let pick = daily ? bestPair(outs, ins, STAY_DAYS.min, STAY_DAYS.max) : null;
    const flexible = !pick;
    if (!pick) pick = bestPair(outs, ins, 1, FLEX_MAX_STAY_DAYS);
    if (pick) {
      const [o, i] = pick;
      const age = Math.max(ageDays(o.foundAt, now), ageDays(i.foundAt, now));
      const stale = age > STALE_DAYS;
      return {
        ...base, kind: "real", out: o, inb: i, outPriceUsd: o.priceUsd, inPriceUsd: i.priceUsd, totalUsd: o.priceUsd + i.priceUsd,
        flexibleDates: flexible, estimate: false, ageDays: age, stale, label: ageLabel(age, stale) + (flexible ? " · flexible dates" : ""),
      };
    }
  }
  const rtA = idx.rt.get(`${p.a}|${month}`);
  const rtB = idx.rt.get(`${p.b}|${month}`);
  if (rtA && rtB) {
    const age = Math.max(ageDays(rtA.foundAt, now), ageDays(rtB.foundAt, now));
    const stale = age > STALE_DAYS;
    return {
      ...base, kind: "estimate", outPriceUsd: rtA.priceUsd / 2, inPriceUsd: rtB.priceUsd / 2, totalUsd: 0.5 * rtA.priceUsd + 0.5 * rtB.priceUsd,
      flexibleDates: true, estimate: true, ageDays: age, stale, label: `estimate from round trips, ${ageLabel(age, stale)}`,
    };
  }
  const missing: ("out" | "in")[] = [];
  if (!outs.length) missing.push("out");
  if (!ins.length) missing.push("in");
  return {
    ...base, kind: "none", outPriceUsd: outs[0]?.priceUsd ?? null, inPriceUsd: ins[0]?.priceUsd ?? null, totalUsd: null,
    flexibleDates: false, estimate: false, ageDays: null, stale: false, missing,
    label: missing.length ? NO_FARE_LABEL : "no date-compatible one-ways (inbound leaves before outbound arrives)",
  };
}

export function joinAll(pairs: CityPair[], fares: Fare[], months: string[], now: number): Combo[] {
  const idx = indexLegs(fares, now);
  const out: Combo[] = [];
  for (const p of pairs) for (const m of months) out.push(joinPair(p, m, idx, now));
  return out;
}
