// The one feature-flag list for Antipode, read by the UI (and by the backend where a feature needs it).
// The v1 entries (visited ... ladder) shipped on and stay on (chains, positioning and stitched went with
// complete-trip pricing, PR #24, since they only ever showed estimates). Dec 14: leaderboard, twists, dateGrid,
// monthPicker and liveCheck are finished and work on the current snapshot, so they ship on too. Dec 15: usStates,
// antipodeProgress, priceHistory and offline ship on too (Chase, after his first iPhone look).
// A URL switches one for a session with ?flags=+name or ?flags=-name (bare name = on).
// Keep one line per flag with a comment saying where the feature lives.
export const FLAGS = {
  // v1 additions; each can be switched off without breaking the rest (?flags=-visa,-chains ...)
  visited: true,
  visa: true,
  bestMonths: true,
  layovers: true,
  deals: true,
  ladder: true,
  // off by default; turn on with ?flags=leaderboard (ui/src/leaderboard/)
  leaderboard: true,
  // Offline home-screen app: saved snapshot + freshness badge (ui/src/offline/). On since Dec 15;
  // ?flags=-offline turns it off and is remembered on the device. Fresh data always wins: the service worker
  // goes to the network first for /api/* and pages, and falls back to the saved copy only when that fails.
  offline: true,
  // Backlog twists (ui/src/twists): been-there overlay, surprise me, weekend escapes. Off by default; ?flags=twists
  twists: true,
  // Price history per route on the country card: sparkline + "how good is this price" percentile
  // (ui/src/history/). On since Dec 15; it rates a price only once enough days are stored, and until then
  // shows only the days actually seen. ?flags=-priceHistory hides it.
  priceHistory: true,
  // Antipode progress (ui/src/progress/): closest complete round trip, km-to-go meter, best-so-far record.
  // On since Dec 15; ?flags=-antipodeProgress hides it.
  antipodeProgress: true,
  // US states as tappable regions with domestic DC round-trip fares (ui/src/states.ts). On since Dec 15;
  // ?flags=-usStates hides them.
  usStates: true,
  // Trip builder (docs/trip-builder-spec.md §9): "Plan a trip" and "Trips" on home. On since Dec 14;
  // ?flags=-tripBuilder hides it. Its backend switch is TRIPS.enabled in src/config.ts, also on.
  tripBuilder: true,
  // Cheapest-dates grid on the country card (ui/src/date-grid): DC round trips by depart x return date.
  // Off by default; ?flags=dateGrid
  dateGrid: true,
  // Rare finds (PR #14): the "Rare find" / "Unverified" tags and the pinned rare-find row in the UI. Off by
  // default; ?flags=rareFind. Its backend switch is the ALERTS_ENABLED repository variable (nightly ntfy pushes), off unless "true".
  rareFind: false,
  // Anywhere by month (ui/src/when.ts): month chips on the Anywhere list set a whole-month date filter, with the
  // number of countries that have a complete trip that month. Off by default; ?flags=monthPicker
  monthPicker: true,
  // Live check on every list row (ui/src/when.ts): the fare's age and a "Check live" link that opens a new live
  // search for the same trip and dates. Off by default; ?flags=liveCheck
  liveCheck: true,
  // Verify live (ui/src/verify-live.ts, api/verify.ts): a "Verify live" button on the trip card runs one live
  // Google Flights search through Chase's free SerpApi key and shows the confirmed price and time, or that the
  // trip is gone. Needs SERPAPI_KEY and VERIFY_PASSCODE set in Vercel and the passcode on the device
  // (docs/verify-live.md); without them only "Check live" shows. Off by default; ?flags=verifyLive
  verifyLive: false,
  // Trip postcard (ui/src/postcard/): "Share as postcard" on a country card makes a 1080x1350 picture of the
  // fare (globe with the route, city, whole-trip price, dates, seen-when) for the share sheet. On by default.
  postcard: true,
  // Budget dial (ui/src/budget/): a price slider over a histogram on the Anywhere and Dates lists; countries
  // over it fade on the globe and drop off the list. On by default; ?flags=-budget hides it.
  budget: true,
  // Days-off planner (ui/src/daysoff/): every stored whole trip ranked by the vacation days it costs (weekends
  // and federal holidays free), with a holiday long-weekend list. On by default; ?flags=-daysOff hides it.
  daysOff: true,
  // Landfall, the daily geography game (ui/src/landfall/): four cities and an antipode round a day, tapped on
  // the globe. Entry chip on the Anywhere list, or #/landfall. On by default; ?flags=-landfall hides it.
  landfall: true,
};

export type FeatureName = keyof typeof FLAGS;

/** Apply a ?flags= value ("+a,-b,c") to a flag object; unknown names are ignored. */
export function applyFlagParam<T extends Record<string, boolean>>(param: string | null, flags: T): T {
  for (const raw of (param ?? "").split(",")) {
    const name = raw.trim().replace(/^[-+]/, "");
    if (name && Object.prototype.hasOwnProperty.call(flags, name)) (flags as Record<string, boolean>)[name] = !raw.trim().startsWith("-");
  }
  return flags;
}
