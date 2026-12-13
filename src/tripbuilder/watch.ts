// Trip builder watches (docs/trip-builder-spec.md §6): the pure part. Given a saved trip, tonight's engine
// result and yesterday's watch state, decide tonight's history point, the new watch state and whether to
// alert. No I/O here: scripts/trip-watch.ts runs it against the SQLite snapshot and src/notify.ts.
//
// No estimates (Chase, Dec 13): only a complete itinerary built from real cached fares counts as a price.
// `completeItinerary` re-checks the engine's output, so a trip with a missing or unpriced leg never sets a
// baseline, never alerts and records a null night ("waiting for a real fare").
import { HOME_CITIES, TRIPS } from "../config";
import type { ISODate, Itinerary, Segment, TripHistoryPoint, TripResult, TripSpec, TripWatchState } from "./types";

const DAY_MS = 86_400_000;
export const HISTORY_POINTS = 120; // points kept in public/api/trips/<id>.json
export const TRIP_ID = /^[0-9a-f]{16}$/;

// ---- dates ----------------------------------------------------------------------------------------

const etFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** Calendar date in America/New_York (the alert day and the expiry are ET dates). */
export const etDay = (ms: number): ISODate => etFmt.format(new Date(ms));
export const addDays = (d: ISODate, n: number): ISODate => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a: ISODate, b: ISODate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** The first dated segment's departure window: [earliest, latest] first departure. Explore segments have no date of their own. */
export function firstWindow(spec: TripSpec): { from: ISODate; to: ISODate } | null {
  for (const s of spec.segments) {
    if (s.kind === "anchor") return { from: addDays(s.arrive.date, -s.arrive.flexDays), to: addDays(s.arrive.date, s.arrive.flexDays) };
    if (s.kind === "event") {
      const latest = addDays(s.eventDate, -s.arriveDaysBefore); // arrival date counts (§5.5)
      return { from: addDays(latest, -s.flexDays), to: latest };
    }
  }
  return null;
}

/** The watch stops after the latest possible first departure (§6.5). */
export function expiresOn(spec: TripSpec): ISODate | null {
  return firstWindow(spec)?.to ?? null;
}

/** Pull cadence (§6.3): trips departing within dailyUntilDays get calls every night, the rest every 2nd night. */
export function pullsTonight(spec: TripSpec, today: ISODate): boolean {
  const w = firstWindow(spec);
  if (!w) return false;
  if (daysBetween(today, w.from) <= TRIPS.dailyUntilDays) return true;
  // every 2nd night, offset by the id so two far-off trips don't share the same nights
  const n = Math.floor(Date.parse(`${today}T00:00:00Z`) / DAY_MS) + parseInt(spec.id.slice(-2), 16);
  return n % 2 === 0;
}

// ---- validation -----------------------------------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CITY = /^[A-Z]{3}$/;
const isInt = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
const isDate = (s: unknown) => typeof s === "string" && DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

function placeOk(p: any): boolean {
  if (!p || typeof p !== "object") return false;
  if (p.kind === "group" || p.kind === "region") return typeof p.id === "string" && p.id.length > 0 && p.id.length <= 64;
  if (p.kind === "cities") return Array.isArray(p.cities) && p.cities.length > 0 && p.cities.every((c: unknown) => typeof c === "string" && CITY.test(c));
  return false;
}
const stayOk = (s: any) => s && isInt(s.min, 1, 60) && isInt(s.max, 1, 60) && s.min <= s.max;

function segmentOk(s: any): s is Segment {
  if (!s || !placeOk(s.place)) return false;
  if (s.kind === "anchor") return !!s.arrive && isDate(s.arrive.date) && isInt(s.arrive.flexDays, 0, 14) && stayOk(s.stay);
  if (s.kind === "event") return isDate(s.eventDate) && isInt(s.arriveDaysBefore, 0, 14) && isInt(s.leaveDaysAfter, 0, 14) && isInt(s.flexDays, 0, 14);
  if (s.kind === "explore") return stayOk(s.stay);
  return false;
}

