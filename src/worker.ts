// Cloudflare Worker entry. Not deployed. Cron "pull" crons drain today's queue <=40 requests at a time.
// The old nightly cron (half round-trip estimate combos and a globe layer with bare one-way prices) is gone:
// prices come only from the static export (src/export.ts), as complete trips from real fares.
import { createGeo } from "./geo";
import { runPullInvocation, workerClient } from "./pipeline";

export interface Env {
  DB: D1Database;
  TRAVELPAYOUTS_TOKEN: string; // wrangler secret, never in wrangler.toml
}

export default {
  async fetch(_req: Request, _env: Env): Promise<Response> {
    return new Response("ok");
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const geo = createGeo();
    await runPullInvocation(env.DB as any, geo, event.scheduledTime, workerClient(env.TRAVELPAYOUTS_TOKEN));
  },
} satisfies ExportedHandler<Env>;
