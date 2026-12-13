// Loads public/api/history/CC.json when a country card opens (only with FEATURES.priceHistory on).
// In-memory cache per country; the service worker caches /api/* for offline use. In fixtures mode the
// sample files ui/fixtures/history-CC.json are used.
import type { HistoryFile } from "../../../src/price-history";
import { usingFixtures } from "../api";
import { historyCache as cache } from "./cache";

const pending = new Map<string, Promise<HistoryFile | null>>();
const fixtureFiles = import.meta.glob("../../fixtures/history-*.json");

export function loadHistory(cc: string): Promise<HistoryFile | null> {
  const k = cc.toUpperCase();
  if (cache.has(k)) return Promise.resolve(cache.get(k)!);
  const p =
    pending.get(k) ??
    (async () => {
      try {
        if (usingFixtures()) {
          const loader = fixtureFiles[`../../fixtures/history-${k}.json`];
          return loader ? ((await loader()) as { default: HistoryFile }).default : null;
        }
        const res = await fetch(`/api/history/${encodeURIComponent(k)}.json`, { headers: { accept: "application/json" } });
        if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return null;
        return (await res.json()) as HistoryFile;
      } catch {
        return null; // offline with nothing cached: the card shows no history block
      }
    })();
  pending.set(k, p);
  return p.then((f) => {
    cache.set(k, f);
    pending.delete(k);
    return f;
  });
}
