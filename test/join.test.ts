// One-way pairing for "2 tickets" complete trips (src/join.ts, src/complete.ts): real one-ways only, the
// inbound leaves after the outbound arrives, and the stay is 3-21 days for every pair (issue #11).
import { describe, expect, it } from "vitest";
import { COMPLETE_TRIPS, STAY_DAYS } from "../src/config";
import { cheapestCand, countryCands } from "../src/complete";
import { createGeo } from "../src/geo";
import { arrivalDate, bestPair, daysBetween, indexLegs } from "../src/join";
import type { Fare } from "../src/types";

const NOW = Date.UTC(2026, 11, 13, 12);
const geo = createGeo();

let n = 0;
function f(o: string, d: string, date: string, price: number, over: Partial<Fare> = {}): Fare {
  return {
    originCity: o, destCity: d, departDate: date, returnDate: null, airline: `X${n++}`, stops: 0, market: "us", priceUsd: price,
    foundAt: "2026-12-11T00:00:00.000Z", pulledAt: "2026-12-13T00:00:00.000Z", source: "out_seed", ...over,
  };
}
const out = (date: string, price: number, over: Partial<Fare> = {}) => f("WAS", "LIS", date, price, over);
const inb = (date: string, price: number, over: Partial<Fare> = {}) => f("LIS", "WAS", date, price, { source: "in_seed", ...over });
const rt = (date: string, ret: string, price: number) => f("WAS", "LIS", date, price, { returnDate: ret });
const pair = (fares: Fare[]) => {
  const idx = indexLegs(fares, NOW);
  return bestPair(idx.outOW.get("LIS") ?? [], idx.inOW.get("LIS") ?? [], STAY_DAYS.min, STAY_DAYS.max);
};

describe("pairing one-ways into a trip home", () => {
  it("the stay window is 3-21 days (issue #11: no longer 1-45)", () => {
    expect(STAY_DAYS).toEqual({ min: 3, max: 21 });
  });

  it("rejects an inbound that leaves before, on, or too soon after the outbound arrives, even if cheaper", () => {
    const p = pair([out("2027-01-10", 300), inb("2027-01-05", 50), inb("2027-01-11", 60), inb("2027-01-13", 70), inb("2027-01-20", 250)]);
    // arrival = Jan 11 (unknown duration -> next day): Jan 11 is 0 days, Jan 13 is 2 days (< 3)
    expect(p!.map((x) => x.departDate)).toEqual(["2027-01-10", "2027-01-20"]);
  });

  it("rejects a stay over 21 days", () => {
    expect(pair([out("2027-01-10", 300), inb("2027-02-20", 50)])).toBeNull();
    const p = pair([out("2027-01-10", 300), inb("2027-02-20", 50), inb("2027-02-01", 400)]);
    expect(daysBetween(arrivalDate(p![0]), p![1].departDate)).toBe(21);
  });

  it("uses departAt + duration for the arrival date (overnight flight lands next day)", () => {
    expect(arrivalDate(out("2027-01-10", 300, { departAt: "2027-01-10T22:00:00-05:00", durationToMin: 600 }))).toBe("2027-01-11");
    expect(arrivalDate(out("2027-01-10", 300, { departAt: "2027-01-10T06:00:00-05:00", durationToMin: 120 }))).toBe("2027-01-10");
  });

  it("picks the cheapest valid pair, not the cheapest legs", () => {
    const p = pair([out("2027-01-10", 100), out("2027-02-01", 150), inb("2027-01-12", 40), inb("2027-02-08", 90)]);
    expect(p!.map((x) => x.priceUsd)).toEqual([150, 90]);
  });

  it("ignores past departures, and needs a real one-way both ways", () => {
    expect(pair([out("2026-12-01", 100), inb("2026-12-10", 100)])).toBeNull();
    expect(pair([out("2027-01-10", 100)])).toBeNull();
    expect(pair([inb("2027-01-20", 100)])).toBeNull();
  });
});

describe("complete-trip candidates for a country", () => {
  const ctx = (fares: Fare[]) => ({ geo, idx: indexLegs(fares, NOW), now: NOW });

  it("the cheapest of a real round trip and a real 2-ticket pair wins", () => {
    const fares = [rt("2027-01-10", "2027-01-20", 520), out("2027-01-10", 200), inb("2027-01-20", 230)];
    const best = cheapestCand(countryCands(ctx(fares), "PT", fares.filter((x) => x.originCity === "WAS")))!;
    expect(best.kind).toBe("two-one-ways");
    expect(best.total).toBe(430);
    expect(best.fares).toHaveLength(2);
  });

  it("a one-way out with no way home gives no trip at all (never a one-way price)", () => {
    const fares = [out("2027-01-10", 127)];
    expect(countryCands(ctx(fares), "PT", fares)).toEqual([]);
  });

  it("the pairs can be switched off by one config value (round trips only)", () => {
    const fares = [rt("2027-01-10", "2027-01-20", 520), out("2027-01-10", 200), inb("2027-01-20", 230)];
    const c = COMPLETE_TRIPS as { oneWayPairs: boolean };
    const was = c.oneWayPairs;
    c.oneWayPairs = false;
    try {
      const best = cheapestCand(countryCands(ctx(fares), "PT", fares.filter((x) => x.originCity === "WAS")))!;
      expect(best.kind).toBe("round-trip");
      expect(best.total).toBe(520);
    } finally {
      c.oneWayPairs = was;
    }
  });
});
