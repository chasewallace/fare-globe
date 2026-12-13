// US states (FLAGS.usStates): hit-testing on the real shapes, round-trip-only fares, list merge, and the
// state card never showing an estimate or a one-way.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildStatesGeo, isShowableStateFare, mergeByPrice, stateAt, stateListFares, stateShown, statesCoverageText } from "./states";
import { stateHtml } from "./state-views";
import type { Fare, StatesResponse } from "./types";
import { FLAGS, homeHtml, rowHtml } from "./views";

const ROOT = join(import.meta.dirname, "..", "..");
const geo = buildStatesGeo(JSON.parse(readFileSync(join(ROOT, "ui", "data", "us-states-10m.json"), "utf8")));
const snapshot = JSON.parse(readFileSync(join(ROOT, "public", "api", "states.json"), "utf8")) as StatesResponse;

const rt = (st: string, price: number, depart: string, ret: string, over: Partial<Fare> = {}): Fare =>
  ({
    originAirport: "IAD", destAirport: "XXX", destCity: "XXX", destCityName: "Somewhere", countryCode: "US", price, depart, return: ret,
    oneWay: false, estimate: false, airline: "XX", stops: 0, seenDaysAgo: 0, market: "us", state: st, ...over,
  }) as Fare;

describe("state shapes", () => {
  it("has the 50 states and finds the state under a city", () => {
    expect(geo.shapes.size).toBe(50);
    const at: [number, number, string][] = [
      [-80.19, 25.76, "FL"], // Miami
      [-118.24, 34.05, "CA"], // Los Angeles
      [-157.86, 21.31, "HI"], // Honolulu
      [-149.9, 61.22, "AK"], // Anchorage
      [-104.99, 39.74, "CO"], // Denver
      [-73.99, 40.73, "NY"], // Manhattan
      [-71.41, 41.82, "RI"], // Providence
      [-75.55, 39.74, "DE"], // Wilmington
    ];
    for (const [lng, lat, st] of at) expect(stateAt(geo, lng, lat)).toBe(st);
    expect(stateAt(geo, -0.12, 51.5)).toBeNull(); // London
    expect(stateAt(geo, -77.03, 38.9)).toBeNull(); // Washington DC is not a state
  });
});

describe("state fares", () => {
  const doc: StatesResponse = {
    asOf: "2026-12-13T06:00:00Z",
    states: {
      FL: { name: "Florida", cheapestRoundTrip: rt("FL", 80, "2027-01-04", "2027-01-08"), fares: [rt("FL", 80, "2027-01-04", "2027-01-08"), rt("FL", 120, "2027-03-01", "2027-03-05")] },
      TX: { name: "Texas", cheapestRoundTrip: rt("TX", 99, "2027-01-04", "2027-01-08", { estimate: true }), fares: [rt("TX", 99, "2027-01-04", "2027-01-08", { estimate: true })] },
      CA: { name: "California", cheapestRoundTrip: null, fares: [rt("CA", 60, "2027-01-04", "2027-01-04", { oneWay: true, return: null })] },
    },
  };

  it("only a real, complete round trip is showable", () => {
    expect(isShowableStateFare(rt("FL", 80, "2027-01-04", "2027-01-08"))).toBe(true);
    expect(isShowableStateFare(rt("FL", 80, "2027-01-04", "2027-01-08", { estimate: true }))).toBe(false);
    expect(isShowableStateFare(rt("FL", 80, "2027-01-04", "2027-01-08", { oneWay: true, return: null }))).toBe(false);
    expect(isShowableStateFare(null)).toBe(false);
  });

  it("every state is in the map; estimates and one-ways stay grey", () => {
    const m = stateShown(doc, null);
    expect(m.size).toBe(50);
    expect(m.get("FL")?.price).toBe(80);
    expect(m.get("TX")).toBeNull();
    expect(m.get("CA")).toBeNull();
    expect(m.get("WY")).toBeNull();
    expect(statesCoverageText(m)).toBe("Round-trip fares for 1 of 50 states");
  });

  it("with dates, matches the state's own round trips client-side", () => {
    const mar = stateShown(doc, { d: "2027-03-01", r: null, flex: 0 });
    expect(mar.get("FL")?.price).toBe(120);
    const jun = stateShown(doc, { d: "2027-06-01", r: null, flex: 0 });
    expect(jun.get("FL")).toBeNull();
  });

  it("merges into the ranked list by price, countries first on a tie", () => {
    const country = (cc: string, price: number) => ({ ...rt("", price, "2027-01-04", "2027-01-08"), state: undefined, countryCode: cc }) as Fare;
    const merged = mergeByPrice([country("MX", 80), country("PT", 300)], stateListFares(stateShown(doc, null)));
    expect(merged.map((f) => f.state ?? f.countryCode)).toEqual(["MX", "FL", "PT"]);
  });
});

describe("state card and list", () => {
  it("shows a state's real round trip, and nothing estimated", () => {
    const m = stateShown(snapshot, null);
    const [st, fare] = [...m].find(([, f]) => f)!;
    const html = stateHtml({ st, doc: snapshot, shown: fare, trip: "rt", filter: null, loading: false });
    expect(html).toContain(snapshot.states[st].name);
    expect(html).toContain("United States");
    expect(html).not.toMatch(/Estimate/i);
    expect(html).not.toMatch(/One way/);
  });

  it("a state without a real round trip says so, with no price", () => {
    const m = stateShown(snapshot, null);
    const st = [...m].find(([, f]) => !f)![0];
    const html = stateHtml({ st, doc: snapshot, shown: null, trip: "rt", filter: null, loading: false });
    expect(html).toContain("No recent round trip");
    expect(html).not.toContain("$");
  });

  it("labels it a round trip in one-way view", () => {
    const fl = stateShown(snapshot, null).get("FL")!;
    expect(stateHtml({ st: "FL", doc: snapshot, shown: fl, trip: "ow", filter: null, loading: false })).toContain("round trip");
  });

  it("a state row opens the state card", () => {
    const fl = stateShown(snapshot, null).get("FL")!;
    expect(rowHtml(fl, 1)).toContain('data-action="state" data-st="FL"');
    expect(rowHtml(fl, 1)).toContain("Florida");
  });

  it("the flag is off by default and the home list has no states unless given them", () => {
    expect(FLAGS.usStates).toBe(false);
    const base = { view: "anywhere", trip: "rt", shown: new Map(), dates: null, flex: 0, globe: null, fares: [], otherFares: [], loading: false, error: null, cached: false, fixtures: false } as any;
    expect(homeHtml(base)).not.toContain("US states");
  });

  it("the committed snapshot has real round trips for some states and none estimated", () => {
    const m = stateShown(snapshot, null);
    const n = [...m.values()].filter(Boolean).length;
    expect(n).toBe(snapshot.coverage!.withRoundTrip);
    expect(n).toBeGreaterThan(0);
  });
});
