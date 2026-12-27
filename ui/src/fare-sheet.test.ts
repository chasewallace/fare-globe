// The fare sheet's price states (Audit 2, 4.6 and 4.7; Audit 4 C29 to C35, C54, C55, C57 to C65, C142).
import { beforeEach, describe, expect, it } from "vitest";
import { aviasalesAnyDc, bagsText, fareSheetHtml, flagsOf, liveParts, setLiveCtx, shortTime, statedBags, tripOf, type SheetModel } from "./fare-sheet";
import { LiveChecker, listRequest, PASS_KEY, type Post } from "./live/client";
import type { LiveAnswer } from "./live/contract";
import type { Fare } from "./types";

const now = Date.UTC(2026, 11, 27, 19, 14);
const ago = (d: number) => new Date(now - d * 86_400_000).toISOString();
const fare = (o: Partial<Fare> = {}): Fare =>
  ({ price: 389, depart: "2027-05-08", return: "2027-05-16", oneWay: false, originAirport: "IAD", destAirport: "LIS", destCity: "LIS", destCityName: "Lisbon", countryCode: "PT", airline: "TP", stops: 0, market: "us", seenDaysAgo: 2, stale: false, seenAt: ago(2), ...o }) as Fare;
const mem = (v: Record<string, string> = {}) => ({ getItem: (k: string) => v[k] ?? null, setItem: (k: string, x: string) => void (v[k] = x), removeItem: (k: string) => void delete v[k] });

let answer: Awaited<ReturnType<Post>> = { status: 200, json: null, walled: false };
let online = true;
let checker: LiveChecker;
beforeEach(() => {
  online = true;
  checker = new LiveChecker(mem({ [PASS_KEY]: "words" }), async () => answer, () => now, () => online, async () => {});
  setLiveCtx({ checker, signedOut: () => false, online: () => online, pickedOut: new Map(), pickedHome: new Map() });
});
const model = (f: Fare | null, o: Partial<SheetModel> = {}): SheetModel => ({ fare: f, trip: tripOf(f), why: f ? null : "never", rare: false, now, ...o });
const leg = (from: string, to: string, departs: string, arrives: string) => ({ from, to, departs, arrives, minutes: 425, airline: "TAP", number: "TP 218", layover: null });

describe("before a check", () => {
  it("price, then its age; both flights; Check live; Google and Aviasales in ⋯", () => {
    const html = fareSheetHtml(model(fare()), { name: "Lisbon", code: "LIS" });
    expect(html.indexOf("$389")).toBeLessThan(html.indexOf("Cached · 2 days ago"));
    expect(html.indexOf("Cached · 2 days ago")).toBeLessThan(html.indexOf("Flight out"));
    expect(html.indexOf("Flight out")).toBeLessThan(html.indexOf("Flight home"));
    expect(html).toContain('data-action="check-live"');
    expect(html).toMatch(/<details class="fs-more">[\s\S]*Google Flights[\s\S]*Aviasales, any DC airport/);
    expect(html).toContain("Bags not stated"); // C65
    expect(html).not.toMatch(/verified|estimate/i);
  });
  it("no price when it's too old, or never seen, and Check live still works (C29)", () => {
    const old = fare({ seenAt: ago(8) });
    const p = liveParts(model(null, { trip: tripOf(old), why: "old" }));
    expect([p.price, p.line]).toEqual(["", "No price seen in 7 days"]);
    expect(p.button).toContain('data-action="check-live"');
    expect(liveParts(model(null, { trip: null, why: "never" })).line).toBe("No price seen yet");
  });
  it("two travellers: a cached price is per person (C35)", () => {
    checker.setAdults(2);
    expect(liveParts(model(fare())).price).toContain("$389 each");
  });
  it("offline: the age, and Check live off", () => {
    online = false;
    const p = liveParts(model(fare()));
    expect(p.line).toBe("Offline · seen 2 days ago");
    expect(p.button).toContain("disabled");
  });
  it("a 2-ticket trip says it takes 2 searches", () => {
    const a = fare({ oneWay: true, return: null }), b = fare({ oneWay: true, return: null, originAirport: "LIS", destAirport: "DCA", depart: "2027-05-16" });
    expect(liveParts(model(fare({ trip: { kind: "two-one-ways", pieces: [a, b], googleFlightsUrl: "" } }))).button).toContain("Check live · 2 searches");
  });
});

