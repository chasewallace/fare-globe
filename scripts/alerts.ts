// Nightly rare-find alert step (runs after scripts/export-snapshot.ts, before the snapshot commit).
//
//   npx tsx scripts/alerts.ts [--db data/antipode.sqlite] [--dry-run]
//
// - Feature flag: off unless ALERTS_ENABLED is "true" (a repository variable). While off, the step only
//   records observations, so the history is there on the day alerts are turned on.
// - Records tonight's DC round trips (international) as observations in alert_observations: one row per
//   distinct fare at one price, on the night it was first seen. A cached fare that comes back night after
//   night is recorded once.
// - Applies the gates in src/alerts.ts (ALERT_CONFIG) to fares first seen tonight, each judged against
//   earlier observations of the same route in the same departure month, and pings each new find through
//   ntfy (src/ntfy.ts): one push now, the +3h and +8h pushes scheduled with ntfy's delayed delivery. Open
//   finds whose fare is gone from the snapshot are closed and their pending pushes cancelled.
// - NTFY_TOPIC unset or blank: logs what would have pinged and records no finds, so a find still pings on
//   the first night after the topic is set.
// - Never fails the nightly: delivery errors are logged (topic redacted) and the find is retried next night.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import {
  ALERT_CONFIG, alertGroupKey, candidatesFromFares, isAlertable, observationId, planAlerts, pushMessage,
  type AlertConfig, type AlertFind, type AlertPlan, type Observation,
} from "../src/alerts";
import { loadFares } from "../src/db";
import { createGeo, type Geo } from "../src/geo";
import { utcDay } from "../src/pipeline";
import { rejectReason } from "../src/rejects";
import { cancelPing, ntfyTarget, sendPing } from "../src/ntfy";
import type { Fare } from "../src/types";
import { sqliteD1 } from "./lib/sqlite-d1";

const DAY_MS = 86_400_000;
const RETENTION_DAYS = 120;

/** The tables are created here (not in migrations/) so they stay inside the alert module. */
export function ensureAlertTable(raw: DatabaseSync): void {
  raw.exec(`CREATE TABLE IF NOT EXISTS alert_finds (
    find_id      TEXT PRIMARY KEY,
    route_key    TEXT NOT NULL,
    status       TEXT NOT NULL,  -- open | closed
    detected_at  TEXT NOT NULL,
    closed_at    TEXT,
    close_reason TEXT,           -- gone | superseded
    find_json    TEXT NOT NULL   -- AlertFind (price, dates, gate values, ping schedule)
  )`);
  // One row per distinct observation (fare row identity + price), on the night it was first seen.
  // group_key = route, trip type and departure month (src/alerts.ts alertGroupKey). DC round trips only.
  raw.exec(`CREATE TABLE IF NOT EXISTS alert_observations (
    obs_id     TEXT PRIMARY KEY,
    group_key  TEXT NOT NULL,
    price      REAL NOT NULL,
    first_seen TEXT NOT NULL     -- YYYY-MM-DD, the UTC night it was first seen
  )`);
  raw.exec("CREATE INDEX IF NOT EXISTS alert_observations_group ON alert_observations (group_key, first_seen)");
}

export function loadOpenFinds(raw: DatabaseSync): AlertFind[] {
  return (raw.prepare("SELECT find_json FROM alert_finds WHERE status = 'open'").all() as { find_json: string }[]).map((r) => JSON.parse(r.find_json));
}

/**
 * Record tonight's alertable fares as observations and return the ones first seen tonight. A fare already
 * recorded at this price is not new. On the very first run (empty table) the fares already in the cache
 * are backfilled on the day they were found (found_at), so history starts with what the cache holds, and
 * only fares found today count as new.
 */
export function recordObservations(raw: DatabaseSync, fares: Fare[], today: string): Fare[] {
  const empty = (raw.prepare("SELECT count(*) n FROM alert_observations").get() as { n: number }).n === 0;
  const has = raw.prepare("SELECT 1 FROM alert_observations WHERE obs_id = ?");
  const ins = raw.prepare("INSERT INTO alert_observations (obs_id, group_key, price, first_seen) VALUES (?, ?, ?, ?)");
  const fresh: Fare[] = [];
  raw.exec("BEGIN");
  try {
    for (const f of fares) {
      const id = observationId(f);
      if (has.get(id)) continue;
      const found = f.foundAt.slice(0, 10);
      const day = empty && found < today ? found : today;
      ins.run(id, alertGroupKey(f), f.priceUsd, day);
      if (day === today) fresh.push(f);
    }
    raw.exec("COMMIT");
  } catch (e) {
    raw.exec("ROLLBACK");
    throw e;
  }
  return fresh;
}

