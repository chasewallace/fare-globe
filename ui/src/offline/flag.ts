// The `offline` feature flag (FLAGS.offline in ../views.ts, off by default).
// A home-screen app always starts at "/" with no address bar, so ?flags=offline (or ?flags=-offline) is
// remembered on this device. A build can also switch it on with VITE_OFFLINE=1 (e.g. a Vercel preview),
// which is the easiest way to try it as an installed iPhone app: iOS keeps a home-screen app's storage
// apart from Safari's, so a choice made in a Safari tab may not carry over.

export const OFFLINE_FLAG_KEY = "antipode.flag.offline";

type Store = Pick<Storage, "getItem" | "setItem">;

/** The flag's value from the URL (`?flags=offline` / `?flags=-offline`), or null when the URL doesn't name it. */
export function offlineFromUrl(search: string): boolean | null {
  let out: boolean | null = null;
  for (const f of (new URLSearchParams(search).get("flags") ?? "").split(",")) {
    if (f.replace(/^[-+ ]/, "") === "offline") out = !f.startsWith("-");
  }
  return out;
}

/** URL beats the remembered choice, which beats the default. A URL choice is remembered. */
export function resolveOfflineFlag(search: string, store: Store | null, fallback: boolean): boolean {
  const fromUrl = offlineFromUrl(search);
  if (fromUrl !== null) {
    try {
      store?.setItem(OFFLINE_FLAG_KEY, fromUrl ? "1" : "0");
    } catch {
      /* private mode or storage full: the choice lasts for this page only */
    }
    return fromUrl;
  }
  let saved: string | null = null;
  try {
    saved = store?.getItem(OFFLINE_FLAG_KEY) ?? null;
  } catch {
    /* ignore */
  }
  if (saved === "1") return true;
  if (saved === "0") return false;
  return fallback;
}
