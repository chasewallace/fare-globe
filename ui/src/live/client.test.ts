// Check live on the phone (Audit 4 P0.18, 3.3, 3.5 points 7 and 8; Audit 2 4.7). No network: a fake POST.
import { describe, expect, it } from "vitest";
import { capturePasscode, leftText, listRequest, liveKey, LiveChecker, PASS_KEY, postLive, type Post } from "./client";
import type { LiveAnswer, LiveRequest } from "./contract";

const mem = (v: Record<string, string> = {}) => ({ getItem: (k: string) => v[k] ?? null, setItem: (k: string, x: string) => void (v[k] = x), removeItem: (k: string) => void delete v[k], v });
const now = Date.UTC(2026, 11, 27, 19, 14);
const req = listRequest({ dest: "LIS", out: "2027-05-08", back: "2027-05-16" }, 2);
const live = (o: Partial<LiveAnswer> = {}): LiveAnswer => ({ status: "live", checkedAt: new Date(now - 60_000).toISOString(), left: 19, nextAt: null, flights: [{ price: 824, next: "tok", legs: [] }], ...o });

function checker(answers: (Awaited<ReturnType<Post>> | Error)[], store = mem({ [PASS_KEY]: "five random words here ok" })) {
  const sent: { body: LiveRequest; pass: string }[] = [];
  const post: Post = async (body, pass) => {
    sent.push({ body, pass });
    const a = answers.shift()!;
    if (a instanceof Error) throw a;
    return a;
  };
  const c = new LiveChecker(store, post, () => now, () => true, async () => {});
  return { c, sent, store };
}

describe("LiveChecker", () => {
  it("asks for every DC airport, with the travellers, and sends the passcode in the header", async () => {
    const { c, sent } = checker([{ status: 200, json: live(), walled: false }]);
    const s = await c.check(req, () => {});
    expect(s).toMatchObject({ kind: "answer", status: "live" });
    expect(sent[0].body).toEqual({ op: "list", from: ["BWI", "DCA", "IAD"], to: ["LIS"], out: "2027-05-08", back: "2027-05-16", adults: 2 });
    expect(sent[0].pass).toBe("five random words here ok");
    expect(c.fresh(req)?.flights?.[0].price).toBe(824);
    expect(c.left).toEqual({ left: 19, nextAt: null });
  });
  it("Vercel's login answering means signed out, not a wrong passcode (3.5 point 7)", async () => {
    expect((await checker([{ status: 401, json: null, walled: true }]).c.check(req, () => {})).kind).toBe("signed-out");
    const ours = await checker([{ status: 401, json: { status: "denied" }, walled: false }]).c.check(req, () => {});
    expect(ours).toMatchObject({ kind: "answer", status: "denied" });
  });
  it("busy: asks again, at most 6 more times", async () => {
    const busy = { status: 200, json: { status: "busy" } as LiveAnswer, walled: false };
    const { c, sent } = checker([busy, busy, { status: 200, json: live(), walled: false }]);
    expect((await c.check(req, () => {})).kind).toBe("answer");
    expect(sent.length).toBe(3);
    const many = checker(Array.from({ length: 10 }, () => busy));
    expect((await many.c.check(req, () => {})).kind).toBe("failed");
    expect(many.sent.length).toBe(7);
  });
  it("an error, a bad answer or no answer is a failed check that keeps the cached price", async () => {
    expect((await checker([{ status: 500, json: { status: "error" }, walled: false }]).c.check(req, () => {})).kind).toBe("failed");
    expect((await checker([new Error("network")]).c.check(req, () => {})).kind).toBe("failed");
    expect((await checker([{ status: 200, json: null, walled: false }]).c.check(req, () => {})).kind).toBe("failed");
  });
  it("offline never sends anything", async () => {
    const sent: unknown[] = [];
    const c = new LiveChecker(mem(), async (b) => (sent.push(b), { status: 200, json: live(), walled: false }), () => now, () => false);
    expect((await c.check(req, () => {})).kind).toBe("offline");
    expect(sent).toEqual([]);
  });
  it("a live answer is live for an hour only", async () => {
    let t = now;
    const c = new LiveChecker(mem(), async () => ({ status: 200, json: live({ checkedAt: new Date(now).toISOString() }), walled: false }), () => t, () => true);
    await c.check(req, () => {});
    expect(c.fresh(req)).not.toBeNull();
    t = now + 61 * 60_000;
    expect(c.fresh(req)).toBeNull();
  });
  it("keys put airports in order and tell searches apart", () => {
    expect(liveKey({ ...req, from: ["IAD", "BWI", "DCA"] })).toBe(liveKey(req));
    expect(liveKey({ ...req, adults: 1 })).not.toBe(liveKey(req));
  });
});

describe("words", () => {
  it("one number for searches left (C42)", () => {
    expect(leftText(19, null, now)).toBe("19 live checks left");
    expect(leftText(1, null, now)).toBe("1 live check left");
    expect(leftText(0, now + 2 * 3_600_000, now, "UTC")).toBe("No live checks left until 9:14 PM");
    expect(leftText(0, Date.UTC(2027, 0, 14, 12), now, "UTC")).toBe("No live checks left until January 14");
    expect(leftText(null, null, now)).toBe("");
  });
  it("the #verify= link still brings a passcode in Safari, and leaves the address bar", () => {
    const store = mem();
    let cleared = false;
    expect(capturePasscode("#verify=apple%20banana", store, () => (cleared = true))).toBe(true);
    expect([store.v[PASS_KEY], cleared]).toEqual(["apple banana", true]);
  });
});

describe("postLive", () => {
  it("POSTs /api/live with x-antipode-pass and redirect: manual", async () => {
    const calls: [string, RequestInit][] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: string, init: RequestInit) => (calls.push([u, init]), new Response(JSON.stringify({ status: "none" }), { headers: { "content-type": "application/json" } }))) as typeof fetch;
    try {
      const r = await postLive(() => false)(req, "pass words");
      expect(r.json?.status).toBe("none");
      expect(calls[0][0]).toBe("/api/live");
      expect(calls[0][1]).toMatchObject({ method: "POST", redirect: "manual" });
      expect((calls[0][1].headers as Record<string, string>)["x-antipode-pass"]).toBe("pass words");
      expect(JSON.parse(calls[0][1].body as string)).not.toHaveProperty("passcode"); // C46
    } finally {
      globalThis.fetch = real;
    }
  });
});
