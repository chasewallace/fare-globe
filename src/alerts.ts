// Rare-find alerts (pure, no I/O). Off unless the ALERTS_ENABLED flag is "true" (scripts/alerts.ts).
// What can alert: a real observed DC round trip to an international destination (no estimates, stitched
// totals, half-round-trip sums or guessed ground legs, ever: Chase, 2026-12-13), first seen tonight, judged
// against earlier observations of the same route in the same departure month. An observation is one
// distinct cached fare at one price, counted once on the night it was first seen, so a cached fare that
// comes back night after night is neither "new" again nor counted again in the history.
// A fare is a rare find only when every gate in ALERT_CONFIG holds; the bar is meant to trip once every few
// months, not weekly. Each find pings at detection, +3h and +8h (at most
// maxPingsPerDay), and its pending pings are cancelled as soon as a snapshot no longer has the fare.
// Delivery (ntfy) is src/ntfy.ts; the nightly runner is scripts/alerts.ts; the backtest is
// scripts/backtest-alerts.ts. Every threshold lives in ALERT_CONFIG.
import { DOMESTIC_COUNTRIES, HOME_CITIES } from "./config";
import type { Geo } from "./geo";
import type { Fare } from "./types";

export interface AlertConfig {
  /** History the route-month needs before it can alert at all (distinct observations first seen before today). */
  minObservations: number;
  minSpanDays: number;
  /** Window for the route's "usual" price (median) and for the robust z-score. */
  medianWindowDays: number;
  /** Price must be at most this fraction of the window median (0.45 = 55%+ off). */
  maxFractionOfMedian: number;
  /** Price must be at least this far below the lowest price the cache has ever shown for the route. */
  minBelowAllTimeMin: number;
  /** Robust z-score of log(price) against the window's median and MAD must be at or below this. */
  maxRobustZ: number;
  /** The fare must have been seen (found_at) within this many days. */
  maxSeenDaysAgo: number;
  /** Ping times after detection, in hours. */
  pingOffsetsHours: readonly number[];
  /** Most pings for one find in one day. */
  maxPingsPerDay: number;
  /** An open find counts as still present while a fare on the same route and dates is at most this much dearer. */
  presentTolerance: number;
  /** While a find is open, the same route only alerts again when it drops at least this much further. */
  refindDrop: number;
  /** Safety valve: more finds than this in one run is more likely bad data; only the strongest ones ping. */
  maxFindsPerRun: number;
}

export const ALERT_CONFIG: AlertConfig = {
  minObservations: 10,
  minSpanDays: 21,
  medianWindowDays: 60,
  maxFractionOfMedian: 0.45,
  minBelowAllTimeMin: 0.15,
  maxRobustZ: -4,
  maxSeenDaysAgo: 3,
  pingOffsetsHours: [0, 3, 8],
  maxPingsPerDay: 3,
  presentTolerance: 0.05,
  refindDrop: 0.05,
  maxFindsPerRun: 5,
};

export const GATE_NAMES = ["history", "belowMedian", "belowAllTimeMin", "robustZ", "fresh", "realFare"] as const;
export type GateName = (typeof GATE_NAMES)[number];

export interface Observation {
  day: string; // YYYY-MM-DD
  price: number;
}

/**
 * One price that could alert: the cheapest fare first seen tonight in one route-month (alertGroupKey).
 * Once complete-trip totals land, two real one-ways that return to DC can be a candidate too (Chase
 * confirmed they count): price = the sum of the two fares, with its own group key and history. A trip with
 * any estimated, stitched, unpriced or guessed leg (bus, ferry) is never built as a candidate at all.
 */
export interface Candidate {
  /** Route + trip type + departure month, e.g. WAS-LIS-rt-2027-02 (history is compared within it). */
  routeKey: string;
  price: number;
  /** When the price was last seen (ISO). */
  seenAt: string;
  /** True only when the price is built entirely from real observed fares. Anything else never alerts. */
  real: boolean;
  originCity: string;
  destCity: string;
  departDate: string;
  returnDate: string | null;
  /** Aviasales path (starts with "/") when the cache has one. */
  link?: string;
}

