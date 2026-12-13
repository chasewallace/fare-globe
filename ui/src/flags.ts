// Shared feature flags. Each flag can be switched per visit with ?flags=name,-other (main.ts), so an
// unfinished feature ships dark: off here by default, on with ?flags=name.
// Other branches (duet/twists, duet/price-history, duet/surface-routes) may add this file or a flag of
// their own too; on merge, keep one FLAGS object here with every flag.
export const FLAGS = {
  // v1 additions; each can be switched off without breaking the rest (?flags=-visa,-chains ...)
  visited: true,
  visa: true,
  bestMonths: true,
  layovers: true,
  chains: true,
  positioning: true,
  deals: true,
  stitched: true,
  ladder: true,
  // Antipode progress (ui/src/progress/): closest complete round trip, km-to-go meter, best-so-far record.
  antipodeProgress: false,
};
