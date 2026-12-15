// Verify live on the trip card (FLAGS.verifyLive). The function is faked; nothing here reaches SerpApi.
import { describe, expect, it } from "vitest";
import type { Fare } from "./types";
import { FLAGS } from "./views";
import { CACHE_MS, capturePasscode, type KV, PASS_KEY, parseTripAttr, type TripQuery, tripQueryFor, type VerifyResult, VerifyLive, verifyHtml } from "./verify-live";

const fare = (over: Partial<Fare> = {}): Fare =>
  ({
    price: 612, depart: "2027-02-03", return: "2027-02-12", oneWay: false, originAirport: "IAD", destAirport: "LIS", destCity: "LIS",
    destCityName: "Lisbon", countryCode: "PT", airline: "TP", stops: 0, market: "us", seenDaysAgo: 2, ...over,
  }) as Fare;

const twoTickets = fare({
  price: 590,
  trip: {
    kind: "two-one-ways",
    googleFlightsUrl: "https://www.google.com/travel/flights?q=x",
    pieces: [
      fare({ price: 280, oneWay: true, return: null, originAirport: "IAD", destAirport: "LIS", depart: "2027-02-03" }),
      fare({ price: 310, oneWay: true, return: null, originAirport: "LIS", destAirport: "DCA", depart: "2027-02-12" }),
    ],
  },
});

function memStore(init: Record<string, string> = {}): KV & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => void (data[k] = String(v)),
    removeItem: (k) => void delete data[k],
  };
}

/** A fake /api/verify that answers from a list and records what it was sent. */
function fakePost(answers: VerifyResult[]) {
  const sent: unknown[] = [];
  const post = async (body: unknown) => {
    sent.push(body);
    const json = answers.shift() ?? { status: "error" };
    return { status: 200, json };
  };
  return { post, sent };
}

const NOW = Date.parse("2026-12-13T19:00:00Z");
const RT: TripQuery = { kind: "rt", legs: [{ from: "IAD", to: "LIS", date: "2027-02-03" }], ret: "2027-02-12" };
const live = (price: number): VerifyResult => ({ status: "live", price, checkedAt: new Date(NOW).toISOString(), legs: [], cached: false });

describe("which trip a card checks", () => {
  it("a round trip is one search for the same airports and both dates; 2 tickets are its two one-ways", () => {
    expect(tripQueryFor(fare())).toEqual(RT);
    expect(tripQueryFor(twoTickets)).toEqual({
      kind: "ow2",
      legs: [{ from: "IAD", to: "LIS", date: "2027-02-03" }, { from: "LIS", to: "DCA", date: "2027-02-12" }],
    });
    expect(tripQueryFor(fare({ return: null }))).toBeNull(); // nothing to check without the day home
    expect(tripQueryFor(fare({ originAirport: undefined }))).toBeNull();
  });

  it("the button's trip is checked again before it is sent", () => {
    expect(parseTripAttr(JSON.stringify(RT))).toEqual(RT);
    expect(parseTripAttr(JSON.stringify({ ...RT, legs: [{ from: "IAD", to: "LIS", date: "soon" }] }))).toBeNull();
    expect(parseTripAttr("not json")).toBeNull();
    expect(parseTripAttr(undefined)).toBeNull();
  });
});

describe("the passcode", () => {
  it("comes once in #verify=, stays on the device and leaves the address bar", () => {
    const store = memStore();
    let cleared = 0;
    expect(capturePasscode("#verify=open%20sesame", store, () => cleared++)).toBe(true);
    expect(store.data[PASS_KEY]).toBe("open sesame");
    expect(cleared).toBe(1);
    expect(capturePasscode("#about", store, () => cleared++)).toBe(false);
    expect(capturePasscode("#verify=", store, () => cleared++)).toBe(false);
    expect(cleared).toBe(1);
  });

  it("without a passcode the function is never asked, and the card shows only Check live", async () => {
    const f = fakePost([]);
    const v = new VerifyLive(memStore(), f.post, () => NOW);
    expect(await v.ping()).toBe(false);
    expect(f.sent.length).toBe(0);
    expect(verifyHtml(fare(), v, true)).toBe("");
  });

  it("a wrong passcode is dropped from the device", async () => {
    const store = memStore({ [PASS_KEY]: "old" });
    const v = new VerifyLive(store, fakePost([{ status: "denied" }]).post, () => NOW);
    expect(await v.ping()).toBe(false);
    expect(store.data[PASS_KEY]).toBeUndefined();
  });

  it("not set up in Vercel means no button", async () => {
    const v = new VerifyLive(memStore({ [PASS_KEY]: "p" }), fakePost([{ status: "off" }]).post, () => NOW);
    expect(await v.ping()).toBe(false);
    expect(verifyHtml(fare(), v, true)).toBe("");
  });
});