/** Earlier observations per route-month (first seen before today), for the gates. */
export function loadObservationHistory(raw: DatabaseSync, today: string): Map<string, Observation[]> {
  const m = new Map<string, Observation[]>();
  for (const r of raw.prepare("SELECT group_key, price, first_seen FROM alert_observations WHERE first_seen < ? ORDER BY first_seen").all(today) as any[]) {
    (m.get(r.group_key) ?? m.set(r.group_key, []).get(r.group_key)!).push({ day: r.first_seen, price: r.price });
  }
  return m;
}

/** The feature flag: alerts run only when ALERTS_ENABLED is "true" (a repository variable). */
export const alertsEnabled = (env: Record<string, string | undefined>) => (env.ALERTS_ENABLED ?? "").trim().toLowerCase() === "true";

export interface AlertRunOptions {
  dbPath: string;
  env: Record<string, string | undefined>;
  dryRun?: boolean;
  now?: () => number;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  cfg?: AlertConfig;
  geo?: Geo;
}

export interface AlertRunReport {
  delivery: "off" | "sent" | "skipped-no-topic" | "dry-run";
  /** alertable fares (DC round trips, international) in tonight's snapshot */
  alertable: number;
  /** of those, first seen tonight */
  newTonight: number;
  candidates: number;
  routesWithHistory: number;
  passedAll: number;
  newFinds: number;
  sent: number;
  cancelled: number;
  closed: number;
  errors: number;
}

export async function runAlerts(o: AlertRunOptions): Promise<AlertRunReport> {
  const now = (o.now ?? Date.now)();
  const log = o.log ?? ((l: string) => console.log(l));
  const cfg = o.cfg ?? ALERT_CONFIG;
  const geo = o.geo ?? createGeo();
  const enabled = alertsEnabled(o.env);
  const target = enabled ? ntfyTarget(o.env) : null;
  const d = sqliteD1(o.dbPath);
  try {
    ensureAlertTable(d.raw);
    const today = utcDay(now);
    const fares = (await loadFares(d, today, new Date(now - RETENTION_DAYS * DAY_MS).toISOString()))
      .filter((f) => !rejectReason(f, geo, now) && isAlertable(f, geo));
    // A dry run writes nothing: fares not yet recorded stand in for tonight's new ones.
    const newTonight = o.dryRun ? unrecorded(d.raw, fares, today) : recordObservations(d.raw, fares, today);
    if (!o.dryRun) pruneObservations(d.raw, now);
    const report: AlertRunReport = {
      delivery: !enabled ? "off" : o.dryRun ? "dry-run" : target ? "sent" : "skipped-no-topic",
      alertable: fares.length, newTonight: newTonight.length, candidates: 0, routesWithHistory: 0, passedAll: 0,
      newFinds: 0, sent: 0, cancelled: 0, closed: 0, errors: 0,
    };
    if (!enabled) {
      log(`alerts: off (ALERTS_ENABLED is not "true"); ${newTonight.length} of ${fares.length} DC round trips first seen tonight, recorded as history`);
      return report;
    }
    const history = loadObservationHistory(d.raw, today);
    const open = loadOpenFinds(d.raw);
    const candidates = candidatesFromFares(newTonight, now, cfg);
    const plan = planAlerts({ candidates, fares, history, open, now, cfg });
    report.candidates = candidates.length;
    report.routesWithHistory = plan.evaluated.filter((e) => e.gates.pass.history).length;
    report.passedAll = plan.evaluated.filter((e) => e.gates.all).length;
    report.newFinds = plan.newFinds.length;
    log(`alerts: ${fares.length} DC round trips, ${newTonight.length} first seen tonight in ${candidates.length} route-months, ${report.routesWithHistory} with enough history (${cfg.minObservations}+ earlier fares over ${cfg.minSpanDays}+ days), ${report.passedAll} pass every gate, ${plan.newFinds.length} new finds${plan.heldBack ? ` (${plan.heldBack} held back by maxFindsPerRun)` : ""}, ${plan.close.length} open finds to close`);
    for (const f of plan.newFinds) log(`  find ${f.routeKey} $${f.price} (${f.departDate}${f.returnDate ? ` to ${f.returnDate}` : ""}), median $${Math.round(f.median)}, z ${f.z.toFixed(1)}`);

    if (o.dryRun || !target) {
      if (!target && !o.dryRun) log("alerts: NTFY_TOPIC is not set, nothing sent and no finds recorded");
      return report;
    }
    await deliver(d.raw, plan, target, geo, now, o.fetchImpl ?? fetch, log, report);
    d.raw.prepare("DELETE FROM alert_finds WHERE status = 'closed' AND closed_at < ?").run(new Date(now - RETENTION_DAYS * DAY_MS).toISOString());
    return report;
  } finally {
    d.raw.close();
  }
}

