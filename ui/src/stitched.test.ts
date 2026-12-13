import { describe, expect, test } from "vitest";
import { validStitched } from "./views";
import type { Fare, Stitched } from "./types";

const rt = (origin: string, dest: string, depart: string, ret: string, price: number): Fare => ({
  price, depart, return: ret, oneWay: false, originAirport: origin, destAirport: dest, destCity: dest, destCityName: dest,
  countryCode: "AU", airline: "QF", stops: 1, market: "us", seenDaysAgo: 1, stale: false, estimate: false,
});

describe("validStitched", () => {
  const outer = rt("IAD", "MEL", "2027-03-04", "2027-03-18", 1144);
  test("keeps a nested rung whose total is the sum", () => {
    const x: Stitched = { legs: [outer, rt("MEL", "PER", "2027-03-06", "2027-03-15", 288)], total: 1432, via: "MEL" };
    expect(validStitched([x])).toHaveLength(1);
  });
  test("drops a rung that leaves before the first ticket lands", () => {
    const x: Stitched = { legs: [outer, rt("MEL", "PER", "2027-03-03", "2027-03-10", 288)], total: 1432, via: "MEL" };
    expect(validStitched([x])).toHaveLength(0);
  });
  test("drops a rung whose total isn't the sum of its tickets", () => {
    const x: Stitched = { legs: [outer, rt("MEL", "PER", "2027-03-06", "2027-03-15", 288)], total: 1300, via: "MEL" };
    expect(validStitched([x])).toHaveLength(0);
  });
  test("no rungs when the backend sends none", () => expect(validStitched(undefined)).toEqual([]));
});
