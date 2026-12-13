// Minimal D1-compatible wrapper over node:sqlite so src/db.ts runs against a real SQLite engine in tests.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { DB, Stmt } from "../../src/db";

export function sqliteD1(): DB & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync(new URL("../../migrations/0001_init.sql", import.meta.url), "utf8"));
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