/** What recordObservations would return, without writing (same first-run backfill rule). */
function unrecorded(raw: DatabaseSync, fares: Fare[], today: string): Fare[] {
  const empty = (raw.prepare("SELECT count(*) n FROM alert_observations").get() as { n: number }).n === 0;
  const has = raw.prepare("SELECT 1 FROM alert_observations WHERE obs_id = ?");
  return fares.filter((f) => !has.get(observationId(f)) && (!empty || f.foundAt.slice(0, 10) >= today));
}

/** Drop observations past the retention window, and route-months whose departure month has passed. */
function pruneObservations(raw: DatabaseSync, now: number): void {
  raw.prepare("DELETE FROM alert_observations WHERE first_seen < ?").run(new Date(now - RETENTION_DAYS * DAY_MS).toISOString().slice(0, 10));
  raw.prepare("DELETE FROM alert_observations WHERE substr(group_key, -7) < ?").run(new Date(now).toISOString().slice(0, 7));
}

async function deliver(raw: DatabaseSync, plan: AlertPlan, target: NonNullable<ReturnType<typeof ntfyTarget>>, geo: Geo, now: number, fetchImpl: typeof fetch, log: (l: string) => void, report: AlertRunReport) {
  const nowIso = new Date(now).toISOString();
  // Close first, so a superseded find's pending pushes are cancelled before the new find's go out.
  for (const { find, reason, cancel } of plan.close) {
    for (const p of cancel) {
      try {
        await cancelPing(target, p, fetchImpl);
        report.cancelled++;
      } catch (e) {
        report.errors++;
        log(`  cancel failed for ${find.routeKey}: ${(e as Error).message}`);
      }
    }
    raw.prepare("UPDATE alert_finds SET status = 'closed', closed_at = ?, close_reason = ? WHERE find_id = ?").run(nowIso, reason, find.id);
    report.closed++;
  }
  for (const f of plan.newFinds) {
    const origin = geo.city(f.originCity);
    const dest = geo.city(f.destCity);
    const names = { origin: origin?.name, dest: dest?.name, country: dest ? geo.countryNames()[dest.country] : undefined };
    const sent: typeof f.pings = [];
    for (const [i, p] of f.pings.entries()) {
      try {
        await sendPing(target, p, pushMessage(f, i, names), fetchImpl);
        sent.push(p);
        report.sent++;
      } catch (e) {
        report.errors++;
        log(`  ping ${i + 1} failed for ${f.routeKey}: ${(e as Error).message}`);
        if (i === 0) break; // first push failed: record nothing, so tomorrow's run tries again
      }
    }
    if (!sent.length) continue;
    const rec: AlertFind = { ...f, pings: sent };
    raw.prepare(`INSERT INTO alert_finds (find_id, route_key, status, detected_at, find_json) VALUES (?, ?, 'open', ?, ?)
      ON CONFLICT (find_id) DO UPDATE SET status = 'open', detected_at = excluded.detected_at, find_json = excluded.find_json, closed_at = NULL, close_reason = NULL`)
      .run(f.id, f.routeKey, f.detectedAt, JSON.stringify(rec));
  }
  log(`alerts: ${report.sent} pushes sent or scheduled, ${report.cancelled} cancelled, ${report.closed} finds closed, ${report.errors} errors`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--db");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  runAlerts({ dbPath: resolve(root, i >= 0 ? argv[i + 1] : "data/antipode.sqlite"), env: process.env, dryRun: argv.includes("--dry-run") })
    .then((r) => console.log(JSON.stringify({ ok: true, ...r })))
    .catch((e) => {
      // Never block the snapshot commit over alerts; the workflow step is also continue-on-error.
      console.error(`ALERTS FAILED: ${(e as Error).message}`);
      process.exit(0);
    });
}
