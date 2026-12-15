// Writes only the trip builder's leg files (public/api/legs/, docs/trip-builder-spec.md §5.1) from the
// committed SQLite, with no Travelpayouts calls. The nightly export writes the same files when TRIPS.enabled;
// this is for refreshing them without a pull (e.g. while the nightly is paused).
//   npx tsx scripts/export-legs.ts [--db data/antipode.sqlite] [--out public/api] [--today YYYY-MM-DD]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadFares } from "../src/db";
import { createGeo } from "../src/geo";
import { buildLegFiles } from "../src/tripbuilder/legs-export";
import { LEG_RETENTION_DAYS } from "../src/tripbuilder/legs";
import { sqliteD1 } from "./lib/sqlite-d1";

const arg = (name: string, dflt: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const db = sqliteD1(arg("db", "data/antipode.sqlite"));
const out = arg("out", "public/api");
const today = arg("today", new Date().toISOString().slice(0, 10));
const now = Date.parse(`${today}T12:00:00Z`);
const fares = await loadFares(db, today, new Date(now - LEG_RETENTION_DAYS * 86_400_000).toISOString());
const files = buildLegFiles(fares, createGeo(), now);
rmSync(join(out, "legs"), { recursive: true, force: true });
for (const [rel, doc] of files) {
  const f = join(out, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(doc) + "\n");
}
console.log(`export-legs: ${fares.length} fares -> ${files.size} files in ${join(out, "legs")}`);
db.raw.close();
