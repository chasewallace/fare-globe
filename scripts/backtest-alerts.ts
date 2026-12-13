// Backtest the rare-find gates (src/alerts.ts ALERT_CONFIG) against the cache history in the SQLite snapshot.
//
//   npx tsx scripts/backtest-alerts.ts [--db data/antipode.sqlite] [--json]
//
// Uses the same rules as the nightly step: only DC round trips to international destinations, grouped by
// route and departure month, each distinct fare counted once on the day it was first found (found_at).
// Replays day by day: on each day D, each route-month's cheapest fare first found on D is a candidate,
// judged against that route-month's fares first found before D (as the nightly step would have seen it).
// The fares table keeps only each fare row's latest sighting, so this undercounts history; the nightly
// step's own alert_observations table keeps every sighting from the first run on.
// Freshness and "real fare" hold by construction for a fare on the day it was found, so the counts show
// the four gates that depend on history: history, belowMedian, belowAllTimeMin, robustZ.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ALERT_CONFIG, alertGroupKey, evaluateGates, GATE_NAMES, isAlertable, type AlertConfig, type GateName, type Observation } from "../src/alerts";
import { loadFares } from "../src/db";
import { createGeo, type Geo } from "../src/geo";
import { rejectReason } from "../src/rejects";
import type { Fare } from "../src/types";
import { sqliteD1 } from "./lib/sqlite-d1";

export interface BacktestCounts {
  source: string;
  firstDay: string | null;
  lastDay: string | null;
  days: number;
  /** route-months (route + trip type + departure month) */
  groups: number;
  /** distinct fares (observations) in those groups */
  observations: number;
  /** group-days with at least one earlier observation to compare against */
  evaluated: number;
  /** group-days where each gate held on its own */
  pass: Record<GateName, number>;
  /** group-days where all four history gates held (would have alerted) */
  wouldFire: number;
  /** price gates only (belowMedian, belowAllTimeMin, robustZ), with the history gate waived */
  priceGatesOnly: number;
  /** most earlier observations / longest span any group reached */
  maxObservations: number;
  maxSpanDays: number;
}

/** `history`: per group, every observation on the day it was first seen. */
export function backtest(history: Map<string, Observation[]>, source: string, cfg: AlertConfig = ALERT_CONFIG): BacktestCounts {
  const pass = Object.fromEntries(GATE_NAMES.map((g) => [g, 0])) as Record<GateName, number>;
  const allDays = new Set<string>();
  let evaluated = 0, wouldFire = 0, priceGatesOnly = 0, maxObservations = 0, maxSpanDays = 0, observations = 0;
  for (const obs of history.values()) {
    observations += obs.length;
    const cheapest = new Map<string, number>();
    for (const o of obs) {
      allDays.add(o.day);
      if (!(cheapest.get(o.day)! <= o.price)) cheapest.set(o.day, o.price);
    }
    for (const [day, price] of [...cheapest].sort((a, b) => a[0].localeCompare(b[0]))) {
      const prior = obs.filter((o) => o.day < day);
      if (!prior.length) continue;
      // Judge the day's cheapest new fare as the nightly would at 09:00 UTC that day.
      const now = Date.parse(`${day}T09:00:00Z`);
      const g = evaluateGates(prior, { price, seenAt: `${day}T00:00:00Z`, real: true }, now, cfg);
      evaluated++;
      for (const n of GATE_NAMES) if (g.pass[n]) pass[n]++;
      if (g.pass.history && g.pass.belowMedian && g.pass.belowAllTimeMin && g.pass.robustZ) wouldFire++;
      if (g.pass.belowMedian && g.pass.belowAllTimeMin && g.pass.robustZ) priceGatesOnly++;
      maxObservations = Math.max(maxObservations, g.observations);
      maxSpanDays = Math.max(maxSpanDays, g.spanDays);
    }
  }
  const days = [...allDays].sort();
  return { source, firstDay: days[0] ?? null, lastDay: days.at(-1) ?? null, days: days.length, groups: history.size, observations, evaluated, pass, wouldFire, priceGatesOnly, maxObservations, maxSpanDays };
}

/** Observations per route-month from the cached fares: alertable DC round trips only, on their found_at day. */
export function historyFromFares(fares: Fare[], geo: Geo): Map<string, Observation[]> {
  const m = new Map<string, Observation[]>();
  for (const f of fares) {
    if (rejectReason(f, geo, Date.parse(f.foundAt)) || !isAlertable(f, geo)) continue;
    const k = alertGroupKey(f);
    (m.get(k) ?? m.set(k, []).get(k)!).push({ day: f.foundAt.slice(0, 10), price: f.priceUsd });
  }
  return m;
}

export async function runBacktest(dbPath: string, cfg: AlertConfig = ALERT_CONFIG, geo: Geo = createGeo()): Promise<BacktestCounts> {
  const d = sqliteD1(dbPath);
  try {
    const fares = await loadFares(d, "0000-00-00", "0000-00-00");
    return backtest(historyFromFares(fares, geo), "fares (DC round trips, by route-month, found_at day)", cfg);
  } finally {
    d.raw.close();
  }
}

export function formatBacktest(r: BacktestCounts, cfg: AlertConfig = ALERT_CONFIG): string {
  return [
    `${r.source}: ${r.days} days (${r.firstDay ?? "-"} to ${r.lastDay ?? "-"}), ${r.groups} route-months, ${r.observations} fares, ${r.evaluated} route-month-days with earlier fares to compare`,
    `  longest history any route-month reached: ${r.maxObservations} earlier fares over ${r.maxSpanDays.toFixed(0)} days (gate needs ${cfg.minObservations} over ${cfg.minSpanDays}+)`,
    `  history (${cfg.minObservations} obs, ${cfg.minSpanDays}+ days):     ${r.pass.history}`,
    `  <= ${Math.round(cfg.maxFractionOfMedian * 100)}% of ${cfg.medianWindowDays}-day median:         ${r.pass.belowMedian}`,
    `  ${Math.round(cfg.minBelowAllTimeMin * 100)}%+ below lowest ever:            ${r.pass.belowAllTimeMin}`,
    `  robust z of log price <= ${cfg.maxRobustZ}:      ${r.pass.robustZ}`,
    `  all four (would have fired):          ${r.wouldFire}`,
    `  price gates only, history waived:     ${r.priceGatesOnly}`,
  ].join("\n");
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--db");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  runBacktest(resolve(root, i >= 0 ? argv[i + 1] : "data/antipode.sqlite"))
    .then((r) => console.log(argv.includes("--json") ? JSON.stringify(r, null, 2) : formatBacktest(r)));
}