export interface GateResult {
  pass: Record<GateName, boolean>;
  all: boolean;
  observations: number;
  spanDays: number;
  median: number;
  allTimeMin: number;
  z: number;
}

const DAY = 86_400_000;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Robust z-score of log(price): (log p - median) / (1.4826 * MAD) over the log prices. */
export function robustZ(price: number, prices: number[]): number {
  const logs = prices.filter((p) => p > 0).map(Math.log);
  if (!logs.length || !(price > 0)) return NaN;
  const m = median(logs);
  const mad = median(logs.map((x) => Math.abs(x - m)));
  const d = Math.log(price) - m;
  if (mad === 0) return d < 0 ? -Infinity : d > 0 ? Infinity : 0;
  return d / (1.4826 * mad);
}

/**
 * Every gate for one candidate. `history` is the route-month's observations (each distinct fare on the night
 * it was first seen); only days strictly before the day of `now` count, so tonight's own fares never lower
 * the bar they are measured against.
 */
export function evaluateGates(history: Observation[], c: Pick<Candidate, "price" | "seenAt" | "real">, now: number, cfg: AlertConfig = ALERT_CONFIG): GateResult {
  const today = new Date(now).toISOString().slice(0, 10);
  const prior = history.filter((o) => o.day < today && Number.isFinite(o.price) && o.price > 0 && Number.isFinite(dayMs(o.day)));
  const days = prior.map((o) => dayMs(o.day));
  const spanDays = days.length ? (Math.max(...days) - Math.min(...days)) / DAY : 0;
  const window = prior.filter((o) => dayMs(today) - dayMs(o.day) <= cfg.medianWindowDays * DAY).map((o) => o.price);
  const med = median(window);
  const allTimeMin = prior.length ? Math.min(...prior.map((o) => o.price)) : NaN;
  const z = robustZ(c.price, window);
  const seenDaysAgo = (now - Date.parse(c.seenAt)) / DAY;
  const pass: Record<GateName, boolean> = {
    history: prior.length >= cfg.minObservations && spanDays >= cfg.minSpanDays,
    belowMedian: Number.isFinite(med) && c.price <= cfg.maxFractionOfMedian * med,
    belowAllTimeMin: Number.isFinite(allTimeMin) && c.price <= (1 - cfg.minBelowAllTimeMin) * allTimeMin,
    robustZ: !Number.isNaN(z) && z <= cfg.maxRobustZ,
    fresh: Number.isFinite(seenDaysAgo) && seenDaysAgo <= cfg.maxSeenDaysAgo,
    realFare: c.real === true,
  };
  return { pass, all: GATE_NAMES.every((g) => pass[g]), observations: prior.length, spanDays, median: med, allTimeMin, z };
}

/** A DC round trip to an international destination: the only fares that can alert today. */
export function isAlertable(f: Fare, geo: Pick<Geo, "city">): boolean {
  if (f.returnDate === null || !HOME_CITIES.has(f.originCity)) return false;
  const to = geo.city(f.destAirport ?? f.destCity);
  return !!to && !HOME_CITIES.has(f.destCity) && !DOMESTIC_COUNTRIES.has(to.country);
}

/** History group: route, trip type and departure month, so a fare is only compared with like fares. */
export const alertGroupKey = (f: Pick<Fare, "originCity" | "destCity" | "returnDate" | "departDate">) =>
  `${f.originCity}-${f.destCity}-${f.returnDate === null ? "ow" : "rt"}-${f.departDate.slice(0, 7)}`;

/** One distinct observation: the fare row's identity (the fares table key) plus its price. */
export const observationId = (f: Fare) =>
  [f.originCity, f.destCity, f.departDate, f.returnDate ?? "", f.airline, f.stops, f.market, f.priceUsd.toFixed(2)].join("|");