/** Check a trips/<id>.json file. Bad files are skipped and reported by the nightly, never fatal. */
export function validateSpec(raw: unknown, fileName: string): { spec: TripSpec } | { error: string } {
  const s = raw as any;
  if (!s || typeof s !== "object" || Array.isArray(s)) return { error: "not a JSON object" };
  if (s.version !== 1) return { error: "version must be 1" };
  if (typeof s.id !== "string" || !TRIP_ID.test(s.id)) return { error: "id must be 16 lowercase hex characters" };
  if (fileName !== `${s.id}.json`) return { error: `file name must be ${s.id}.json` };
  if (typeof s.label !== "string" || !s.label.trim() || s.label.length > 80) return { error: "label must be 1-80 characters" };
  if (typeof s.sentence !== "string" || s.sentence.length > 500) return { error: "sentence must be text (up to 500 characters)" };
  if (!isInt(s.travelers, 1, 9)) return { error: "travelers must be 1-9" };
  if (!Array.isArray(s.segments) || s.segments.length === 0 || s.segments.length > 6) return { error: "segments must hold 1-6 segments" };
  const bad = s.segments.findIndex((x: unknown) => !segmentOk(x));
  if (bad >= 0) return { error: `segment ${bad + 1} is not a valid anchor, event or explore segment` };
  if (s.includeOptional !== undefined && !(Array.isArray(s.includeOptional) && s.includeOptional.every((c: unknown) => typeof c === "string" && CITY.test(c)))) return { error: "includeOptional must be city codes" };
  if (s.excludeCodes !== undefined && !(Array.isArray(s.excludeCodes) && s.excludeCodes.every((c: unknown) => typeof c === "string" && /^[A-Za-z0-9-]{1,64}$/.test(c)))) return { error: "excludeCodes must be codes" };
  if (s.alertBelowUsd !== undefined && !(typeof s.alertBelowUsd === "number" && s.alertBelowUsd > 0 && s.alertBelowUsd < 100_000)) return { error: "alertBelowUsd must be a positive dollar amount" };
  if (typeof s.watch !== "boolean") return { error: "watch must be true or false" };
  if (!isDate(s.createdOn)) return { error: "createdOn must be YYYY-MM-DD" };
  if (!firstWindow(s as TripSpec)) return { error: "a watched trip needs at least one dated (anchor or event) segment" };
  return { spec: s as TripSpec };
}

// ---- no-estimates guard ---------------------------------------------------------------------------

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

/**
 * Why an itinerary is not a complete, all-real-fare trip home to DC, or null when it is. Checks: every leg
 * carries the cached fare behind it with a positive price; every leg sits on exactly one ticket; a one-way
 * ticket is one leg on a one-way fare at that fare's price; a round-trip ticket is legs on one round-trip
 * fare at that fare's price; the trip starts and ends in DC; the total is the tickets x travelers.
 */
export function incompleteReason(it: Itinerary, travelers: number): string | null {
  if (!it.legs.length || !it.tickets.length) return "no legs";
  const seen = new Array(it.legs.length).fill(0);
  for (const leg of it.legs) {
    if (!leg.fare || !(leg.priceUsd > 0) || !(leg.fare.priceUsd > 0)) return `unpriced leg ${leg.from}-${leg.to}`;
  }
  let sum = 0;
  for (const t of it.tickets) {
    if (!t.legs.length || !(t.priceUsd > 0)) return "empty or unpriced ticket";
    for (const i of t.legs) {
      if (!it.legs[i]) return "ticket points at a missing leg";
      seen[i]++;
    }
    const fares = t.legs.map((i) => it.legs[i].fare);
    if (t.kind === "one-way") {
      if (t.legs.length !== 1 || fares[0].return !== null || !near(fares[0].priceUsd, t.priceUsd)) return "one-way ticket does not match its fare";
    } else {
      const rt = fares[0];
      if (rt.return === null || !fares.every((f) => f === rt || (f.priceUsd === rt.priceUsd && f.depart === rt.depart && f.return === rt.return)) || !near(rt.priceUsd, t.priceUsd)) {
        return "round-trip ticket does not match one round-trip fare";
      }
    }
    sum += t.priceUsd;
  }
  if (seen.some((n) => n !== 1)) return "every leg must be on exactly one ticket";
  if (!HOME_CITIES.has(it.legs[0].from) || !HOME_CITIES.has(it.legs[it.legs.length - 1].to)) return "trip does not start and end in DC";
  if (!near(sum * travelers, it.totalUsd)) return "total is not the sum of the tickets";
  return null;
}

