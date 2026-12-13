export interface Env {
  DB: D1Database;
}

export default {
  async fetch(_req: Request, _env: Env): Promise<Response> {
    return new Response("ok");
  },
  async scheduled(_event: ScheduledController, _env: Env): Promise<void> {
    // Daily fare pull goes here (not implemented in the spike).
  },
} satisfies ExportedHandler<Env>;
