// A fake Cloudflare D1 REST API over a SQLite file, for tests and the edge dry run (scripts/edge-dry-run.ts):
// runs each posted statement and answers like the real API, so scripts/build-edge.ts runs with no account.
import { DatabaseSync } from "node:sqlite";
import { d1Rest } from "./d1-rest";

export function fakeD1(path: string) {
  const db = new DatabaseSync(path);
  let statements = 0;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const { sql, params } = JSON.parse(String(init.body));
    statements++;
    try {
      const results = db.prepare(sql).all(...(params ?? []));
      return new Response(JSON.stringify({ success: true, errors: [], result: [{ success: true, results, meta: {} }] }));
    } catch (e) {
      return new Response(JSON.stringify({ success: false, errors: [{ code: 7500, message: (e as Error).message }], result: [] }), { status: 400 });
    }
  }) as unknown as typeof fetch;
  const rest = d1Rest({ accountId: "f".repeat(32), databaseId: "11111111-2222-3333-4444-555555555555", token: "FAKE_cf_token", fetchImpl, sleep: async () => {} });
  return { db, rest, get statements() { return statements; } };
}
