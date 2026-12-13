// Price history per route (cheapest price seen per UTC day), kept between nightly runs in the SQLite
// snapshot, and the deal rule from design/spec.md §16.7: a fare is a deal when it is >= 25% below its
// route's median, with >= 5 observations spanning >= 14 days.
import type { DB } from "./db";
import type { Fare } from "./types";

export const DEAL = { minBelow: 0.25, minObs: 5, minSpanDays: 14 } as const;

export const historyKey = (f: Pick<Fare, "originCity" | "destCity" | "returnDate">) =>
  `${f.originCity}-${f.destCity}-${f.returnDate === null ? "ow" : "rt"}`;

/** Cheapest price per route among fares pulled on `day`. */
export function dailyMins(fares: Fare[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of fares) {
    const k = historyKey(f);
    const cur = m.get(k);
    if (cur === undefined || f.priceUsd < cur) m.set(k, f.priceUsd);
  }
  return m;
}

export async function recordHistory(db: DB, day: string, fares: Fare[]): Promise<number> {
  const mins = dailyMins(fares);
  const sql = `INSERT INTO price_history (route_key, day, min_price) VALUES (?,?,?)
    ON CONFLICT (route_key, day) DO UPDATE SET min_price = MIN(min_price, excluded.min_price)`;
  const stmts = [...mins].map(([k, p]) => db.prepare(sql).bind(k, day, p));
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
  return mins.size;
}

export async function loadHistory(db: DB): Promise<Map<string, { day: string; price: number }[]>> {
  const { results } = await db.prepare("SELECT route_key, day, min_price FROM price_history ORDER BY day").all<any>();
  const m = new Map<string, { day: string; price: number }[]>();
  for (const r of results) (m.get(r.route_key) ?? m.set(r.route_key, []).get(r.route_key)!).push({ day: r.day, price: r.min_price });
  return m;
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Percent below the route median when the deal rule holds, else undefined. */
export function dealPct(price: number, obs: { day: string; price: number }[]): number | undefined {
  if (obs.length < DEAL.minObs) return undefined;
  const days = obs.map((o) => Date.parse(`${o.day}T00:00:00Z`));
  if ((Math.max(...days) - Math.min(...days)) / 86_400_000 < DEAL.minSpanDays) return undefined;
  const med = median(obs.map((o) => o.price));
  const below = 1 - price / med;
  return below >= DEAL.minBelow ? Math.round(below * 100) : undefined;
}
