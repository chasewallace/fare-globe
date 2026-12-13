// D1-compatible wrapper over node:sqlite, so src/db.ts and src/pipeline.ts run unchanged in Node
// (tests use ":memory:", the nightly export uses data/antipode.sqlite). Applies every migrations/*.sql
// in order; each migration is idempotent (CREATE ... IF NOT EXISTS), and applied names are recorded.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { DB, Stmt } from "../../src/db";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);

export function migrate(raw: DatabaseSync): string[] {
  raw.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set((raw.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name));
  const applied: string[] = [];
  for (const name of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    raw.exec(readFileSync(new URL(name, MIGRATIONS), "utf8"));
    raw.prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)").run(name, new Date().toISOString());
    applied.push(name);
  }
  return applied;
}

export function sqliteD1(path = ":memory:"): DB & { raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  migrate(raw);
  const prepare = (sql: string): Stmt => {
    let args: unknown[] = [];
    const stmt: Stmt = {
      bind: (...values) => ((args = values), stmt),
      run: async () => raw.prepare(sql).run(...(args as any[])),
      all: async <T>() => ({ results: raw.prepare(sql).all(...(args as any[])) as T[] }),
      first: async <T>() => ((raw.prepare(sql).get(...(args as any[])) as T) ?? null),
    };
    return stmt;
  };
  return {
    raw,
    prepare,
    batch: async (stmts) => {
      raw.exec("BEGIN");
      try {
        for (const s of stmts) await s.run();
        raw.exec("COMMIT");
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
