// `Check live` (Audit 4 P0.18; Audit 2 4.7, 4.9; Audit 4 3.3, 3.5 points 7 and 8; C37, C42, C47, C135).
// Only a tap starts a search. One call: POST /api/live, the passcode in the `x-antipode-pass` header, asked with
// redirect: "manual" so Vercel's login reads as signed out and never as no signal. The body is ui/src/live/contract.ts.
// A live price and the flights beside it always come from the same answer. Nothing here makes up a price.
import type { LiveAnswer, LiveLeg, LiveRequest, LiveStatus } from "./contract";

export const PASS_KEY = "antipode.live.pass";
const OLD_PASS_KEY = "antipode.verify.passcode"; // the retired verify check kept it here; moved once
export const DEVICE_KEY = "antipode.deviceKey"; // Vercel's bypass secret (decision 7 B); offline/session.ts reads it
export const ADULTS_KEY = "antipode.adults";
export const LEFT_KEY = "antipode.live.left";
export const DC_AIRPORTS = ["BWI", "DCA", "IAD"];
const HOUR = 3_600_000;
const BUSY_EVERY = 3000, BUSY_TIMES = 6; // 3.3 step 5
const WAIT = 25_000; // the server gives SerpApi 20 s

export type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What a live check is doing for one trip. */
export type LiveState =
  | { kind: "checking"; since: number }
  | { kind: "answer"; status: LiveStatus; answer: LiveAnswer; at: number }
  | { kind: "signed-out" }
  | { kind: "offline" }
  | { kind: "failed" };

/** One HTTP round trip, injected so tests never touch the network. `walled`: Vercel's login answered, not us. */
export type Post = (body: LiveRequest, pass: string) => Promise<{ status: number; json: LiveAnswer | null; walled: boolean }>;

/** The search a key stands for (3.3 step 3): op, airports in order, dates, nights, adults, stops. */
export function liveKey(r: LiveRequest): string {
  return [r.op, [...r.from].sort().join(","), [...r.to].sort().join(","), r.out, r.back ?? "", r.nights ?? "", r.adults, r.stops ?? "", r.next ?? ""].join("|");
}

/** Take `#verify=<passcode>` from the address once (the Safari link, A2 4.9), keep it here, clear the address bar. */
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

export function readPass(store: KV | null): string {
  try {
    const old = store?.getItem(OLD_PASS_KEY);
    if (old && !store?.getItem(PASS_KEY)) store?.setItem(PASS_KEY, old);
    if (old) store?.removeItem(OLD_PASS_KEY);
    return store?.getItem(PASS_KEY) ?? "";
  } catch {
    return "";
  }
}
export function readAdults(store: KV | null): number {
  const n = Number(store?.getItem(ADULTS_KEY));
  return Number.isInteger(n) && n >= 1 && n <= 9 ? n : 1;
}

/** The request for a cached trip: every DC airport, so Google can find a cheaper one (3.4), with the travellers. */
export function listRequest(t: { dest: string; out: string; back: string | null }, adults: number): LiveRequest {
  return { op: "list", from: [...DC_AIRPORTS], to: [t.dest], out: t.out, ...(t.back ? { back: t.back } : {}), adults };
}
export function returnsRequest(list: LiveRequest, next: string): LiveRequest {
  return { ...list, op: "returns", next };
}

/** `19 live checks left`, or `No live checks left until 9:14 PM` / `until January 14` (C42). "" when not known yet. */
export function leftText(left: number | null | undefined, nextAt: number | null | undefined, now: number = Date.now(), timeZone?: string): string {
  if (left == null) return "";
  if (left > 0) return `${left} live ${left === 1 ? "check" : "checks"} left`;
  if (!nextAt) return "No live checks left";
  const t = new Date(nextAt);
  const tz = timeZone ? { timeZone } : {};
  const sameDay = t.toLocaleDateString("en-US", tz) === new Date(now).toLocaleDateString("en-US", tz) || nextAt - now < 12 * HOUR;
  return sameDay
    ? `No live checks left until ${t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...tz })}`
    : `No live checks left until ${t.toLocaleDateString("en-US", { month: "long", day: "numeric", ...tz })}`;
}

export class LiveChecker {
  private states = new Map<string, LiveState>();
  left: { left: number | null; nextAt: number | null };

  constructor(
    private store: KV | null,
    private post: Post,
    private now: () => number = Date.now,
    private online: () => boolean = () => navigator.onLine !== false,
    private wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    let saved: { left: number | null; nextAt: number | null } = { left: null, nextAt: null };
    try {
      saved = { ...saved, ...JSON.parse(store?.getItem(LEFT_KEY) ?? "{}") };
    } catch {
      /* nothing saved */
    }
    this.left = saved;
  }

