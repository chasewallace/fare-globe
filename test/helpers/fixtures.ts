// Spike/probe responses on disk (spike-output/, gitignored) used as fixtures. Tests that need them
// are skipped when the directory is missing, e.g. on a fresh clone.
import { existsSync, readFileSync } from "node:fs";

const root = new URL("../../spike-output/", import.meta.url);
export const hasProbeFixtures = existsSync(new URL("probe/b3.json", root)) && existsSync(new URL("probe/c1.json", root));
export const hasSpikeFixtures = existsSync(new URL("raw/outbound_WAS_2027-01_ow.json", root));

/** Saved probe response body (spike-output/probe/<id>.json). */
export function probeBody(id: string): any {
  return JSON.parse(readFileSync(new URL(`probe/${id}.json`, root), "utf8")).body;
}

/** Rows from a spike raw file (spike-output/raw/<name>.json; payload = pages). */
export function spikeRows(name: string): any[] {
  const j = JSON.parse(readFileSync(new URL(`raw/${name}.json`, root), "utf8"));
  return (j.payload as any[]).flatMap((p) => (Array.isArray(p?.data) ? p.data : []));
}

/** Probe saved-at time, so ages in fixture tests are measured from when the data was pulled. */
export function probeSavedAt(id: string): string {
  return JSON.parse(readFileSync(new URL(`probe/${id}.json`, root), "utf8")).savedAt;
}