/** Cheapest fresh fare per route-month among tonight's new observations (alertable, reject-filtered). */
export function candidatesFromFares(fares: Fare[], now: number, cfg: AlertConfig = ALERT_CONFIG): Candidate[] {
  const best = new Map<string, Fare>();
  for (const f of fares) {
    if ((now - Date.parse(f.foundAt)) / DAY > cfg.maxSeenDaysAgo) continue;
    const k = alertGroupKey(f);
    const cur = best.get(k);
    if (!cur || f.priceUsd < cur.priceUsd || (f.priceUsd === cur.priceUsd && f.foundAt > cur.foundAt)) best.set(k, f);
  }
  return [...best].map(([routeKey, f]) => ({
    routeKey, price: f.priceUsd, seenAt: f.foundAt, real: true,
    originCity: f.originCity, destCity: f.destCity, departDate: f.departDate, returnDate: f.returnDate,
    link: f.link && f.link.startsWith("/") ? f.link : undefined,
  }));
}

export interface Ping {
  /** ntfy sequence id: unique per ping, so a pending one can be cancelled. [-_A-Za-z0-9], <= 64 chars. */
  seq: string;
  /** When it is due (ISO). */
  at: string;
  /** Hours after detection (0 = sent now, else ntfy delayed delivery). */
  delayHours: number;
}

export interface AlertFind {
  id: string;
  routeKey: string;
  price: number;
  detectedAt: string;
  originCity: string;
  destCity: string;
  departDate: string;
  returnDate: string | null;
  link?: string;
  pings: Ping[];
  median: number;
  allTimeMin: number;
  z: number;
}

/** The escalation schedule for a find: detection, +3h, +8h, capped at maxPingsPerDay. */
export function pingSchedule(findId: string, detectedAt: string, cfg: AlertConfig = ALERT_CONFIG): Ping[] {
  const d = Date.parse(detectedAt);
  return cfg.pingOffsetsHours.slice(0, cfg.maxPingsPerDay).map((h, i) => ({
    seq: `rf-${findId}-${i + 1}`.replace(/[^-_A-Za-z0-9]/g, "_").slice(0, 64),
    at: new Date(d + h * 3_600_000).toISOString(),
    delayHours: h,
  }));
}

export interface AlertPlan {
  /** New finds to ping, strongest first (lowest price / median). */
  newFinds: AlertFind[];
  /** Open finds to close, with the pings still pending that must be cancelled. */
  close: { find: AlertFind; reason: "gone" | "superseded"; cancel: Ping[] }[];
  /** Finds that passed every gate but were held back by maxFindsPerRun. */
  heldBack: number;
  /** Gate results for every candidate (for logs and the backtest). */
  evaluated: { candidate: Candidate; gates: GateResult }[];
}

/** True while the snapshot still has the find's fare (same route and dates, fresh, not much dearer). */
export function stillPresent(find: AlertFind, candidates: Candidate[], fares: Fare[], now: number, cfg: AlertConfig = ALERT_CONFIG): boolean {
  const cap = find.price * (1 + cfg.presentTolerance);
  const fresh = (iso: string) => (now - Date.parse(iso)) / DAY <= cfg.maxSeenDaysAgo;
  if (candidates.some((c) => c.routeKey === find.routeKey && c.departDate === find.departDate && c.returnDate === find.returnDate && c.price <= cap && fresh(c.seenAt))) return true;
  return fares.some((f) =>
    alertGroupKey(f) === find.routeKey && f.departDate === find.departDate && f.returnDate === find.returnDate && f.priceUsd <= cap && fresh(f.foundAt));
}

/**
 * What tonight's run does: new finds to ping, and open finds to close (fare gone from the snapshot, or a
 * cheaper find on the same route replaces it). `fares` are tonight's valid fares, used to tell whether an
 * open find's fare is still there.
 */
