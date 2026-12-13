// Nightly rare-find alert step (runs after scripts/export-snapshot.ts, before the snapshot commit).
//
//   npx tsx scripts/alerts.ts [--db data/antipode.sqlite] [--dry-run]
//
// - Reads tonight's valid fares and the route price history from the SQLite snapshot, applies the gates in
//   src/alerts.ts (ALERT_CONFIG), and pings each new find through ntfy (src/ntfy.ts): one push now, the
//   +3h and +8h pushes scheduled with ntfy's delayed delivery. Open finds whose fare is gone from the
//   snapshot are closed and their pending pushes cancelled.
// - NTFY_TOPIC unset or blank: logs what would have pinged and exits 0 without writing anything, so a find
//   still pings on the first night after the topic is set.
// - Find state lives in the alert_finds table of the same SQLite file, committed with the snapshot.
// - Never fails the nightly: delivery errors are logged (topic redacted) and the find is retried next night.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import { ALERT_CONFIG, candidatesFromFares, planAlerts, pushMessage, type AlertConfig, type AlertFind, type AlertPlan } from "../src/alerts";
import { ALERTS } from "../src/config";
import { loadFares } from "../src/db";
import { createGeo, type Geo } from "../src/geo";
import { loadHistory } from "../src/history";
import { utcDay } from "../src/pipeline";
import { rejectReason } from "../src/rejects";
import { cancelPing, ntfyTarget, sendPing } from "../src/ntfy";
import { sqliteD1 } from "./lib/sqlite-d1";

const DAY_MS = 86_400_000;
const RETENTION_DAYS = 120;

/** The table is created here (not in migrations/) so it stays inside the alert module. */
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
}

export function loadOpenFinds(raw: DatabaseSync): AlertFind[] {
  return (raw.prepare("SELECT find_json FROM alert_finds WHERE status = 'open'").all() as { find_json: string }[]).map((r) => JSON.parse(r.find_json));
}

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
  delivery: "sent" | "skipped-no-topic" | "dry-run";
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
  const target = ntfyTarget(o.env);
  const d = sqliteD1(o.dbPath);
  try {
    ensureAlertTable(d.raw);
    const today = utcDay(now);
    const fares = (await loadFares(d, today, new Date(now - RETENTION_DAYS * DAY_MS).toISOString())).filter((f) => !rejectReason(f, geo, now));
    const history = await loadHistory(d);
    const open = loadOpenFinds(d.raw);
    const candidates = candidatesFromFares(fares, now, cfg);
    const plan = planAlerts({ candidates, fares, history, open, now, cfg });
    const report: AlertRunReport = {
      delivery: o.dryRun ? "dry-run" : target ? "sent" : "skipped-no-topic",
      candidates: candidates.length,
      routesWithHistory: plan.evaluated.filter((e) => e.gates.pass.history).length,
      passedAll: plan.evaluated.filter((e) => e.gates.all).length,
      newFinds: plan.newFinds.length, sent: 0, cancelled: 0, closed: 0, errors: 0,
    };
    log(`alerts: ${report.candidates} routes with a fresh fare, ${report.routesWithHistory} with enough history (${cfg.minObservations}+ days over ${cfg.minSpanDays}+), ${report.passedAll} pass every gate, ${plan.newFinds.length} new finds${plan.heldBack ? ` (${plan.heldBack} held back by maxFindsPerRun)` : ""}, ${plan.close.length} open finds to close`);
    for (const f of plan.newFinds) log(`  find ${f.routeKey} $${f.price} (${f.departDate}${f.returnDate ? ` to ${f.returnDate}` : ""}), median $${Math.round(f.median)}, z ${f.z.toFixed(1)}`);

    if (o.dryRun || !target) {
      if (!target && !o.dryRun) log("alerts: NTFY_TOPIC is not set, nothing sent and nothing recorded");
      return report;
    }
    await deliver(d.raw, plan, target, geo, now, o.fetchImpl ?? fetch, log, report);
    d.raw.prepare("DELETE FROM alert_finds WHERE status = 'closed' AND closed_at < ?").run(new Date(now - RETENTION_DAYS * DAY_MS).toISOString());
    return report;
  } finally {
    d.raw.close();
  }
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
  if (!ALERTS.enabled && !argv.includes("--enable")) {
    // Feature flag off (src/config.ts ALERTS): touch nothing, send nothing.
    console.log(JSON.stringify({ ok: true, delivery: "disabled" }));
    process.exit(0);
  }
  runAlerts({ dbPath: resolve(root, i >= 0 ? argv[i + 1] : "data/antipode.sqlite"), env: process.env, dryRun: argv.includes("--dry-run") })
    .then((r) => console.log(JSON.stringify({ ok: true, ...r })))
    .catch((e) => {
      // Never block the snapshot commit over alerts; the workflow step is also continue-on-error.
      console.error(`ALERTS FAILED: ${(e as Error).message}`);
      process.exit(0);
    });
}
