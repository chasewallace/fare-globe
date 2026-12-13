// Shared feature flags for features that are built but not switched on yet. Read by the UI (and by the
// backend where a feature needs it). Each one defaults to off; a URL can switch one on for a session with
// ?flags=+name (or off with ?flags=-name), the same syntax as the UI's FLAGS in ui/src/views.ts.
//
// Other in-flight branches may add their own entries here: keep one line per flag, alphabetical.
export const FEATURES = {
  /** Price history per route on the country card: a sparkline and a "how good is this price" percentile. */
  priceHistory: false,
};

export type FeatureName = keyof typeof FEATURES;

/** Apply a ?flags= value ("+a,-b,c") to a flag object; unknown names are ignored. */
export function applyFlagParam<T extends Record<string, boolean>>(param: string | null, flags: T): T {
  for (const raw of (param ?? "").split(",")) {
    const name = raw.trim().replace(/^[-+]/, "");
    if (name && Object.prototype.hasOwnProperty.call(flags, name)) (flags as Record<string, boolean>)[name] = !raw.trim().startsWith("-");
  }
  return flags;
}
