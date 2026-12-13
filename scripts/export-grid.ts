// Offline writer for the date grid files alone (public/api/grid/CC.json, src/date-grid.ts), from the committed
// SQLite snapshot. No API calls, no token, and the rest of public/api is left as it is. The nightly export
// (scripts/export-snapshot.ts) writes the same files with everything else; this script exists so the grid can
// be rebuilt without re-running the whole export.
//
//   npx tsx scripts/export-grid.ts [--db data/antipode.sqlite] [--out public/api] [--now 2026-12-13T13:37:38Z]
//   (--now defaults to the generatedAt of <out>/globe.json, so the grid matches the snapshot it sits beside)
//
// Works on a temporary copy of the database, so the committed file is never touched.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { outboundByCountry } from "../src/coverage";
import { buildGridFiles, type GridFile } from "../src/date-grid";
import { loadFares } from "../src/db";
import { createGeo } from "../src/geo";
import { indexLegs } from "../src/join";
import { rejectReason } from "../src/rejects";
import { sqliteD1 } from "./lib/sqlite-d1";
import { RETENTION_DAYS } from "./export-snapshot";

const DAY_MS = 86_400_000;

export interface GridReport {
  countries: number;
  cells: number;
  bytes: number;
  largestBytes: number;
  files: Map<string, GridFile>;
}

export async function exportGrid(dbPath: string, outDir: string, now: number, write = true): Promise<GridReport> {
  const tmp = mkdtempSync(join(tmpdir(), "grid-"));
  try {
    const copy = join(tmp, "snapshot.sqlite");
    copyFileSync(dbPath, copy);
    const d = sqliteD1(copy);
    const geo = createGeo();
    const today = new Date(now).toISOString().slice(0, 10);
    const fares = (await loadFares(d, today, new Date(now - RETENTION_DAYS * DAY_MS).toISOString())).filter((f) => !rejectReason(f, geo, now));
    d.raw.close();
    const files = buildGridFiles(outboundByCountry(fares, geo, today), geo, new Date(now).toISOString(), indexLegs(fares, now));
    const report: GridReport = { countries: files.size, cells: 0, bytes: 0, largestBytes: 0, files };
    if (write) {
      rmSync(join(outDir, "grid"), { recursive: true, force: true });
      mkdirSync(join(outDir, "grid"), { recursive: true });
    }
    for (const [cc, doc] of files) {
      const text = JSON.stringify(doc) + "\n";
      report.cells += doc.cells.length;
      report.bytes += text.length;
      report.largestBytes = Math.max(report.largestBytes, text.length);
      if (write) writeFileSync(join(outDir, "grid", `${cc}.json`), text);
    }
    return report;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const dbPath = arg("--db") ?? "data/antipode.sqlite";
  const outDir = arg("--out") ?? "public/api";
  const globe = join(outDir, "globe.json");
  const snapshotAt = existsSync(globe) ? (JSON.parse(readFileSync(globe, "utf8")) as { generatedAt?: string }).generatedAt : undefined;
  const now = Date.parse(arg("--now") ?? snapshotAt ?? new Date().toISOString());
  const r = await exportGrid(dbPath, outDir, now);
  console.log(`grid: ${r.countries} countries, ${r.cells} cells, ${(r.bytes / 1024).toFixed(1)} KB total, largest ${(r.largestBytes / 1024).toFixed(1)} KB`);
}
