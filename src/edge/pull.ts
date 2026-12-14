// Edge pulls, the Worker half (docs/edge-pulls.md). Runs inside a Cloudflare Worker cron on the free plan, so it
// does almost no work of its own: claim the next queued URLs, fetch each one with the token in a header, store
// the body as text, count the call. No JSON parsing, no planning, no fare logic: the Vercel build does all of that
// in Node (src/edge/ingest.ts, src/edge/plan.ts). Imports only config, so the Worker bundle stays small.
import { BUDGET, EDGE } from "../config";
import type { DB } from "../db";

export const TP_BASE = "https://api.travelpayouts.com/";
export const HOOK_PREFIX = "https://api.vercel.com/v1/integrations/deploy/";
const MINUTE = 60_000;
const HOUR = 3_600_000;

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

export interface EdgeEnv {
  TRAVELPAYOUTS_TOKEN?: string;
  /** Vercel deploy hook URL (secret). Without it the Worker still pulls; builds then come from the daily cron only. */
  DEPLOY_HOOK_URL?: string;
}

export interface BatchResult {
  day: string;
  skipped?: "no-token" | "backoff" | "budget" | "empty";
  calls: number;
  stored: number;
  errors: string[];
  backedOff: boolean;
}

interface QueueRow {
  id: number;
  seq: number;
  job_key: string;
  url: string;
  job_json: string;
}

export async function getState(d: DB, key: string): Promise<string | null> {
  const r = await d.prepare("SELECT value FROM edge_state WHERE key = ?").bind(key).first<{ value: string }>();
  return r?.value ?? null;
}
export async function setState(d: DB, key: string, value: string): Promise<void> {
  await d.prepare("INSERT INTO edge_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(key, value).run();
}
export async function edgeCalls(d: DB, day: string): Promise<number> {
  const r = await d.prepare("SELECT calls FROM edge_calls WHERE day = ?").bind(day).first<{ calls: number }>();
  return r?.calls ?? 0;
}

/**
 * How many calls this run may send: what is left of today's budget, spread evenly over the cron runs left today,
 * never more than EDGE.perInvocation. The last run of the day may take the rest (still capped).
 */
export function callsThisRun(now: number, usedToday: number): number {
  const left = BUDGET.dailyScheduled - usedToday;
  if (left <= 0) return 0;
  const endOfDay = Date.parse(`${utcDay(now)}T00:00:00Z`) + 24 * HOUR;
  const runsLeft = Math.max(1, Math.ceil((endOfDay - now) / (EDGE.cronMinutes * MINUTE)));
  return Math.min(EDGE.perInvocation, left, Math.ceil(left / runsLeft));
}

/** Only ever Travelpayouts, only https, never a URL that carries a token. */
export function safeUrl(url: string, token: string): boolean {
  if (!url.startsWith(TP_BASE)) return false;
  if (/token/i.test(url)) return false;
  return !token || !url.includes(token);
}

/** One cron run: claim up to callsThisRun() queued URLs for today and fetch them one after another. */
export async function runEdgeBatch(d: DB, env: EdgeEnv, now: number, fetchImpl: typeof fetch = fetch): Promise<BatchResult> {
  const day = utcDay(now);
  const res: BatchResult = { day, calls: 0, stored: 0, errors: [], backedOff: false };
  const token = env.TRAVELPAYOUTS_TOKEN ?? "";
  if (!token) return { ...res, skipped: "no-token" };
  const until = Number(await getState(d, "backoff_until"));
  if (until && now < until) return { ...res, skipped: "backoff" };

  const used = await edgeCalls(d, day);
  // hard cap on top of the spread: never past BUDGET.hardCap a UTC day, whatever the queue holds
  const n = Math.min(callsThisRun(now, used), BUDGET.hardCap - used);
  if (n <= 0) return { ...res, skipped: "budget" };

  const claimedAt = new Date(now).toISOString();
  const { results } = await d
    .prepare(
      `UPDATE pull_queue SET claimed_at = ? WHERE id IN
         (SELECT id FROM pull_queue WHERE day = ? AND claimed_at IS NULL ORDER BY seq LIMIT ?)
       RETURNING id, seq, job_key, url, job_json`,
    )
    .bind(claimedAt, day, n)
    .all<QueueRow>();
  const rows = [...results].sort((a, b) => a.seq - b.seq);
  if (!rows.length) return { ...res, skipped: "empty" };

  const unclaim: number[] = [];
  try {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (res.backedOff) {
        unclaim.push(row.id);
        continue;
      }
      if (!safeUrl(row.url, token)) {
        res.errors.push(`${row.job_key}: refused URL`);
        await d.prepare("DELETE FROM pull_queue WHERE id = ?").bind(row.id).run();
        continue;
      }
      let status = 0;
      let body = "";
      res.calls++;
      try {
        const r = await fetchImpl(row.url, { headers: { "X-Access-Token": token, "Accept-Encoding": "gzip" } });
        status = r.status;
        body = await r.text();
      } catch (e) {
        res.errors.push(`${row.job_key}: network error`);
        unclaim.push(row.id); // tried again by a later run, the call still counts
        continue;
      }
      if (status === 429) {
        res.backedOff = true;
        unclaim.push(row.id);
        await setState(d, "backoff_until", String(now + EDGE.backoffMinutes * MINUTE));
        continue;
      }
      if (token && body.includes(token)) body = body.split(token).join("[REDACTED]");
      await d
        .prepare("INSERT INTO raw_pulls (job_key, job_json, url, status, body, pulled_at, calls) VALUES (?,?,?,?,?,?,1)")
        .bind(row.job_key, row.job_json, row.url, status, body, claimedAt)
        .run();
      res.stored++;
      if (status !== 200) res.errors.push(`${row.job_key}: HTTP ${status}`);
    }
  } finally {
    if (unclaim.length) {
      await d.prepare(`UPDATE pull_queue SET claimed_at = NULL WHERE id IN (${unclaim.map(() => "?").join(",")})`).bind(...unclaim).run();
    }
    if (res.calls) {
      await d
        .prepare("INSERT INTO edge_calls (day, calls) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET calls = calls + excluded.calls")
        .bind(day, res.calls)
        .run();
    }
  }
  return res;
}