/** The engine's best itinerary if it passes the guard, else null (logged by the caller). */
export function completeBest(result: TripResult, travelers: number): { best: Itinerary | null; rejected: string | null } {
  if (!result.best) return { best: null, rejected: null };
  const why = incompleteReason(result.best, travelers);
  return why ? { best: null, rejected: why } : { best: result.best, rejected: null };
}

// ---- alert rule -----------------------------------------------------------------------------------

/** Drop that triggers an alert: min(10% of the baseline, $75) (§6.5). */
export const alertDrop = (baseline: number) => Math.min(TRIPS.alertPct * baseline, TRIPS.alertUsd);
/** The default "Alert below $X" line, to the cent. */
export const defaultAlertBelow = (baseline: number) => Math.round((baseline - alertDrop(baseline)) * 100) / 100;

export interface TripAlert {
  kind: "drop" | "below-line" | "first-price";
  title: string;
  body: string;
  totalUsd: number;
}

export interface NightOutcome {
  /** tonight's history point (one per ET day; a rerun the same day replaces it) */
  point: TripHistoryPoint;
  /** the alert to send, if any */
  alert: TripAlert | null;
  /** state to store if the alert went out (or there was none) */
  sent: TripWatchState;
  /** state to store if the alert could not be delivered: nothing ratchets, so it is tried again tomorrow */
  unsent: TripWatchState;
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (d: ISODate) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

/** "Jun 12–21", or "Jun 28–Jul 5" across months: first departure to last departure (the flight home). */
export function dateRange(it: Itinerary): string {
  const a = it.legs[0].depart;
  const b = it.legs[it.legs.length - 1].depart;
  if (a === b) return md(a);
  return a.slice(0, 7) === b.slice(0, 7) ? `${md(a)}–${Number(b.slice(8, 10))}` : `${md(a)}–${md(b)}`;
}

/** Design §19.4.1 copy, minus every "estimate" phrase. No emoji, no urgency words. */
export function alertCopy(kind: TripAlert["kind"], spec: TripSpec, best: Itinerary, ctx: { dropUsd: number; lineUsd: number | null; savedUsd: number | null }): { title: string; body: string } {
  const total = best.totalUsd;
  if (kind === "first-price") {
    const n = best.ticketCount;
    return { title: `First price for ${spec.label}`, body: n === 1 ? `The ticket is priced: ${usd(total)}.` : `All ${n} tickets priced: ${usd(total)}.` };
  }
  if (kind === "below-line") {
    const below = ctx.savedUsd !== null ? ctx.savedUsd - total : 0;
    return {
      title: `${spec.label} is under ${usd(ctx.lineUsd ?? total)}`,
      body: below >= 1 ? `Now ${usd(total)}, ${usd(below)} below when you saved it.` : `Now ${usd(total)} for ${dateRange(best)}.`,
    };
  }
  return { title: `${spec.label} dropped ${usd(ctx.dropUsd)}`, body: `Now ${usd(total)} for ${dateRange(best)}.` };
}

/**
 * Tonight for one saved trip.
 * - Baseline = the first complete best total after saving (no alert for it). If earlier nights had no complete
 *   real-fare trip, that first price alerts once instead ("First price for ...").
 * - Default rule: alert when the total is at or below baseline − min(10%, $75); the baseline then ratchets down
 *   to the alerted total. A rise never raises it.
 * - Chase's own line (spec.alertBelowUsd, "Alert below $X"): alert when the total is under it; after an alert the next one
 *   also needs the default drop below the last alerted total, so a flat price under the line alerts once.
 * - At most one alert per trip per ET day. Paused and expired trips never alert.
 */
export function evaluateNight(a: {
  spec: TripSpec;
  best: Itinerary | null;
  prev: TripWatchState | null;
  history: TripHistoryPoint[]; // stored points, oldest first (tonight's, if a rerun, is ignored)
  today: ISODate;
}): NightOutcome {
  const { spec, best, today } = a;
  const expires = expiresOn(spec)!;
  const status: TripWatchState["status"] = today > expires ? "expired" : spec.watch ? "active" : "paused";
  const prior = a.history.filter((p) => p.day < today);
  const baseline = a.prev?.baselineUsd ?? null;
  const lastAlertDay = a.prev?.lastAlertDay ?? null;
  const line = (b: number | null) => spec.alertBelowUsd ?? (b === null ? null : defaultAlertBelow(b));
  const state = (b: number | null, alertDay: ISODate | null): TripWatchState => ({ baselineUsd: b, lastAlertDay: alertDay, expiresOn: expires, status, alertBelowUsd: line(b) });
  const point: TripHistoryPoint = { day: today, bestTotalUsd: best ? best.totalUsd : null, key: best ? best.key : null };
  const keep = state(baseline, lastAlertDay);

  if (status === "expired") return { point, alert: null, sent: keep, unsent: keep };
  if (!best) return { point, alert: null, sent: keep, unsent: keep };
  const total = best.totalUsd;

  if (baseline === null) {
    const waited = prior.length > 0 && prior.every((p) => p.bestTotalUsd === null);
    const set = state(total, lastAlertDay);
    if (!waited || status !== "active" || lastAlertDay === today) return { point, alert: null, sent: set, unsent: waited ? keep : set };
    const copy = alertCopy("first-price", spec, best, { dropUsd: 0, lineUsd: null, savedUsd: null });
    return { point, alert: { kind: "first-price", ...copy, totalUsd: total }, sent: state(total, today), unsent: keep };
  }

  if (status !== "active" || lastAlertDay === today) return { point, alert: null, sent: keep, unsent: keep };
  const own = spec.alertBelowUsd ?? null;
  const ruleLine = baseline - alertDrop(baseline);
  const threshold = own === null ? ruleLine : lastAlertDay === null ? own : Math.min(own, ruleLine);
  // the default rule is "falls by at least" (at or below its line); Chase's "Alert below $X" is strictly below X
  const strict = own !== null && threshold === own;
  if (strict ? total >= own - 1e-9 : total > threshold + 1e-9) return { point, alert: null, sent: keep, unsent: keep };

  const saved = [...prior].find((p) => p.bestTotalUsd !== null)?.bestTotalUsd ?? baseline;
  const kind: TripAlert["kind"] = own === null ? "drop" : "below-line";
  const copy = alertCopy(kind, spec, best, { dropUsd: baseline - total, lineUsd: own, savedUsd: saved });
  return { point, alert: { kind, ...copy, totalUsd: total }, sent: state(Math.min(baseline, total), today), unsent: keep };
}

/** Last `HISTORY_POINTS` points with tonight's replacing any stored point for the same day. */
export function withPoint(history: TripHistoryPoint[], point: TripHistoryPoint): TripHistoryPoint[] {
  return [...history.filter((p) => p.day !== point.day), point].sort((x, y) => x.day.localeCompare(y.day)).slice(-HISTORY_POINTS);
}
