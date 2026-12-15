// Landfall progress on this device: each day's guesses, kept in localStorage. Stats come from them.
import { addDays, ROUNDS, totalOf, type Guess } from "./game";

export const STORE_KEY = "antipode.landfall.v1";

export interface Saved {
  v: 1;
  days: Record<string, Guess[]>;
}

type KV = Pick<Storage, "getItem" | "setItem">;

const empty = (): Saved => ({ v: 1, days: {} });

const isGuess = (g: unknown): g is Guess =>
  !!g && typeof g === "object" && ["lat", "lng", "km", "points"].every((k) => Number.isFinite((g as Record<string, number>)[k]));

export function loadSaved(store: KV | null): Saved {
  try {
    const raw = store?.getItem(STORE_KEY);
    if (!raw) return empty();
    const s = JSON.parse(raw) as Saved;
    if (s?.v !== 1 || typeof s.days !== "object" || !s.days) return empty();
    const days: Record<string, Guess[]> = {};
    for (const [d, gs] of Object.entries(s.days)) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Array.isArray(gs)) days[d] = gs.filter(isGuess).slice(0, ROUNDS);
    return { v: 1, days };
  } catch {
    return empty();
  }
}

export function saveGuesses(store: KV | null, saved: Saved, day: string, guesses: Guess[]): Saved {
  const next: Saved = { v: 1, days: { ...saved.days, [day]: guesses.slice(0, ROUNDS) } };
  try {
    store?.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    /* private mode or full: the game still plays, it just isn't remembered */
  }
  return next;
}

export const isComplete = (gs: Guess[] | undefined) => (gs?.length ?? 0) >= ROUNDS;

export interface Stats {
  played: number;
  /** finished days in a row, ending today, or yesterday when today isn't finished yet */
  streak: number;
  best: number;
  average: number;
}

export function statsOf(saved: Saved, today: string): Stats {
  const done = Object.entries(saved.days).filter(([d, gs]) => d <= today && isComplete(gs));
  const totals = done.map(([, gs]) => totalOf(gs));
  let day = isComplete(saved.days[today]) ? today : addDays(today, -1);
  let streak = 0;
  while (isComplete(saved.days[day])) {
    streak++;
    day = addDays(day, -1);
  }
  return {
    played: done.length,
    streak,
    best: totals.length ? Math.max(...totals) : 0,
    average: totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length) : 0,
  };
}