  pass = () => readPass(this.store);
  setPass(code: string) {
    const v = code.trim();
    if (v) this.store?.setItem(PASS_KEY, v);
    else this.store?.removeItem(PASS_KEY);
  }
  adults = () => readAdults(this.store);
  setAdults(n: number) {
    this.store?.setItem(ADULTS_KEY, String(Math.max(1, Math.min(9, Math.round(n)))));
  }

  /** The state for a search, or null. A live answer older than an hour is no longer "live" (the card ages it). */
  state(r: LiveRequest): LiveState | null {
    return this.states.get(liveKey(r)) ?? null;
  }
  /** A live answer that is still under an hour old, if any. */
  fresh(r: LiveRequest): LiveAnswer | null {
    const s = this.state(r);
    if (s?.kind !== "answer" || s.status !== "live" || !s.answer.checkedAt) return null;
    return this.now() - Date.parse(s.answer.checkedAt) < HOUR ? s.answer : null;
  }

  /** One tap. `onChange` redraws the card at each step. */
  async check(r: LiveRequest, onChange: () => void): Promise<LiveState> {
    const key = liveKey(r);
    const set = (s: LiveState) => (this.states.set(key, s), onChange(), s);
    if (!this.online()) return set({ kind: "offline" });
    if (this.states.get(key)?.kind === "checking") return this.states.get(key)!;
    set({ kind: "checking", since: this.now() });
    for (let i = 0; ; i++) {
      let got: Awaited<ReturnType<Post>>;
      try {
        got = await Promise.race([this.post(r, this.pass()), this.wait(WAIT).then(() => Promise.reject(new Error("slow")))]);
      } catch {
        return set(this.online() ? { kind: "failed" } : { kind: "offline" });
      }
      if (got.walled) return set({ kind: "signed-out" });
      const a = got.json;
      if (!a || typeof a.status !== "string") return set({ kind: "failed" });
      if (a.left != null || a.nextAt != null) this.saveLeft(a.left ?? 0, a.nextAt ?? null);
      if (a.status === "busy" && i < BUSY_TIMES) {
        await this.wait(BUSY_EVERY);
        continue;
      }
      if (a.status === "error" || a.status === "bad" || a.status === "busy") return set({ kind: "failed" });
      return set({ kind: "answer", status: a.status, answer: a, at: this.now() });
    }
  }
  /** "Hide" after 1.5 s: the search is already spent, so this only stops showing the wait. */
  hide(r: LiveRequest) {
    if (this.state(r)?.kind === "checking") this.states.delete(liveKey(r));
  }
  private saveLeft(left: number, nextAt: number | null) {
    this.left = { left, nextAt };
    try {
      this.store?.setItem(LEFT_KEY, JSON.stringify(this.left));
    } catch {
      /* private mode */
    }
  }
}

/** The real call. Ours are always JSON; a 401 or redirect that isn't is Vercel's login (C47). */
export const postLive =
  (walled: (res: Response) => boolean): Post =>
  async (body, pass) => {
    const res = await fetch("/api/live", {
      method: "POST",
      redirect: "manual",
      cache: "no-store",
      headers: { "content-type": "application/json", "x-antipode-pass": pass },
      body: JSON.stringify(body),
    });
    if (walled(res)) return { status: res.status, json: null, walled: true };
    const json = (await res.json().catch(() => null)) as LiveAnswer | null;
    return { status: res.status, json, walled: false };
  };

// ---- reading an answer ---------------------------------------------------------------------------------------

/** A flight's direction from its legs: first departure, last arrival, stops, total minutes, airlines. */
export function journey(legs: LiveLeg[]) {
  const a = legs[0], z = legs[legs.length - 1];
  return {
    from: a.from,
    to: z.to,
    departs: a.departs,
    arrives: z.arrives,
    stops: legs.length - 1,
    via: legs.slice(0, -1).map((l) => l.to),
    minutes: legs.reduce((t, l) => t + l.minutes + (l.layover ?? 0), 0),
    airlines: [...new Set(legs.map((l) => l.airline))],
  };
}
/** The cheapest flight in an answer, from that answer only. */
export function cheapest(a: LiveAnswer | null | undefined) {
  return (a?.flights ?? []).filter((f) => Number.isFinite(f.price) && f.price > 0).sort((x, y) => x.price - y.price)[0] ?? null;
}
