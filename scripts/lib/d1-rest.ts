// D1 over Cloudflare's REST API, for the Vercel build (scripts/build-edge.ts). One SQL statement per request,
// values either bound (?) or written as literals (sqlLiteral) so a write can carry many rows in one statement.
// The API token only ever goes in the Authorization header and is cut out of every error message.
export const CF_API = "https://api.cloudflare.com/client/v4";
/** D1 caps one statement at 100,000 bytes; stay well under it. */
export const MAX_SQL = 90_000;

export interface D1RestOptions {
  accountId: string;
  databaseId: string;
  token: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxTries?: number;
}

export interface D1Rest {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** statements sent, for the build's report */
  readonly count: number;
}

export class D1RestError extends Error {}

export function d1Rest(o: D1RestOptions): D1Rest {
  for (const [k, v] of Object.entries({ accountId: o.accountId, databaseId: o.databaseId, token: o.token })) {
    if (!v) throw new D1RestError(`${k} is not set`);
  }
  if (!/^[0-9a-f]{32}$/i.test(o.accountId)) throw new D1RestError("CF_ACCOUNT_ID should be 32 hex characters");
  if (!/^[0-9a-f-]{36}$/i.test(o.databaseId)) throw new D1RestError("CF_D1_DATABASE_ID should be a UUID");
  const fetchImpl = o.fetchImpl ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const url = `${CF_API}/accounts/${o.accountId}/d1/database/${o.databaseId}/query`;
  const redact = (s: string) => s.split(o.token).join("[REDACTED]");
  let count = 0;
  return {
    get count() {
      return count;
    },
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const tries = o.maxTries ?? 4;
      for (let attempt = 1; ; attempt++) {
        count++;
        let res: Response;
        try {
          res = await fetchImpl(url, {
            method: "POST",
            headers: { Authorization: `Bearer ${o.token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ sql, params }),
          });
        } catch (e) {
          if (attempt < tries) {
            await sleep(500 * 2 ** attempt);
            continue;
          }
          throw new D1RestError(redact(`D1 network error: ${(e as Error).message}`));
        }
        if ((res.status === 429 || res.status >= 500) && attempt < tries) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        const text = await res.text();
        let json: any;
        try {
          json = JSON.parse(text);
        } catch {
          throw new D1RestError(redact(`D1 HTTP ${res.status}: ${text.slice(0, 200)}`));
        }
        if (!res.ok || json?.success === false || json?.result?.[0]?.success === false) {
          const msg = (json?.errors ?? []).map((e: any) => e?.message).filter(Boolean).join("; ") || `HTTP ${res.status}`;
          throw new D1RestError(redact(`D1 query failed: ${msg} [${sql.slice(0, 80)}]`));
        }
        return (json?.result?.[0]?.results ?? []) as T[];
      }
    },
  };
}

/** A value as an SQLite literal. Strings are single-quoted with quotes doubled; nothing else is accepted. */
export function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new D1RestError(`cannot write ${v} to D1`);
    return String(v);
  }
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "string") {
    if (v.includes("\u0000")) throw new D1RestError("cannot write a NUL character to D1");
    return `'${v.replace(/'/g, "''")}'`;
  }
  throw new D1RestError(`cannot write a ${typeof v} to D1`);
}

const ident = (name: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new D1RestError(`bad identifier ${name}`);
  return `"${name}"`;
};

/** INSERT OR REPLACE statements for rows, each under MAX_SQL bytes. */
export function insertStatements(table: string, cols: string[], rows: Record<string, unknown>[]): string[] {
  const head = `INSERT OR REPLACE INTO ${ident(table)} (${cols.map(ident).join(", ")}) VALUES `;
  const out: string[] = [];
  let parts: string[] = [];
  let size = head.length;
  for (const r of rows) {
    const tuple = `(${cols.map((c) => sqlLiteral(r[c])).join(", ")})`;
    if (head.length + tuple.length > MAX_SQL) throw new D1RestError(`one ${table} row is over ${MAX_SQL} bytes`);
    if (parts.length && size + tuple.length + 2 > MAX_SQL) {
      out.push(head + parts.join(", "));
      parts = [];
      size = head.length;
    }
    parts.push(tuple);
    size += tuple.length + 2;
  }
  if (parts.length) out.push(head + parts.join(", "));
  return out;
}

/** DELETE statements for the given primary keys (row values), each under MAX_SQL bytes. */
export function deleteStatements(table: string, pk: string[], keys: unknown[][]): string[] {
  const head = `DELETE FROM ${ident(table)} WHERE (${pk.map(ident).join(", ")}) IN (VALUES `;
  const out: string[] = [];
  let parts: string[] = [];
  let size = head.length;
  for (const k of keys) {
    const tuple = `(${k.map(sqlLiteral).join(", ")})`;
    if (parts.length && size + tuple.length + 2 > MAX_SQL) {
      out.push(head + parts.join(", ") + ")");
      parts = [];
      size = head.length;
    }
    parts.push(tuple);
    size += tuple.length + 2;
  }
  if (parts.length) out.push(head + parts.join(", ") + ")");
  return out;
}

/** Split a migration file into statements: `--` comments dropped (outside quotes), then split on `;` outside quotes. */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      cur += ch;
      if (ch === "'") quote = false;
    } else if (ch === "'") {
      quote = true;
      cur += ch;
    } else if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      cur += "\n";
    } else if (ch === ";") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Every row of a table, `pageSize` at a time in rowid order. */
export async function dumpTable(rest: D1Rest, table: string, pageSize = 2000): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await rest.query(`SELECT * FROM ${ident(table)} ORDER BY rowid LIMIT ? OFFSET ?`, [pageSize, offset]);
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export interface DiffResult {
  upserts: number;
  deletes: number;
  statements: string[];
}

/** Rows that are new or changed in `after`, and keys gone from it, as statements against D1. */
export function diffTable(table: string, cols: string[], pk: string[], before: Record<string, unknown>[], after: Record<string, unknown>[]): DiffResult {
  const keyOf = (r: Record<string, unknown>) => JSON.stringify(pk.map((c) => r[c] ?? null));
  const rowOf = (r: Record<string, unknown>) => JSON.stringify(cols.map((c) => r[c] ?? null));
  const old = new Map(before.map((r) => [keyOf(r), rowOf(r)]));
  const changed = after.filter((r) => old.get(keyOf(r)) !== rowOf(r));
  const keep = new Set(after.map(keyOf));
  const gone = before.filter((r) => !keep.has(keyOf(r))).map((r) => pk.map((c) => r[c] ?? null));
  return {
    upserts: changed.length,
    deletes: gone.length,
    statements: [...deleteStatements(table, pk, gone), ...insertStatements(table, cols, changed)],
  };
}
