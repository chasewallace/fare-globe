// @vitest-environment happy-dom
// Audit 4 3.5 points 7 and 8, and 3.3 step 5: what a live check tells the screen.
import { afterEach, describe, expect, it, vi } from "vitest";
import { askLive } from "./api";
import type { LiveRequest } from "./live/contract";

const req: LiveRequest = { op: "list", from: ["BWI", "DCA", "IAD"], to: ["LIS"], adults: 1, out: "2027-05-08", back: "2027-05-16" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wait = () => Promise.resolve();

afterEach(() => vi.unstubAllGlobals());

describe("askLive", () => {
  it("asks with redirect: manual, the passcode in a header and never in the body", async () => {
    const f = vi.fn(async () => json({ status: "live", flights: [] }));
    vi.stubGlobal("fetch", f);
    const r = await askLive(req, "five random words here ok", { wait });
    expect(r).toEqual({ kind: "answer", answer: { status: "live", flights: [] } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/live");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect((init.headers as Record<string, string>)["x-antipode-pass"]).toBe("five random words here ok");
    expect(String(init.body)).not.toContain("five random words");
  });
  it("tells a wrong passcode (our JSON 401) from Vercel's login (a page, or a redirect)", async () => {
    vi.stubGlobal("fetch", async () => json({ status: "denied" }, 401));
    expect(await askLive(req, "x", { wait })).toEqual({ kind: "denied" });
    vi.stubGlobal("fetch", async () => new Response("<h1>Log in to Vercel</h1>", { status: 401, headers: { "content-type": "text/html" } }));
    expect(await askLive(req, "x", { wait })).toEqual({ kind: "signed-out" });
    vi.stubGlobal("fetch", async () => new Response(null, { status: 307, headers: { location: "https://vercel.com/login" } }));
    expect(await askLive(req, "x", { wait })).toEqual({ kind: "signed-out" });
  });
  it("says offline when there's no network", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Load failed");
    });
    expect(await askLive(req, "x", { wait })).toEqual({ kind: "offline" });
  });
  it("asks again on busy, six times at most", async () => {
    const f = vi.fn(async () => json({ status: "busy" }));
    vi.stubGlobal("fetch", f);
    const r = await askLive(req, "x", { wait });
    expect(f).toHaveBeenCalledTimes(7);
    expect(r).toEqual({ kind: "answer", answer: { status: "busy" } });
    let n = 0;
    vi.stubGlobal("fetch", async () => (n++ < 2 ? json({ status: "busy" }) : json({ status: "limit", nextAt: 5 })));
    expect(await askLive(req, "x", { wait })).toEqual({ kind: "answer", answer: { status: "limit", nextAt: 5 } });
  });
  it("turns a broken answer into error, never a price", async () => {
    vi.stubGlobal("fetch", async () => new Response("{half", { status: 200, headers: { "content-type": "application/json" } }));
    expect(await askLive(req, "x", { wait })).toEqual({ kind: "answer", answer: { status: "error" } });
  });
});
