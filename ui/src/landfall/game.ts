// Landfall, the daily geography game (FLAGS.landfall). Pure rules: which five rounds a day gets, scoring,
// the antipode of a point and the share text. Everything here is deterministic for a date, so every device
// gets the same puzzle on the same day (America/New_York calendar day).
//
// A day is four "Where is <city>?" rounds (one easy, two medium, one hard) and an antipode round: tap the
// point exactly opposite a city. A guess scores 0-1000 by how far it lands from the answer.
import data from "../../data/landfall-cities.json";
import { haversineKm } from "../antipode";

export interface City {
  code: string;
  name: string;
  cc: string;
  lat: number;
  lng: number;
  /** 1 = everyone knows it, 3 = a real test */
  tier: 1 | 2 | 3;
}

export type Round = { kind: "city"; city: City } | { kind: "antipode"; city: City; target: { lat: number; lng: number } };

export interface Puzzle {
  date: string;
  /** #1 on LAUNCH_DAY */
  number: number;
  rounds: Round[];
}

export interface Guess {
  lat: number;
  lng: number;
  km: number;
  points: number;
}

type Row = [string, string, string, number, number, number];
export const CITIES: City[] = (data.cities as Row[]).map(([code, name, cc, lat, lng, tier]) => ({ code, name, cc, lat, lng, tier: tier as 1 | 2 | 3 }));

export const LAUNCH_DAY = "2026-12-14";
export const ROUNDS = 5;
export const MAX_POINTS = 1000;
/** Points fall off with distance: 1000 on the spot, ~720 at 500 km, ~370 at 1,500 km, ~40 at 5,000 km. */
export const FALLOFF_KM = 1500;
/** Picks in one day are at least this far apart, so two rounds never sit side by side. */
const MIN_SPREAD_KM = 1500;
/** Tier of each round, in order; the last is the antipode round. */
const PLAN: (1 | 2 | 3)[] = [1, 2, 2, 3];
const ANTIPODE_TIERS = new Set([1, 2]);

const DAY_MS = 86_400_000;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);

/** Today's calendar day in Washington, YYYY-MM-DD. */
export function todayInDC(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

export function addDays(day: string, n: number): string {
  return new Date((dayNum(day) + n) * DAY_MS).toISOString().slice(0, 10);
}

export const puzzleNumber = (date: string) => dayNum(date) - dayNum(LAUNCH_DAY) + 1;

/** FNV-1a: a stable 32-bit seed from a string. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small, fast, good enough for picking cities. Returns floats in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The point on the other side of the Earth. */
export function antipodeOf(lat: number, lng: number): { lat: number; lng: number } {
  return { lat: -lat, lng: lng > 0 ? lng - 180 : lng + 180 };
}

export const kmBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversineKm(a.lat, a.lng, b.lat, b.lng);

export function pointsFor(km: number): number {
  if (!Number.isFinite(km) || km < 0) return 0;
  return Math.round(MAX_POINTS * Math.exp(-km / FALLOFF_KM));
}

/** One square per round for the share text and the summary. */
export const TILES = ["🟩", "🟨", "🟧", "🟥"] as const;
/** 0 = within 300 km, 1 = within 1,000 km, 2 = within 3,000 km, 3 = farther. */
export function tileIndex(km: number): number {
  return km < 300 ? 0 : km < 1000 ? 1 : km < 3000 ? 2 : 3;
}
export const tileFor = (km: number): string => TILES[tileIndex(km)];

/** The day's five rounds. Locate rounds skip US cities (too easy from DC) and never repeat a country. */
export function puzzleFor(date: string, cities: City[] = CITIES): Puzzle {
  const rand = rng(hash32(`landfall|${date}`));
  const picked: City[] = [];
  const ok = (c: City, strict: boolean) =>
    !picked.some((p) => p.code === c.code || p.cc === c.cc) && (!strict || picked.every((p) => kmBetween(p, c) >= MIN_SPREAD_KM));
  const pick = (pool: City[]): City => {
    for (let i = 0; i < 400; i++) {
      const c = pool[Math.floor(rand() * pool.length)];
      if (ok(c, i < 300)) return c;
    }
    return pool.find((c) => ok(c, false)) ?? pool[0];
  };
  const rounds: Round[] = [];
  for (const tier of PLAN) {
    const c = pick(cities.filter((x) => x.tier === tier && x.cc !== "US"));
    picked.push(c);
    rounds.push({ kind: "city", city: c });
  }
  const a = pick(cities.filter((x) => ANTIPODE_TIERS.has(x.tier)));
  rounds.push({ kind: "antipode", city: a, target: antipodeOf(a.lat, a.lng) });
  return { date, number: puzzleNumber(date), rounds };
}

/** Where a round's answer is: the city, or the point opposite it. */
export const answerOf = (r: Round) => (r.kind === "city" ? { lat: r.city.lat, lng: r.city.lng } : r.target);

export function scoreGuess(r: Round, at: { lat: number; lng: number }): Guess {
  const km = kmBetween(at, answerOf(r));
  return { lat: at.lat, lng: at.lng, km, points: pointsFor(km) };
}

export const totalOf = (guesses: Guess[]) => guesses.reduce((s, g) => s + g.points, 0);

/** The nearest city in the atlas to a point (for "opposite Madrid: 400 km from Auckland"). */
export function nearestCity(at: { lat: number; lng: number }, cities: City[] = CITIES): { city: City; km: number } {
  let best = { city: cities[0], km: Infinity };
  for (const c of cities) {
    const km = kmBetween(at, c);
    if (km < best.km) best = { city: c, km };
  }
  return best;
}

export const formatKm = (km: number) => `${Math.round(km).toLocaleString("en-US")} km`;

const SHORT_DAY = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "Landfall #3 · Dec 16 · 3,412/5,000" then the squares, the antipode round last after a globe. */
export function shareText(p: Puzzle, guesses: Guess[]): string {
  const tiles = guesses.map((g, i) => (p.rounds[i]?.kind === "antipode" ? `🌏${tileFor(g.km)}` : tileFor(g.km)));
  const head = `Landfall #${p.number} · ${SHORT_DAY(p.date)} · ${totalOf(guesses).toLocaleString("en-US")}/${(ROUNDS * MAX_POINTS).toLocaleString("en-US")}`;
  return `${head}\n${tiles.slice(0, -1).join("")} ${tiles.slice(-1).join("")}`.trimEnd();
}