describe("a check", () => {
  it("is off by default", () => {
    expect(FLAGS.verifyLive).toBe(false);
  });

  it("shows the button, then Checking, then the live price and the time; a second tap in the hour costs nothing", async () => {
    const store = memStore({ [PASS_KEY]: "p" });
    const f = fakePost([{ status: "ready" }, live(612)]);
    let now = NOW;
    const v = new VerifyLive(store, f.post, () => now);
    expect(await v.ping()).toBe(true);
    expect(verifyHtml(fare(), v, true)).toContain(">Verify live</button>");
    expect(verifyHtml(fare(), v, false)).toBe("");

    const seen: string[] = [];
    await v.verify(RT, () => seen.push(verifyHtml(fare(), v, true)));
    expect(seen[0]).toContain("Checking live…");
    expect(f.sent[1]).toEqual({ passcode: "p", trip: RT });
    expect(verifyHtml(fare(), v, true)).toContain("Live $612, same as shown · checked ");

    await v.verify(RT);
    expect(f.sent.length).toBe(2);
    // kept on the device: a reload within the hour still shows it without asking
    const again = new VerifyLive(store, f.post, () => now);
    again.ready = true;
    expect(verifyHtml(fare(), again, true)).toContain("Live $612");
    now = NOW + CACHE_MS;
    expect(verifyHtml(fare(), again, true)).toContain(">Verify live</button>");
  });

  it("says when the live price differs, when the trip is gone, and when the month's checks are used up", async () => {
    const store = memStore({ [PASS_KEY]: "p" });
    const gone: VerifyResult = { status: "gone", checkedAt: new Date(NOW).toISOString(), cached: false };
    const v = new VerifyLive(store, fakePost([live(655), gone, { status: "limit", used: 240 }]).post, () => NOW);
    v.ready = true;
    await v.verify(RT);
    expect(verifyHtml(fare(), v, true)).toContain("Live now $655 · checked ");
    await v.verify(tripQueryFor(twoTickets)!);
    expect(verifyHtml(twoTickets, v, true)).toContain("Gone: no flights for these dates now");
    await v.verify(tripQueryFor(fare({ depart: "2027-03-01", return: "2027-03-08" }))!);
    expect(verifyHtml(fare({ depart: "2027-03-01", return: "2027-03-08" }), v, true)).toContain("This month's live checks are used up. Check live still works.");
  });

  it("names the source and says when the return flight wasn't picked", async () => {
    const store = memStore({ [PASS_KEY]: "p" });
    const serp: VerifyResult = { ...live(612), sources: ["serpapi"], returnMatched: false } as VerifyResult;
    const ign: VerifyResult = { ...live(655), sources: ["ignav"], returnMatched: true } as VerifyResult;
    const v = new VerifyLive(store, fakePost([serp, ign]).post, () => NOW);
    v.ready = true;
    await v.verify(RT);
    const a = verifyHtml(fare(), v, true);
    expect(a).toContain("Live $612, same as shown · return flight not picked yet · checked ");
    expect(a).toContain(" · Google Flights</span>");
    const other = fare({ depart: "2027-03-01", return: "2027-03-08" });
    await v.verify(tripQueryFor(other)!);
    const b = verifyHtml(other, v, true);
    expect(b).not.toContain("return flight not picked");
    expect(b).toContain(" · Ignav</span>");
  });

  it("an error offers Try again and is not kept", async () => {
    const store = memStore({ [PASS_KEY]: "p" });
    const f = fakePost([{ status: "error" }, live(612)]);
    const v = new VerifyLive(store, f.post, () => NOW);
    v.ready = true;
    await v.verify(RT);
    expect(verifyHtml(fare(), v, true)).toContain("Couldn't check live just now.");
    expect(verifyHtml(fare(), v, true)).toContain(">Try again</button>");
    await v.verify(RT);
    expect(f.sent.length).toBe(2);
    expect(verifyHtml(fare(), v, true)).toContain("Live $612");
  });

  it("a passcode refused mid-check hides the button and forgets the passcode", async () => {
    const store = memStore({ [PASS_KEY]: "p" });
    const v = new VerifyLive(store, fakePost([{ status: "denied" }]).post, () => NOW);
    v.ready = true;
    await v.verify(RT);
    expect(store.data[PASS_KEY]).toBeUndefined();
    expect(verifyHtml(fare(), v, true)).toBe("");
  });
});
