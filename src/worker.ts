// Cloudflare Worker entry (docs/edge-pulls.md). Not deployed until Chase sets it up; does nothing unless the
// EDGE_ENABLED var is "true". Two crons (wrangler.toml):
//   every 10 minutes  claim a few queued Travelpayouts URLs, store the answers, maybe ask Vercel to rebuild
//   once a day        the backstop: rebuild so a new UTC day gets its plan, or answers that waited get filed
// The Worker never plans and never parses fares; the Vercel build does (scripts/build-edge.ts).
import { maybeRebuild, runEdgeBatch, type EdgeEnv } from "./edge/pull";

export interface Env extends EdgeEnv {
  DB: D1Database;
  EDGE_ENABLED?: string; // "true" to run; set in wrangler.toml [vars]
  TRAVELPAYOUTS_TOKEN?: string; // wrangler secret, never in wrangler.toml
  DEPLOY_HOOK_URL?: string; // wrangler secret
}

export const BACKSTOP_CRON = "20 0 * * *";

export async function onCron(cron: string, env: Env, now: number, fetchImpl: typeof fetch = fetch) {
  if (env.EDGE_ENABLED !== "true") return { off: true };
  const db = env.DB as any;
  if (cron === BACKSTOP_CRON) return { hook: await maybeRebuild(db, env, now, fetchImpl, true) };
  const batch = await runEdgeBatch(db, env, now, fetchImpl);
  const hook = await maybeRebuild(db, env, now, fetchImpl);
  return { batch, hook };
}

export default {
  async fetch(): Promise<Response> {
    return new Response("not found", { status: 404 });
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const out = await onCron(event.cron, env, event.scheduledTime);
    console.log(JSON.stringify(out));
  },
} satisfies ExportedHandler<Env>;
