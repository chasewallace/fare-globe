// Nightly saved-trip step (docs/trip-builder-spec.md §6.4-6.5). Runs after scripts/export-snapshot.ts (which
// did tonight's trip pulls inside the shared budget), before the snapshot commit. No Travelpayouts calls.
//
//   npx tsx scripts/trip-watch.ts [--db data/antipode.sqlite] [--out public/api] [--trips trips] [--dry-run]
//
// For every valid trips/<id>.json: price it with the engine from the SQLite fares (real cached fares only),
// keep one history point per ET day, update the watch, send at most one ntfy alert per trip per day, and
// write public/api/trips/<id>.json (TripFile, last 120 points).
// - TRIPS.enabled false (the default): does nothing.
// - Engine or places module not merged yet: logs it and does nothing.
// - NTFY_TOPIC unset: tracking goes on (baseline, history, files) and nothing is sent.
// - A delivery error leaves the baseline and the alert day as they were, so the alert is tried again tomorrow.
// - Never throws for one bad trip; the nightly step is continue-on-error as well.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TRIPS } from "../src/config";
import type { DB } from "../src/db";
import { ntfyTargetFromEnv, sendNtfy } from "../src/notify";
import { loadTripModules, type TripModules } from "../src/tripbuilder/plan";
import type { ISODate, TripFile, TripHistoryPoint, TripSpec, TripWatchState } from "../src/tripbuilder/types";
import { completeBest, etDay, evaluateNight, HISTORY_POINTS, incompleteReason, withPoint } from "../src/tripbuilder/watch";
import { loadTripSpecs } from "./lib/trip-files";
import { sqliteD1 } from "./lib/sqlite-d1";

export const SITE_URL = "https://fare-globe.vercel.app";

export interface TripWatchOptions {
  dbPath: string;
  outDir: string;
  tripsDir: string;
  env: Record<string, string | undefined>;
  dryRun?: boolean;
  now?: () => number;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  /** test hooks */
  modules?: TripModules | null;
  enabled?: boolean;
}

export interface TripWatchReport {
  state: "off" | "no-engine" | "ran";
  delivery: "sent" | "no-topic" | "dry-run";
  trips: number;
  bad: number;
  priced: number; // trips with a complete real-fare itinerary tonight
  waiting: number; // active trips with none
  rejected: number; // engine results dropped by the no-estimates guard
  alerts: number;
  sent: number;
  failed: number;
  expired: number;
  files: number;
}

export const tripPageUrl = (id: string, site = SITE_URL) => `${site}/?flags=+tripBuilder#trip=${id}`;

async function loadWatch(d: DB, id: string): Promise<TripWatchState | null> {
  const r = await d.prepare("SELECT * FROM trip_watch WHERE trip_id = ?").bind(id).first<any>();
  return r ? { baselineUsd: r.baseline_usd ?? null, lastAlertDay: r.last_alert_day ?? null, expiresOn: r.expires_on, status: r.status, alertBelowUsd: r.alert_below_usd ?? null } : null;
}

async function saveWatch(d: DB, id: string, w: TripWatchState, nowIso: string): Promise<void> {
  await d.prepare(`INSERT INTO trip_watch (trip_id, baseline_usd, last_alert_day, expires_on, status, alert_below_usd, updated_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT (trip_id) DO UPDATE SET baseline_usd = excluded.baseline_usd, last_alert_day = excluded.last_alert_day, expires_on = excluded.expires_on,
      status = excluded.status, alert_below_usd = excluded.alert_below_usd, updated_at = excluded.updated_at`)
    .bind(id, w.baselineUsd, w.lastAlertDay, w.expiresOn, w.status, w.alertBelowUsd, nowIso).run();
}

async function loadTripHistory(d: DB, id: string): Promise<TripHistoryPoint[]> {
  const { results } = await d.prepare("SELECT day, best_total_usd, itinerary_key FROM trip_history WHERE trip_id = ? ORDER BY day").bind(id).all<any>();
  return results.map((r) => ({ day: r.day, bestTotalUsd: r.best_total_usd ?? null, key: r.itinerary_key ?? null }));
}

async function savePoint(d: DB, id: string, p: TripHistoryPoint): Promise<void> {
  await d.prepare(`INSERT INTO trip_history (trip_id, day, best_total_usd, itinerary_key) VALUES (?,?,?,?)
    ON CONFLICT (trip_id, day) DO UPDATE SET best_total_usd = excluded.best_total_usd, itinerary_key = excluded.itinerary_key`)
    .bind(id, p.day, p.bestTotalUsd, p.key).run();
}

