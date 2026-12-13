// Cloudflare Worker entry. Not deployed. Cron "pull" crons drain today's queue <=40 requests at a time;
// the nightly cron rebuilds combos and the globe layer from D1 (0 API calls).
import { createGeo } from "./geo";
import { runNightly, runPullInvocation, workerClient } from "./pipeline";

export interface Env {
  DB: D1Database;
  TRAVELPAYOUTS_TOKEN: string; // wrangler secret, never in wrangler.toml
}

export const NIGHTLY_CRON = "30 12 * * *";

export default {
  async fetch(_req: Request, _env: Env): Promise<Response> {
    return new Response("ok");
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    const geo = createGeo();
    const now = event.scheduledTime;
    if (event.cron === NIGHTLY_CRON) {
      await runNightly(env.DB as any, geo, now, { writePairs: new Date(now).getUTCDay() === 0 });
    } else {
      await runPullInvocation(env.DB as any, geo, now, workerClient(env.TRAVELPAYOUTS_TOKEN));
    }
  },
} satisfies ExportedHandler<Env>;