export interface HookDecision {
  fire: boolean;
  why: string;
}

/**
 * Should the Worker ask Vercel for a rebuild now? `backstop` is the daily cron: it rebuilds when answers wait or
 * when today has no plan yet (a new UTC day), ignoring the gap rule but not the daily cap.
 */
export async function hookDecision(d: DB, now: number, backstop = false): Promise<HookDecision> {
  const day = utcDay(now);
  const hooksToday = Number((await getState(d, `hooks:${day}`)) ?? 0);
  if (hooksToday >= EDGE.hook.maxPerDay) return { fire: false, why: `cap ${EDGE.hook.maxPerDay} rebuilds today` };
  const waiting = (await d.prepare("SELECT COUNT(*) AS n FROM raw_pulls").first<{ n: number }>())?.n ?? 0;
  const queued = (await d.prepare("SELECT COUNT(*) AS n FROM pull_queue WHERE day = ?").bind(day).first<{ n: number }>())?.n ?? 0;
  const unclaimed = (await d.prepare("SELECT COUNT(*) AS n FROM pull_queue WHERE day = ? AND claimed_at IS NULL").bind(day).first<{ n: number }>())?.n ?? 0;
  if (backstop) {
    if (queued === 0) return { fire: true, why: "no plan for today yet" };
    if (waiting > 0) return { fire: true, why: `daily rebuild, ${waiting} answers waiting` };
    return { fire: false, why: "nothing new" };
  }
  if (waiting === 0) return { fire: false, why: "nothing new" };
  const last = Number((await getState(d, "last_hook_at")) ?? 0);
  if (now - last < EDGE.hook.minHours * HOUR) return { fire: false, why: "rebuilt recently" };
  if (waiting >= EDGE.hook.minPulls) return { fire: true, why: `${waiting} answers waiting` };
  if (unclaimed === 0) return { fire: true, why: `queue done, ${waiting} answers waiting` };
  return { fire: false, why: `only ${waiting} answers waiting` };
}

/** POST the deploy hook once if the decision says so; records the time and the day's count. */
export async function maybeRebuild(d: DB, env: EdgeEnv, now: number, fetchImpl: typeof fetch = fetch, backstop = false): Promise<HookDecision & { sent: boolean }> {
  const hook = env.DEPLOY_HOOK_URL ?? "";
  if (!hook.startsWith(HOOK_PREFIX)) return { fire: false, why: "no deploy hook set", sent: false };
  const dec = await hookDecision(d, now, backstop);
  if (!dec.fire) return { ...dec, sent: false };
  const day = utcDay(now);
  // record first: a failed POST still waits out the gap instead of retrying every 10 minutes
  await setState(d, "last_hook_at", String(now));
  await setState(d, `hooks:${day}`, String(Number((await getState(d, `hooks:${day}`)) ?? 0) + 1));
  let ok = false;
  try {
    ok = (await fetchImpl(hook, { method: "POST" })).ok;
  } catch {
    ok = false;
  }
  return { ...dec, sent: ok };
}
