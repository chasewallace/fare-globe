// Verify live (FLAGS.verifyLive, docs/verify-live.md): a "Verify live" button on the trip card. One tap runs one
// live Google Flights search for the same airports and dates through POST /api/verify (api/verify.ts), which
// holds Chase's free SerpApi key, and the card shows the confirmed price and the time it was checked, or that
// the trip is gone.
//
// The button only shows when the flag is on, this device has the passcode, and the function says it is set up
// (key and passcode in Vercel). Otherwise the card keeps only "Check live". The passcode reaches the device
// once, by opening the site with #verify=<passcode> (a hash is never sent to a server); it is kept in
// localStorage and removed from the address bar at once.
//
// A result is kept per trip for an hour on the device, so a second tap costs nothing.
import { esc } from "./dom";
import { formatPrice } from "./format";
import type { Fare } from "./types";

export const PASS_KEY = "antipode.verify.passcode";
const CACHE_KEY = "antipode.verify.results";
export const CACHE_MS = 60 * 60 * 1000;
const SOURCE_NAMES: Record<string, string> = { serpapi: "Google Flights", ignav: "Ignav" };

export interface Leg {
  from: string;
  to: string;
  date: string;
}
export type TripQuery = { kind: "rt"; legs: [Leg]; ret: string } | { kind: "ow2"; legs: [Leg, Leg] };
export interface LiveLeg extends Leg {
  price: number;
  airline: string;
  stops: number;
}
export type VerifyResult =
  | { status: "live"; price: number; checkedAt: string; legs: LiveLeg[]; cached: boolean; sources?: string[]; returnMatched?: boolean }
  | { status: "gone"; checkedAt: string; cached: boolean }
  | { status: "ready" }
  | { status: "off" }
  | { status: "denied" }
  | { status: "limit"; used: number }
  | { status: "bad" }
  | { status: "error" };

export type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The trip a card's fare stands for: one round trip, or the two one-way tickets of "2 tickets". */
export function tripQueryFor(f: Pick<Fare, "originAirport" | "destAirport" | "depart" | "return" | "trip">): TripQuery | null {
  const pieces = f.trip?.kind === "two-one-ways" ? f.trip.pieces : null;
  if (pieces) {
    if (pieces.length !== 2) return null;
    const [a, b] = pieces;
    if (!a.originAirport || !a.destAirport || !a.depart || !b.originAirport || !b.destAirport || !b.depart) return null;
    return { kind: "ow2", legs: [{ from: a.originAirport, to: a.destAirport, date: a.depart }, { from: b.originAirport, to: b.destAirport, date: b.depart }] };
  }
  if (!f.originAirport || !f.destAirport || !f.depart || !f.return) return null;
  return { kind: "rt", legs: [{ from: f.originAirport, to: f.destAirport, date: f.depart }], ret: f.return };
}

export const tripKey = (t: TripQuery) => (t.kind === "rt" ? `rt:${t.legs[0].from}-${t.legs[0].to}:${t.legs[0].date}:${t.ret}` : `ow2:${t.legs.map((l) => `${l.from}-${l.to}:${l.date}`).join("|")}`);

/** Take `#verify=<passcode>` from the address once: keep it on this device, clear it from the address bar. */
export function capturePasscode(hash: string, store: KV | null, clearHash: () => void): boolean {
  const m = /^#verify=([^&]+)$/.exec(hash);
  if (!m) return false;
  clearHash();
  let code = "";
  try {
    code = decodeURIComponent(m[1]).trim();
  } catch {
    return false;
  }
  if (!code || !store) return false;
  store.setItem(PASS_KEY, code);
  return true;
}

type Pending = { status: "pending" };
export type CardState = VerifyResult | Pending;

export class VerifyLive {
  /** null = not asked yet; false = not set up (only "Check live" shows) */
  ready: boolean | null = null;
  private results = new Map<string, { at: number; result: VerifyResult | Pending }>();

  constructor(
    private store: KV | null,
    private post: (body: unknown) => Promise<{ status: number; json: unknown }>,
    private now: () => number = () => Date.now(),
  ) {
    try {
      const saved = JSON.parse(store?.getItem(CACHE_KEY) ?? "{}") as Record<string, { at: number; result: VerifyResult }>;
      for (const [k, v] of Object.entries(saved)) if (v && this.now() - v.at < CACHE_MS) this.results.set(k, v);
    } catch {
      /* a bad cache is just empty */
    }
  }

  get passcode(): string | null {
    return this.store?.getItem(PASS_KEY) || null;
  }

  /** Ask the function once whether it is set up and the passcode is right (no search is spent). */
  async ping(): Promise<boolean> {
    const pass = this.passcode;
    if (!pass) return (this.ready = false);
    try {
      const r = await this.post({ passcode: pass, ping: true });
      const res = r.json as VerifyResult | null;
      if (res?.status === "denied") this.store?.removeItem(PASS_KEY);
      return (this.ready = res?.status === "ready");
    } catch {
      return (this.ready = false);
    }
  }

