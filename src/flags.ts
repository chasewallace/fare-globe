// Shared feature flags for the backend (export, planner, scripts). Every flag is off by default; a flag that
// is off must leave behaviour exactly as it was before the feature existed.
//
// Override at run time with ANTIPODE_FLAGS, a comma list: "+surfaceRoutes" (or "surfaceRoutes") turns a flag
// on, "-surfaceRoutes" turns it off. Unknown names are ignored. Worker-safe: no fs, and `process` is optional.
//
// Note: a parallel branch (duet/twists) also adds a shared flags file; when both land, merge the two FLAGS
// objects into this one file.

export const FLAGS = {
  /** Real bus / train / ferry routes from data/surface-routes.json replace the "by ground ~N h" estimates. */
  surfaceRoutes: false,
} as const;

export type FlagName = keyof typeof FLAGS;

/** Parse an ANTIPODE_FLAGS-style list into overrides. */
export function parseFlags(spec: string | undefined): Partial<Record<FlagName, boolean>> {
  const out: Partial<Record<FlagName, boolean>> = {};
  for (const raw of (spec ?? "").split(",")) {
    const t = raw.trim();
    if (!t) continue;
    const on = !t.startsWith("-");
    const name = t.replace(/^[+-]/, "") as FlagName;
    if (name in FLAGS) out[name] = on;
  }
  return out;
}

const envSpec = (): string | undefined =>
  typeof process !== "undefined" && process.env ? process.env.ANTIPODE_FLAGS : undefined;

/** Is the flag on? Defaults from FLAGS, then ANTIPODE_FLAGS (or the spec passed in). */
export function flagOn(name: FlagName, spec: string | undefined = envSpec()): boolean {
  return parseFlags(spec)[name] ?? FLAGS[name];
}