describe("after a check", () => {
  const check = async (f: Fare, a: LiveAnswer | null, walled = false) => {
    answer = { status: a ? 200 : 401, json: a, walled };
    await checker.check(listRequest(tripOf(f)!, checker.adults()), () => {});
    return liveParts(model(f));
  };
  it("live, round trip: from $402, the time, and Pick a flight home", async () => {
    const p = await check(fare(), { status: "live", checkedAt: new Date(now - 60_000).toISOString(), flights: [{ price: 402, next: "dep", legs: [leg("IAD", "LIS", "2027-05-08T22:15", "2027-05-09T10:20")] }] });
    expect(p.price).toContain("from $402");
    expect(p.line).toMatch(/Live · \d{1,2}:\d{2} [AP]M/);
    expect(p.button).toContain("Pick a flight home");
    expect(p.flights).toContain("10:15p → 10:20a<sup>+1</sup>");
  });
  it("live one way: the price and flights come from the same answer, with was $389", async () => {
    const f = fare({ oneWay: true, return: null });
    const p = await check(f, { status: "live", checkedAt: new Date(now).toISOString(), flights: [{ price: 412, next: null, legs: [leg("DCA", "LIS", "2027-05-08T08:00", "2027-05-08T20:00")] }] });
    expect(p.price).toContain("$412");
    expect(p.line).toContain("was $389");
    expect(p.flights).toContain("DCA → LIS");
  });
  it("each status says what A2 4.7 says", async () => {
    expect((await check(fare(), { status: "none", checkedAt: new Date(now).toISOString() })).line).toMatch(/^No flights found · /);
    expect((await check(fare(), { status: "off" })).status).toContain("Live checks aren't set up");
    expect((await check(fare(), { status: "denied" })).button).toContain("Enter passcode");
    expect((await check(fare(), { status: "limit", nextAt: Date.UTC(2027, 0, 14, 10, 30) })).status).toContain("No live checks left until January 14");
    expect((await check(fare(), { status: "error" })).status).toContain("Couldn't check. Price is from 2 days ago");
    const out = await check(fare(), null, true);
    expect([out.status.includes("Sign in to check live"), out.button.includes("sign-in")]).toEqual([true, true]);
  });
});

describe("pieces", () => {
  it("bags only from what the seller stated", () => {
    expect(statedBags("/x?static_fare_key=AB%7CH1%7CL1_2")).toEqual({ carryOn: true, checked: 2 });
    expect(bagsText("/x?static_fare_key=AB%7CH1%7CL0")).toBe("Carry-on included");
    expect(bagsText(undefined)).toBe("Bags not stated");
  });
  it("flags only when true", () => {
    const a = fare({ oneWay: true, originAirport: "DCA" }), b = fare({ oneWay: true, destAirport: "IAD" });
    expect(flagsOf(fare({ trip: { kind: "two-one-ways", pieces: [a, b], googleFlightsUrl: "" } }), true)).toEqual(["2 tickets, booked separately", "Home to IAD, not DCA", "Rare find · check live"]);
    expect(flagsOf(fare(), false)).toEqual([]);
  });
  it("Aviasales from any DC airport, and 12-hour times", () => {
    expect(aviasalesAnyDc(fare())).toBe("https://www.aviasales.com/search/WAS0805LIS16051");
    expect([shortTime("2027-05-08T00:05"), shortTime("2027-05-08T12:30")]).toEqual(["12:05a", "12:30p"]);
  });
});