  state(t: TripQuery): CardState | null {
    const hit = this.results.get(tripKey(t));
    if (!hit) return null;
    if (hit.result.status !== "pending" && this.now() - hit.at >= CACHE_MS) return null;
    return hit.result;
  }

  /** One live check. A fresh result for the same trip within the hour is reused, not searched again. */
  async verify(t: TripQuery, onChange: () => void = () => {}): Promise<CardState> {
    const k = tripKey(t);
    const have = this.state(t);
    if (have && (have.status === "live" || have.status === "gone" || have.status === "pending")) return have;
    const pass = this.passcode;
    if (!pass) {
      this.ready = false;
      return { status: "off" };
    }
    this.results.set(k, { at: this.now(), result: { status: "pending" } });
    onChange();
    let result: VerifyResult;
    try {
      const r = await this.post({ passcode: pass, trip: t });
      result = (r.json as VerifyResult | null) ?? { status: "error" };
    } catch {
      result = { status: "error" };
    }
    if (result.status === "denied" || result.status === "off") {
      if (result.status === "denied") this.store?.removeItem(PASS_KEY);
      this.ready = false;
    }
    this.results.set(k, { at: this.now(), result });
    this.save();
    onChange();
    return result;
  }

  private save() {
    const keep: Record<string, { at: number; result: VerifyResult }> = {};
    for (const [k, v] of this.results) {
      if ((v.result.status === "live" || v.result.status === "gone") && this.now() - v.at < CACHE_MS) keep[k] = v as { at: number; result: VerifyResult };
    }
    try {
      this.store?.setItem(CACHE_KEY, JSON.stringify(keep));
    } catch {
      /* storage full: the hour's cache is only in memory */
    }
  }
}

/** The trip a Verify live button carries (data-trip), checked again before it is sent. */
export function parseTripAttr(raw: string | undefined): TripQuery | null {
  try {
    const t = JSON.parse(raw ?? "") as TripQuery;
    const ok = (l: Leg) => !!l && /^[A-Z]{3}$/.test(l.from) && /^[A-Z]{3}$/.test(l.to) && /^\d{4}-\d{2}-\d{2}$/.test(l.date);
    if (t?.kind === "rt" && t.legs?.length === 1 && ok(t.legs[0]) && /^\d{4}-\d{2}-\d{2}$/.test(t.ret)) return t;
    if (t?.kind === "ow2" && t.legs?.length === 2 && t.legs.every(ok)) return t;
  } catch {
    /* not a trip */
  }
  return null;
}

/** "2:14 PM" in the reader's own time zone. */
export const clockTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/**
 * The card's Verify live block for a fare: a button before the check, then the answer. Empty when the feature
 * isn't set up, so the card shows only "Check live".
 */
export function verifyHtml(f: Pick<Fare, "originAirport" | "destAirport" | "depart" | "return" | "trip" | "price">, v: Pick<VerifyLive, "ready" | "state"> | null, enabled: boolean): string {
  if (!enabled || !v || v.ready !== true) return "";
  const t = tripQueryFor(f);
  if (!t) return "";
  return verifyRowHtml(t, f.price, v, 'data-action="verify"');
}

/**
 * The Verify live block for one trip query and the per-person price shown for it. `attr` is the button's click
 * hook: the globe card uses data-action="verify", the trip planner data-tb="verify".
 */
export function verifyRowHtml(t: TripQuery, price: number, v: Pick<VerifyLive, "state">, attr: string): string {
  const f = { price };
  const s = v.state(t);
  const btn = (label: string, disabled = false) =>
    `<button type="button" class="link verify" ${attr} data-trip="${esc(JSON.stringify(t))}"${disabled ? " disabled" : ""}>${esc(label)}</button>`;
  if (!s) return `<div class="verify-row">${btn("Verify live")}</div>`;
  switch (s.status) {
    case "pending":
      return `<div class="verify-row">${btn("Checking live…", true)}</div>`;
    case "live": {
      const same = Math.round(s.price) === Math.round(f.price);
      const what = same ? `Live ${formatPrice(s.price)}, same as shown` : `Live now ${formatPrice(s.price)}`;
      // SerpApi's round-trip price is Google's figure for the outbound shown; the return flight isn't picked yet.
      const ret = s.returnMatched === false ? " · return flight not picked yet" : "";
      const via = s.sources?.length ? ` · ${s.sources.map((x) => SOURCE_NAMES[x] ?? x).join(" + ")}` : "";
      return `<div class="verify-row live${same ? "" : " changed"}"><span>${esc(what)}${esc(ret)} · checked ${esc(clockTime(s.checkedAt))}${esc(via)}</span></div>`;
    }
    case "gone":
      return `<div class="verify-row gone"><span>Gone: no flights for these dates now · checked ${esc(clockTime(s.checkedAt))}</span></div>`;
    case "limit":
      return `<div class="verify-row muted"><span>This month's live checks are used up. Check live still works.</span></div>`;
    case "error":
      return `<div class="verify-row muted"><span>Couldn't check live just now.</span>${btn("Try again")}</div>`;
    default:
      return "";
  }
}
