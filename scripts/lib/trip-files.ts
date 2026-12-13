// Saved trips are trips/<id>.json on main (docs/trip-builder-spec.md §6.1), committed by Chase through
// GitHub's own new-file page. Bad files are skipped and reported, never fatal.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TripSpec } from "../../src/tripbuilder/types";
import { validateSpec } from "../../src/tripbuilder/watch";

export interface TripFiles {
  specs: TripSpec[];
  bad: { file: string; error: string }[];
}

export function loadTripSpecs(dir: string): TripFiles {
  const out: TripFiles = { specs: [], bad: [] };
  if (!existsSync(dir)) return out;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (e) {
      out.bad.push({ file, error: `not valid JSON (${(e as Error).message.split("\n")[0]})` });
      continue;
    }
    const v = validateSpec(raw, file);
    if ("error" in v) out.bad.push({ file, error: v.error });
    else out.specs.push(v.spec);
  }
  return out;
}
