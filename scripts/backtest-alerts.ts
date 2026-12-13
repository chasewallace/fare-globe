// Backtest the rare-find gates (src/alerts.ts ALERT_CONFIG) against the cache history in the SQLite snapshot.
//
//   npx tsx scripts/backtest-alerts.ts [--db data/antipode.sqlite] [--json]
//
// Replays history day by day: on each day D, each route's price that day is a candidate, judged against
// that route's days before D only (as the nightly step would have seen it). Two sources:
//   price_history  the real per-route daily minimum the nightly records (the alert step's own input)
//   fares          a reconstruction from fares.found_at: each cached fare counts on the day it was found.
//                  Lossy (a fare row keeps only its latest observation), so it undercounts history; it is
//                  only here because price_history starts late.
// Freshness and "not an estimate" hold by construction for a historical daily minimum, so the counts show
// the four gates that depend on history: history, belowMedian, belowAllTimeMin, robustZ.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ALERT_CONFIG, evaluateGates, GATE_NAMES, type AlertConfig, type GateName, type Observation } from "../src/alerts";
import { historyKey } from "../src/history";
import { sqliteD1 } from "./lib/sqlite-d1";

export interface BacktestCounts {
  source: string;
  firstDay: string | null;
  lastDay: string | null;
  days: number;
  routes: number;
  /** route-days with at least one earlier day to compare against */
  evaluated: number;
  /** route-days where each gate held on its own */
  pass: Record<GateName, number>;
  /** route-days where all four history gates held (would have alerted) */
  wouldFire: number;
  /** price gates only (belowMedian, belowAllTimeMin, robustZ), with the history gate waived */
  priceGatesOnly: number;
  /** most observations / longest span any route reached before its last day */
  maxObservations: number;
  maxSpanDays: number;
}

export function backtest(history: Map<string, Observation[]>, source: string, cfg: AlertConfig = ALERT_CONFIG): BacktestCounts {
  const pass = Object.fromEntries(GATE_NAMES.map((g) => [g, 0])) as Record<GateName, number>;
  const allDays = new Set<string>();
  let evaluated = 0, wouldFire = 0, priceGatesOnly = 0, maxObservations = 0, maxSpanDays = 0;
  for (const obs of history.values()) {
    const byDay = [...obs].sort((a, b) => a.day.localeCompare(b.day));
    for (const o of byDay) allDays.add(o.day);
    for (let i = 1; i < byDay.length; i++) {
      const o = byDay[i];
      // Judge day D's price as the nightly would at 09:00 UTC on day D, seen that day.
      const now = Date.parse(`${o.day}T09:00:00Z`);
      const g = evaluateGates(byDay.slice(0, i), { price: o.price, seenAt: `${o.day}T00:00:00Z`, estimate: false }, now, cfg);
      evaluated++;
      for (const n of GATE_NAMES) if (g.pass[n]) pass[n]++;
      if (g.pass.history && g.pass.belowMedian && g.pass.belowAllTimeMin && g.pass.robustZ) wouldFire++;
      if (g.pass.belowMedian && g.pass.belowAllTimeMin && g.pass.robustZ) priceGatesOnly++;
      maxObservations = Math.max(maxObservations, g.observations);
      maxSpanDays = Math.max(maxSpanDays, g.spanDays);
    }
  }
  const days = [...allDays].sort();
  return { source, firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null, days: days.length, routes: history.size, evaluated, pass, wouldFire, priceGatesOnly, maxObservations, maxSpanDays };
}

/** Daily minimum per route from fares.found_at (see the header for why this is lossy). */
export function historyFromFares(rows: { origin_city: string; dest_city: string; return_date: string; price_usd: number; found_at: string }[]): Map<string, Observation[]> {
  const mins = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const k = historyKey({ originCity: r.origin_city, destCity: r.dest_city, returnDate: r.return_date || null });
    const day = r.found_at.slice(0, 10);
    const m = mins.get(k) ?? mins.set(k, new Map()).get(k)!;
    if (!(m.get(day)! <= r.price_usd)) m.set(day, r.price_usd);
  }
  return new Map([...mins].map(([k, m]) => [k, [...m].map(([day, price]) => ({ day, price }))]));
}

export function runBacktest(dbPath: string, cfg: AlertConfig = ALERT_CONFIG): BacktestCounts[] {
  const d = sqliteD1(dbPath);
  try {
    const ph = new Map<string, Observation[]>();
    for (const r of d.raw.prepare("SELECT route_key, day, min_price FROM price_history ORDER BY day").all() as any[]) {
      (ph.get(r.route_key) ?? ph.set(r.route_key, []).get(r.route_key)!).push({ day: r.day, price: r.min_price });
    }
    const fares = d.raw.prepare("SELECT origin_city, dest_city, return_date, price_usd, found_at FROM fares").all() as any[];
    return [backtest(ph, "price_history", cfg), backtest(historyFromFares(fares), "fares.found_at (reconstructed)", cfg)];
  } finally {
    d.raw.close();
  }
}

export function formatBacktest(rows: BacktestCounts[], cfg: AlertConfig = ALERT_CONFIG): string {
  const out: string[] = [];
  for (const r of rows) {
    out.push(`${r.source}: ${r.days} days (${r.firstDay ?? "-"} to ${r.lastDay ?? "-"}), ${r.routes} routes, ${r.evaluated} route-days with an earlier day to compare`);
    out.push(`  longest history any route reached: ${r.maxObservations} earlier days over ${r.maxSpanDays.toFixed(0)} days (gate needs ${cfg.minObservations} over ${cfg.minSpanDays}+)`);
    out.push(`  history (${cfg.minObservations} obs, ${cfg.minSpanDays}+ days):     ${r.pass.history}`);
    out.push(`  <= ${Math.round(cfg.maxFractionOfMedian * 100)}% of ${cfg.medianWindowDays}-day median:         ${r.pass.belowMedian}`);
    out.push(`  ${Math.round(cfg.minBelowAllTimeMin * 100)}%+ below lowest ever:            ${r.pass.belowAllTimeMin}`);
    out.push(`  robust z of log price <= ${cfg.maxRobustZ}:      ${r.pass.robustZ}`);
    out.push(`  all four (would have fired):          ${r.wouldFire}`);
    out.push(`  price gates only, history waived:     ${r.priceGatesOnly}`);
  }
  return out.join("\n");
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--db");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const rows = runBacktest(resolve(root, i >= 0 ? argv[i + 1] : "data/antipode.sqlite"));
  console.log(argv.includes("--json") ? JSON.stringify(rows, null, 2) : formatBacktest(rows));
}
