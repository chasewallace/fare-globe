// Loaded history files per country (filled by load.ts). Kept apart from load.ts so views can read it
// without importing the network code.
import type { HistoryFile } from "../../../src/price-history";

export const historyCache = new Map<string, HistoryFile | null>();

/** Loaded file, null when the country has none, undefined while not loaded yet. */
export const historyFor = (cc: string): HistoryFile | null | undefined => historyCache.get(cc.toUpperCase());
