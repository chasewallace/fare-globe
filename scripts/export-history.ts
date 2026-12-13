// Writes only public/api/history/*.json from the SQLite price_history table, read-only, no network.
// The nightly export (scripts/export-snapshot.ts) writes the same files with the rest of the snapshot;
// this is for refreshing them alone (and for measuring their size).
//
//   npx tsx scripts/export-history.ts [--db data/antipode.sqlite] [--out public/api]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createGeo } from "../src/geo";
import { buildHistoryFiles, hasEnoughHistory, mergeHome, type Obs } from "../src/price-history";

export function readHistory(dbPath: string): Map<string, Obs[]> {
  const raw = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const rows = raw.prepare("SELECT route_key, day, min_price FROM price_history ORDER BY day").all() as { route_key: string; day: string; min_price: number }[];
    const m = new Map<string, Obs[]>();
    for (const r of rows) (m.get(r.route_key) ?? m.set(r.route_key, []).get(r.route_key)!).push({ day: r.day, price: r.min_price });
    return m;
  } finally {
    raw.close();
  }
}

export function writeHistoryFiles(history: Map<string, Obs[]>, outDir: string, now: number) {
  const files = buildHistoryFiles(history, createGeo(), now);
  rmSync(join(outDir, "history"), { recursive: true, force: true });
  let bytes = 0;
  let largest = 0;
  for (const [rel, doc] of files) {
    const file = join(outDir, rel);
    mkdirSync(dirname(file), { recursive: true });
    const text = JSON.stringify(doc) + "\n";
    writeFileSync(file, text);
    bytes += text.length;
    largest = Math.max(largest, text.length);
  }
  const merged = mergeHome(history);
  const dcRoutes = [...merged].filter(([k]) => k.startsWith("DC-"));
  return {
    files: files.size,
    bytes,
    largest,
    routes: merged.size,
    dcRoutes: dcRoutes.length,
    dcRoutesWithPercentile: dcRoutes.filter(([, obs]) => hasEnoughHistory(obs)).length,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const get = (n: string) => (argv.indexOf(n) >= 0 ? argv[argv.indexOf(n) + 1] : undefined);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const db = resolve(root, get("--db") ?? "data/antipode.sqlite");
  const out = resolve(root, get("--out") ?? "public/api");
  console.log(JSON.stringify(writeHistoryFiles(readHistory(db), out, Date.now()), null, 2));
}
