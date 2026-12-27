// Live answers become fares in the next build (Audit 2, 4.9; Audit 4 C36): every flight of a `list` answer, and
// `sweep` rows that have both dates, an airport and a price. Never `calendar` (Google's lowest per day, planner
// only) and never `rail` (decision 6). The price is the whole trip Google showed for that flight out, seen when
// SerpApi checked it. Only answers for one adult: a fare is per person, and a price for two is not divided.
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
/** The SQL the build sends to D1 itself (C56: the live tables are never copied). ?1 = the oldest checked_at kept. */
export const LIVE_ANSWERS_SQL = "SELECT op, checked_at, body FROM live_answers WHERE op IN ('list', 'sweep') AND checked_at > ?1";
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