export function planAlerts(input: {
  candidates: Candidate[];
  fares: Fare[];
  history: Map<string, Observation[]>;
  open: AlertFind[];
  now: number;
  cfg?: AlertConfig;
}): AlertPlan {
  const cfg = input.cfg ?? ALERT_CONFIG;
  const nowIso = new Date(input.now).toISOString();
  const pending = (f: AlertFind) => f.pings.filter((p) => p.at > nowIso);
  const openByRoute = new Map(input.open.map((f) => [f.routeKey, f]));
  const evaluated = input.candidates.map((candidate) => ({ candidate, gates: evaluateGates(input.history.get(candidate.routeKey) ?? [], candidate, input.now, cfg) }));

  const close: AlertPlan["close"] = [];
  const closed = new Set<string>();
  const fresh: AlertFind[] = [];
  for (const { candidate: c, gates } of evaluated) {
    if (!gates.all) continue;
    const prev = openByRoute.get(c.routeKey);
    if (prev && c.price > prev.price * (1 - cfg.refindDrop)) continue; // already alerted for this fare
    const id = `${c.routeKey}-${nowIso.slice(0, 16).replace(/[-:T]/g, "")}`; // e.g. WAS-LIS-rt-202612130905
    fresh.push({
      id, routeKey: c.routeKey, price: c.price, detectedAt: nowIso, originCity: c.originCity, destCity: c.destCity,
      departDate: c.departDate, returnDate: c.returnDate, link: c.link, pings: pingSchedule(id, nowIso, cfg),
      median: gates.median, allTimeMin: gates.allTimeMin, z: gates.z,
    });
  }
  fresh.sort((a, b) => a.price / a.median - b.price / b.median);
  const newFinds = fresh.slice(0, cfg.maxFindsPerRun);
  for (const nf of newFinds) {
    const prev = openByRoute.get(nf.routeKey);
    if (prev) {
      close.push({ find: prev, reason: "superseded", cancel: pending(prev) });
      closed.add(prev.id);
    }
  }
  for (const f of input.open) {
    if (closed.has(f.id)) continue;
    if (!stillPresent(f, input.candidates, input.fares, input.now, cfg)) close.push({ find: f, reason: "gone", cancel: pending(f) });
  }
  return { newFinds, close, heldBack: fresh.length - newFinds.length, evaluated };
}

export interface PushMessage {
  title: string;
  body: string;
  /** Opens when the notification is tapped. */
  click?: string;
  tags: string[];
  priority: number;
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const AVIASALES = "https://www.aviasales.com";
const SPECIFIC_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The push for ping n (0-based) of a find. Names come from the caller (geo), codes otherwise. */
export function pushMessage(find: AlertFind, n: number, names: { origin?: string; dest?: string; country?: string } = {}): PushMessage {
  const to = names.dest ?? find.destCity;
  const where = names.country && names.country !== to ? `${to}, ${names.country}` : to;
  const trip = find.returnDate ? "round trip" : "one-way";
  const pct = Math.round((1 - find.price / find.median) * 100);
  const dates = find.returnDate ? `${find.departDate} to ${find.returnDate}` : find.departDate;
  const lines = [
    `${usd(find.price)} ${trip} from ${names.origin ?? find.originCity}, ${dates}.`,
    `${pct}% below the usual ${usd(find.median)}; the lowest seen before was ${usd(find.allTimeMin)}.`,
    n === 0 ? "Seen in last night's snapshot. Cached fares can be gone already, so check it live." : `Reminder ${n + 1} of ${find.pings.length}: still in last night's snapshot. Check it live.`,
  ];
  return {
    title: `Rare find: ${where} ${usd(find.price)}`,
    body: lines.join("\n"),
    click: find.link && SPECIFIC_DAY.test(find.departDate) ? AVIASALES + find.link : undefined,
    tags: ["airplane", "rotating_light"],
    priority: 4,
  };
}
