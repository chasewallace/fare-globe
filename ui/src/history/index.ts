// Price history per route (Antipode task 8), behind FEATURES.priceHistory (src/flags.ts), off by default.
// views.ts imports this barrel; the network loader (load.ts) is imported by main.ts only.
export { historyModel, fareRouteKey, type HistoryModel } from "./model";
export { priceHistoryHtml } from "./view";
export { historyFor } from "./cache";
