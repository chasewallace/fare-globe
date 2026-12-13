// Fuzzy "countries per dollar" score. main had no score when the leaderboard was built, so this is the
// proposed formula, kept in one place so the leaderboard imports it instead of copying it:
//
//   S = (100 / price) x (1 + 0.15 x (countries - 1)) x (km / 5000)^0.25
//
// Money dominates: halving the price doubles S, a second country adds 15%, and distance only bends the
// result (going 4x farther adds ~41%). If main grows its own score, swap the import in rank.ts.

export const SCORE = {
  /** $ scale: S = 100 / price for a one-country trip at the reference distance */
  perDollar: 100,
  /** bonus per extra country */
  countryBonus: 0.15,
  /** reference distance in km, where the distance factor is 1 */
  refKm: 5000,
  /** distance exponent */
  kmExponent: 0.25,
} as const;

export interface ScoreInput {
  /** total trip price in USD */
  price: number;
  /** distinct destination countries, not counting the US */
  countries: number;
  /** great-circle km from DC to the farthest stop */
  km: number;
}

/** The fuzzy score, or null when an input makes no sense (no price, no country, no distance). */
export function fuzzyScore({ price, countries, km }: ScoreInput): number | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  if (!Number.isFinite(countries) || countries < 1) return null;
  if (!Number.isFinite(km) || km <= 0) return null;
  return (SCORE.perDollar / price) * (1 + SCORE.countryBonus * (countries - 1)) * (km / SCORE.refKm) ** SCORE.kmExponent;
}
