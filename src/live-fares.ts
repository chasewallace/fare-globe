// Live answers become fares in the next build (Audit 2, 4.9; Audit 4 C36): every flight of a `list` answer, and
// `sweep` rows that have both dates, an airport and a price. Never `calendar` (Google's lowest per day, planner
// only) and never `rail` (decision 6). The price is the whole trip Google showed for that flight out, seen when
// SerpApi checked it. Only answers for one adult: a fare is per person, and a price for two is not divided.
import { metroHasBwi } from "./calendar";
import { HIDE_DAYS, isShowable } from "./freshness";
import type { Geo } from "./geo";
import type { Fare } from "./types";

export interface LiveAnswerRow { op: string; checked_at: string; body: string }
type Leg = { from: string; to: string; departs: string };
type Body = {
  req?: { op?: string; from?: string[]; to?: string[]; out?: string; back?: string; adults?: number };
  flights?: { price?: number; legs?: Leg[] }[];
};

const IATA = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The SQL the build sends to D1 itself (C56: the live tables are never copied). ?1 = the oldest checked_at kept.
 * Calendar answers come too, only for the BWI proof (bwiProof); they never become fares.
 */
export const LIVE_ANSWERS_SQL = "SELECT op, checked_at, body FROM live_answers WHERE op IN ('list', 'sweep', 'calendar') AND checked_at > ?1";
export const liveSince = (now: number) => new Date(now - HIDE_DAYS * 86_400_000).toISOString();

export function liveFares(rows: LiveAnswerRow[], geo: Geo, now: number): Fare[] {
  const out: Fare[] = [];
  for (const r of rows) {
    if ((r.op !== "list" && r.op !== "sweep") || !isShowable(r.checked_at, now)) continue;
    let b: Body;
    try {
      b = JSON.parse(r.body) as Body;
    } catch {
      continue;
    }
    const q = b.req;
    if (!q || q.adults !== 1 || !q.out || !DAY.test(q.out) || (q.back !== undefined && !DAY.test(q.back))) continue;
    if (r.op === "sweep" && !q.back) continue; // a sweep row needs both dates
    for (const f of b.flights ?? []) {
      const legs = f.legs ?? [];
      const first = legs[0], last = legs.at(-1);
      if (!first || !last || typeof f.price !== "number" || !(f.price > 0)) continue;
      if (!IATA.test(first.from) || !IATA.test(last.to) || first.departs?.slice(0, 10) !== q.out) continue;
      if (q.from && !q.from.includes(first.from)) continue;
      if (q.to && !q.to.includes(last.to)) continue;
      out.push({
        originCity: geo.cityCode(first.from), destCity: geo.cityCode(last.to), departDate: q.out, returnDate: q.back ?? null,
        airline: (legs[0] as { airline?: string }).airline ?? "", stops: legs.length - 1, market: "us", priceUsd: f.price,
        foundAt: r.checked_at, pulledAt: r.checked_at, originAirport: first.from, destAirport: last.to, source: "live",
      });
    }
  }
  return out;
}

/** Google's id for Washington: DCA, IAD and BWI (Audit 4, 3.4). */
export const DC_METRO = "/m/0rh6k";
type CalBody = { req?: { from?: string[]; adults?: number; stops?: number }; days?: { out: string; price: number; from: string | null }[] };

/**
 * Whether Google's calendar for all of DC counts BWI (Audit 4, 3.4), learned for free from answers already paid
 * for: a day's `list` from all three airports with a BWI flight cheaper than every DCA and IAD one, compared with
 * that day's metro calendar price for the same adults and stops. The newest day that proves something wins;
 * null = nothing proves anything yet. The build keeps it in edge_state as `metro_has_bwi`.
 */
export function bwiProof(rows: LiveAnswerRow[]): "yes" | "no" | null {
  const parse = <T,>(s: string): T | null => { try { return JSON.parse(s) as T; } catch { return null; } };
  const cal = new Map<string, number>(); // adults|stops|day -> metro calendar price
  for (const r of rows) {
    if (r.op !== "calendar") continue;
    const b = parse<CalBody>(r.body);
    if (!b?.req || b.req.from?.length !== 1 || b.req.from[0] !== DC_METRO) continue;
    for (const d of b.days ?? []) if (typeof d.price === "number") cal.set(`${b.req.adults}|${b.req.stops ?? ""}|${d.out}`, d.price);
  }
  let best: { at: string; v: "yes" | "no" } | null = null;
  for (const r of rows) {
    if (r.op !== "list") continue;
    const b = parse<Body & { req?: { stops?: number } }>(r.body);
    const q = b?.req;
    if (!q?.out || !["BWI", "DCA", "IAD"].every((c) => q.from?.includes(c))) continue;
    const price = cal.get(`${q.adults}|${q.stops ?? ""}|${q.out}`);
    if (price === undefined) continue;
    let bwi = Infinity, other = Infinity;
    for (const f of b!.flights ?? []) {
      const from = f.legs?.[0]?.from;
      if (typeof f.price !== "number" || !from) continue;
      if (from === "BWI") bwi = Math.min(bwi, f.price);
      else if (from === "DCA" || from === "IAD") other = Math.min(other, f.price);
    }
    if (!Number.isFinite(bwi) || !Number.isFinite(other)) continue;
    const v = metroHasBwi(price, bwi, other);
    if (v && (!best || r.checked_at > best.at)) best = { at: r.checked_at, v };
  }
  return best?.v ?? null;
}
