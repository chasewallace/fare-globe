// Been-there overlay (FLAGS.twists): countries listed in ui/data/been-there.json are hatched like the
// countries marked Visited on this device. The file ships empty; Chase fills it in.
import config from "../../data/been-there.json";
import { toIso2 } from "../countries";

/** ISO alpha-2 codes from a config list (alpha-2 or alpha-3 accepted; unknown codes are skipped). */
export function parseBeenThere(list: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    const iso2 = typeof item === "string" ? toIso2(item) : null;
    if (iso2) out.add(iso2);
  }
  return out;
}

const BEEN_THERE = parseBeenThere((config as { visited?: unknown }).visited);

export const beenThereSet = (): Set<string> => new Set(BEEN_THERE);
export const beenThereCount = (): number => BEEN_THERE.size;

/** The overlay's hatch: device-visited plus the config list when the twists flag is on. */
export function withBeenThere(visited: Set<string>, on: boolean, extra: Set<string> = BEEN_THERE): Set<string> {
  if (!on || !extra.size) return visited;
  return new Set([...visited, ...extra]);
}
