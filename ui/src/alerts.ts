// Rare-find alert rule (pure, no network). A fare is "insane" only when every gate holds; the bar is meant
// to trip once every few months, not weekly. Pings for one find escalate (at detection, +3h, +8h), at most
// 3 in a day, and stop as soon as the fare drops out of the latest snapshot. Delivery is not built here.

export interface AlertConfig {
  minObservations: number;
  minSpanDays: number;
  medianWindowDays: number;
  maxFractionOfMedian: number;
  minBelowAllTimeMin: number;
  maxRobustZ: number;
  maxSeenDaysAgo: number;
  pingOffsetsHours: readonly number[];
  maxPingsPerDay: number;
}

export const ALERT_CONFIG: AlertConfig = {
  /** History needed before a route can alert at all */
  minObservations: 10,
  minSpanDays: 21,
  /** Window for the "usual" price */
  medianWindowDays: 60,
  /** Price must be at most this fraction of the window median (0.45 = 55% off) */
  maxFractionOfMedian: 0.45,
  /** Price must be at least this far below the route's all-time cached minimum */
  minBelowAllTimeMin: 0.15,
  /** Robust z-score of log(price) against the window's median and MAD */
  maxRobustZ: -4,
  /** Fare must have been seen this recently */
  maxSeenDaysAgo: 3,
  /** Ping times after detection, in hours */
  pingOffsetsHours: [0, 3, 8],
  /** Most pings for one find in one day */
  maxPingsPerDay: 3,
};

export interface Observation {
  /** When this price was observed, YYYY-MM-DD or ISO time */
  at: string;
  price: number;
}

export interface CandidateFare {
  price: number;
  seenDaysAgo: number;
  /** An estimate built from separate searches (e.g. an open-jaw estimate) never alerts */
  estimate: boolean;
}

export interface AlertGates {
  history: boolean;
  belowMedian: boolean;
  belowAllTimeMin: boolean;
  robustZ: boolean;
  fresh: boolean;
  notEstimate: boolean;
}

const DAY = 86_400_000;
const t = (s: string) => Date.parse(s.length === 10 ? s + "T00:00:00Z" : s);

export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Robust z-score of log(price): (log p − median) / (1.4826 · MAD) over log prices. */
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
 * Every gate for one fare against its route history (observations before this fare). `now` sets the
 * 60-day window.
 */
export function alertGates(history: Observation[], fare: CandidateFare, now: string, cfg: AlertConfig = ALERT_CONFIG): AlertGates {
  const obs = history.filter((o) => Number.isFinite(o.price) && o.price > 0 && Number.isFinite(t(o.at)));
  const times = obs.map((o) => t(o.at));
  const span = times.length ? (Math.max(...times) - Math.min(...times)) / DAY : 0;
  const nowT = t(now);
  const window = obs.filter((o) => nowT - t(o.at) <= cfg.medianWindowDays * DAY && t(o.at) <= nowT).map((o) => o.price);
  const med = median(window);
  const allTimeMin = obs.length ? Math.min(...obs.map((o) => o.price)) : NaN;
  const z = robustZ(fare.price, window);
  return {
    history: obs.length >= cfg.minObservations && span >= cfg.minSpanDays,
    belowMedian: Number.isFinite(med) && fare.price <= cfg.maxFractionOfMedian * med,
    belowAllTimeMin: Number.isFinite(allTimeMin) && fare.price <= (1 - cfg.minBelowAllTimeMin) * allTimeMin,
    robustZ: Number.isFinite(z) || z === -Infinity ? z <= cfg.maxRobustZ : false,
    fresh: fare.seenDaysAgo <= cfg.maxSeenDaysAgo,
    notEstimate: !fare.estimate,
  };
}

/** True only when every gate holds. */
export function isInsaneFare(history: Observation[], fare: CandidateFare, now: string, cfg: AlertConfig = ALERT_CONFIG): boolean {
  return Object.values(alertGates(history, fare, now, cfg)).every(Boolean);
}

/** The escalation schedule for one find: detection, +3h, +8h (ISO times). */
export function pingSchedule(detectedAt: string, cfg: AlertConfig = ALERT_CONFIG): string[] {
  const d = t(detectedAt);
  return cfg.pingOffsetsHours.slice(0, cfg.maxPingsPerDay).map((h) => new Date(d + h * 3_600_000).toISOString());
}

/**
 * When the next ping for a find is due, or null to stop: the fare left the latest snapshot, the day's cap is
 * reached, or the schedule is done. `sent` is how many pings already went out for this find.
 */
export function nextPing(
  find: { detectedAt: string; sent: number; inLatestSnapshot: boolean },
  cfg: AlertConfig = ALERT_CONFIG,
): string | null {
  if (!find.inLatestSnapshot) return null;
  if (find.sent >= cfg.maxPingsPerDay) return null;
  return pingSchedule(find.detectedAt, cfg)[find.sent] ?? null;
}
