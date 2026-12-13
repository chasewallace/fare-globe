// Coverage gap report from the committed SQLite, no API calls (src/gaps.ts, docs/coverage.md).
//
//   npx tsx scripts/coverage-report.ts [--db data/antipode.sqlite] [--today YYYY-MM-DD]
//
// Prints a markdown summary: countries with a commercial airport by outbound cause (covered, inbound-only,
// source-empty, source-likely, pending, dropped) and, for the covered ones, by return-leg cause.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { commercialCountries, countryStatus, outboundByCountry } from "../src/coverage";
import { loadFares, loadRoutes } from "../src/db";
import { classifyGaps, gapMarkdown, inboundByCountry, summarizeGaps, type GapSummary } from "../src/gaps";
import { createGeo } from "../src/geo";
import { loadHistory } from "../src/history";
import { rejectReason } from "../src/rejects";
import { loadCells, rankCities } from "../src/search";
import { sqliteD1 } from "./lib/sqlite-d1";

const DAY_MS = 86_400_000;
const RETENTION_DAYS = 120;

export async function coverageReport(dbPath: string, now: number): Promise<{ summary: GapSummary; markdown: string }> {
  const d = sqliteD1(dbPath);
  try {
    const geo = createGeo();
    const today = new Date(now).toISOString().slice(0, 10);
    const all = await loadFares(d, today, new Date(now - RETENTION_DAYS * DAY_MS).toISOString());
    const valid = all.filter((f) => !rejectReason(f, geo, now));
    const status = countryStatus(outboundByCountry(valid, geo, today), geo, await loadHistory(d));
    const onGlobe = new Set(Object.keys(geo.countryNames()));
    const countries = [...commercialCountries()].filter((cc) => onGlobe.has(cc)).sort();
    const seen = new Map<string, number>();
    for (const f of valid) for (const c of [f.originCity, f.destCity]) seen.set(c, (seen.get(c) ?? 0) + 1);
    const cells = [...(await loadCells(d, "fill")).values(), ...(await loadCells(d, "return")).values()];
    const gaps = classifyGaps({
      countries, status, inbound: new Set(inboundByCountry(valid, geo, today).keys()), cells, routes: await loadRoutes(d),
      citiesFor: (cc) => rankCities(cc, seen, geo), geo,
    });
    const summary = summarizeGaps(gaps);
    return { summary, markdown: gapMarkdown(summary, geo.countryNames()) };
  } finally {
    d.raw.close();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const get = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const today = get("--today");
  const now = today ? Date.parse(`${today}T12:00:00Z`) : Date.now();
  coverageReport(resolve(root, get("--db") ?? "data/antipode.sqlite"), now).then((r) => process.stdout.write(r.markdown));
}
