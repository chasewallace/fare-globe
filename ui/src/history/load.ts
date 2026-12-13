// Loads public/api/history/CC.json when a country card opens (only with FEATURES.priceHistory on).
// In-memory cache per country; the service worker caches /api/* for offline use. There is no sample
// history: only real observed prices are shown, so fixtures mode gets no history block.
import type { HistoryFile } from "../../../src/price-history";
import { usingFixtures } from "../api";
import { historyCache as cache } from "./cache";

const pending = new Map<string, Promise<HistoryFile | null>>();

export function loadHistory(cc: string): Promise<HistoryFile | null> {
  const k = cc.toUpperCase();
  if (cache.has(k)) return Promise.resolve(cache.get(k)!);
  const p =
    pending.get(k) ??
    (async () => {
      try {
        if (usingFixtures()) return null; // sample fares have no real history behind them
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