export async function runTripWatch(o: TripWatchOptions): Promise<TripWatchReport> {
  const now = (o.now ?? Date.now)();
  const log = o.log ?? ((l: string) => console.log(l));
  const report: TripWatchReport = { state: "off", delivery: o.dryRun ? "dry-run" : "sent", trips: 0, bad: 0, priced: 0, waiting: 0, rejected: 0, alerts: 0, sent: 0, failed: 0, expired: 0, files: 0 };
  if (!(o.enabled ?? TRIPS.enabled)) {
    log("trip builder off (TRIPS.enabled = false): no saved-trip work");
    return report;
  }
  const modules = o.modules !== undefined ? o.modules : await loadTripModules(log);
  if (!modules) {
    report.state = "no-engine";
    return report;
  }
  report.state = "ran";
  const { specs, bad } = loadTripSpecs(o.tripsDir);
  report.trips = specs.length;
  report.bad = bad.length;
  for (const b of bad) log(`trips/${b.file} skipped: ${b.error}`);

  let topicSet = false;
  try {
    topicSet = ntfyTargetFromEnv(o.env) !== null;
  } catch (e) {
    log(`ntfy not configured: ${(e as Error).message}`);
  }
  if (!o.dryRun && !topicSet) report.delivery = "no-topic";
  if (report.delivery === "no-topic") log("ntfy not configured: saved trips are tracked, nothing is sent");

  const today: ISODate = etDay(now);
  const nowIso = new Date(now).toISOString();
  const d = sqliteD1(o.dbPath);
  try {
    // A deleted trips/<id>.json is a deleted watch: drop its rows.
    const ids = new Set(specs.map((s) => s.id));
    const known = (await d.prepare("SELECT trip_id FROM trip_watch").all<{ trip_id: string }>()).results.map((r) => r.trip_id);
    for (const id of known) if (!ids.has(id)) {
      await d.prepare("DELETE FROM trip_watch WHERE trip_id = ?").bind(id).run();
      await d.prepare("DELETE FROM trip_history WHERE trip_id = ?").bind(id).run();
    }
    const legs = await modules.engine.sqliteLegSource(d, today);
    for (const spec of specs) {
      try {
        await oneTrip(d, spec, today, nowIso, modules, legs, o, report, log);
      } catch (e) {
        log(`trip ${spec.id}: failed: ${(e as Error).message}`);
      }
    }
  } finally {
    d.raw.close();
  }
  log(`trips: ${report.trips} saved (${report.bad} bad files), ${report.priced} priced, ${report.waiting} waiting for real fares, ${report.expired} expired, ${report.alerts} alerts (${report.sent} sent, ${report.failed} failed)`);
  return report;
}

async function oneTrip(
  d: ReturnType<typeof sqliteD1>, spec: TripSpec, today: ISODate, nowIso: string, modules: TripModules,
  legs: Awaited<ReturnType<TripModules["engine"]["sqliteLegSource"]>>, o: TripWatchOptions, report: TripWatchReport, log: (l: string) => void,
): Promise<void> {
  const result = modules.engine.priceTrip(spec, legs, modules.places, today);
  const { best, rejected } = completeBest(result, spec.travelers);
  if (rejected) {
    report.rejected++;
    log(`trip ${spec.id}: engine's best dropped (not a complete real-fare trip: ${rejected})`);
  }
  const prev = await loadWatch(d, spec.id);
  const history = await loadTripHistory(d, spec.id);
  const night = evaluateNight({ spec, best, prev, history, today });
  const expired = night.sent.status === "expired";
  if (expired) report.expired++;
  else if (best) report.priced++;
  else if (night.sent.status === "active") report.waiting++;

  let state = night.sent;
  if (night.alert) {
    report.alerts++;
    if (o.dryRun) {
      log(`trip ${spec.id} would alert: ${night.alert.title} / ${night.alert.body}`);
      state = night.unsent;
    } else if (report.delivery === "no-topic") {
      state = { ...night.sent, lastAlertDay: prev?.lastAlertDay ?? null }; // keep tracking, nothing sent
    } else {
      const ok = await sendNtfy({ title: night.alert.title, body: night.alert.body, tags: ["trip"], click: tripPageUrl(spec.id), priority: 3 }, { env: o.env, fetchImpl: o.fetchImpl, log });
      if (ok) report.sent++;
      else report.failed++;
      state = ok ? night.sent : night.unsent;
    }
  }
  // An expired watch keeps its history as it was: no new points.
  const points = expired ? history : withPoint(history, night.point);
  if (!o.dryRun) {
    if (!expired) await savePoint(d, spec.id, night.point);
    await saveWatch(d, spec.id, state, nowIso);
  }
  // Only guarded itineraries reach the file: the UI shows exactly what the alert was about.
  const file: TripFile = {
    spec,
    result: { ...result, best, alternatives: result.alternatives.filter((it) => incompleteReason(it, spec.travelers) === null) },
    history: points.slice(-HISTORY_POINTS),
    watch: state,
  };
  if (!o.dryRun) {
    const path = join(o.outDir, "trips", `${spec.id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(file) + "\n");
    report.files++;
  }
}

export function parseArgs(argv: string[]) {
  const get = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  return {
    dbPath: resolve(root, get("--db") ?? "data/antipode.sqlite"),
    outDir: resolve(root, get("--out") ?? "public/api"),
    tripsDir: resolve(root, get("--trips") ?? "trips"),
    dryRun: argv.includes("--dry-run"),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runTripWatch({ ...parseArgs(process.argv.slice(2)), env: process.env })
    .then((r) => console.log(JSON.stringify({ ok: true, ...r }, null, 2)))
    .catch((e) => {
      console.error(`TRIP WATCH FAILED: ${(e as Error).message}`);
      process.exit(1);
    });
}
