// One clock, one order (Audit 1, 2.3; Audit 4 C16 to C22). Used by the export, the trip engine and the UI. Owned by Data.
const DAY = 86_400_000;
/** Up to 3 days old: beats any older price, however cheap the older one is. Dashes start after this (C18). */
export const FRESH_DAYS = 3;
/** Older than this, or undated, is not a price any more: hidden on every screen (C16). */
export const HIDE_DAYS = 7;

/** No readable date = Infinity, never 0: unknown is not "today". */
export function ageMs(seenAt: string | null | undefined, now: number): number {
  const t = Date.parse(seenAt ?? "");
  return Number.isNaN(t) ? Infinity : Math.max(0, now - t);
}
export const ageDays = (seenAt: string | null | undefined, now: number) => Math.floor(ageMs(seenAt, now) / DAY);

/** 0 = fresh, 1 = aging (dashes), 2 = too old to show. */
export function ageTier(seenAt: string | null | undefined, now: number): 0 | 1 | 2 {
  const ms = ageMs(seenAt, now);
  return ms <= FRESH_DAYS * DAY ? 0 : ms <= HIDE_DAYS * DAY ? 1 : 2;
}
export const isShowable = (seenAt: string | null | undefined, now: number) => ageTier(seenAt, now) < 2;

type Priced = { seenAt?: string | null; price: number; fit?: 0 | 1 | 2 };
/** Fresh first, then cheapest, then newest. */
export const freshFirst = (a: Priced, b: Priced, now: number) =>
  ageTier(a.seenAt, now) - ageTier(b.seenAt, now) || a.price - b.price || ageMs(a.seenAt, now) - ageMs(b.seenAt, now);
/** C22: `fit` (0 a trip you'd take, 1 times unknown, 2 long or 2+ stops; absent counts as 1), then freshFirst. */
export const byFitThenFresh = (a: Priced, b: Priced, now: number) => (a.fit ?? 1) - (b.fit ?? 1) || freshFirst(a, b, now);

/** The same order for the build's own fares (`foundAt`, `priceUsd`). Negative: `a` comes first. */
type Seen = { foundAt: string; priceUsd: number; fit?: 0 | 1 | 2 };
export const fareOrder = (a: Seen, b: Seen, now: number) =>
  byFitThenFresh({ seenAt: a.foundAt, price: a.priceUsd, fit: a.fit }, { seenAt: b.foundAt, price: b.priceUsd, fit: b.fit }, now);
/** `a` beats `b` (absent `b`: always). */
export const fareBeats = (a: Seen, b: Seen | undefined, now: number) => !b || fareOrder(a, b, now) < 0;
