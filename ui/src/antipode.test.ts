import { describe, expect, it } from "vitest";
import { AIRPORT_COORDS, isNested, kmToAntipode, kmToGo, ladder, stitch } from "./antipode";
import type { Fare } from "./types";

const rt = (origin: string, dest: string, price: number, depart: string, ret: string): Fare => ({
  price,
  depart,
  return: ret,
  oneWay: false,
  originAirport: origin,
  destAirport: dest,
  destCity: dest,
  destCityName: dest,
  countryCode: "AU",
  airline: "QF",
  stops: 0,
  market: "us",
  seenDaysAgo: 1,
  stale: false,
  estimate: false,
});

const place = (code: string) => AIRPORT_COORDS[code] ?? null;

describe("km to go", () => {
  it("Perth airport is 1,408 km from the antipode (±10)", () => {
    expect(Math.abs(kmToGo({ destAirport: "PER", destCity: "PER" }, place)! - 1408)).toBeLessThanOrEqual(10);
  });
  it("Melbourne airport is 3,625 km from the antipode (±10)", () => {
    expect(Math.abs(kmToGo({ destAirport: "MEL", destCity: "MEL" }, place)! - 3625)).toBeLessThanOrEqual(10);
  });
  it("uses the backend's km when sent", () => {
    expect(kmToGo({ destAirport: "MEL", destCity: "MEL", km: 3600 }, place)).toBe(3600);
  });
  it("is null for an unknown airport", () => {
    expect(kmToGo({ destAirport: "ZZZ", destCity: "ZZZ" }, () => null)).toBeNull();
  });
  it("Washington is about half the Earth's circumference away", () => {
    expect(kmToAntipode(38.907, -77.037)).toBeGreaterThan(20000);
  });
});

describe("Antipode Ladder", () => {
  it("keeps only rungs that get closer for more money", () => {
    const r = ladder([
      { price: 389, km: 13900 },
      { price: 500, km: 14500 },
      { price: 1144, km: 3625 },
    ]);
    expect(r.map((p) => p.price)).toEqual([389, 1144]);
  });
  it("a direct Melbourne fare and a stitched Melbourne + Perth trip are two rungs", () => {
    const r = ladder([
      { price: 1144, km: 3625, tickets: 1 },
      { price: 1432, km: 1408, tickets: 2 },
    ]);
    expect(r.map((p) => [p.price, p.tickets])).toEqual([
      [1144, 1],
      [1432, 2],
    ]);
  });
  it("drops a pricier option that is no closer", () => {
    expect(ladder([{ price: 900, km: 5000 }, { price: 1000, km: 5000 }]).length).toBe(1);
  });
});

describe("stitched two-ticket rungs", () => {
  const dcMel = rt("IAD", "MEL", 1144, "2027-03-04", "2027-03-18");
  it("IAD-MEL Mar 4-18 + MEL-PER Mar 6-15 is one rung equal to the sum", () => {
    const r = stitch([dcMel], [rt("MEL", "PER", 288, "2027-03-06", "2027-03-15")]);
    expect(r.length).toBe(1);
    expect(r[0].total).toBe(1144 + 288);
    expect(r[0].via).toBe("MEL");
  });
  it("MEL-PER Mar 3-10 starts before the DC ticket, so no rung", () => {
    expect(stitch([dcMel], [rt("MEL", "PER", 288, "2027-03-03", "2027-03-10")])).toEqual([]);
  });
  it("the hub ticket must leave from the hub and come back before the flight home", () => {
    expect(isNested(dcMel, rt("SYD", "PER", 1, "2027-03-06", "2027-03-15"))).toBe(false);
    expect(isNested(dcMel, rt("MEL", "PER", 1, "2027-03-06", "2027-03-18"))).toBe(false);
  });
  it("keeps the cheapest pair per destination", () => {
    const r = stitch([dcMel], [rt("MEL", "PER", 300, "2027-03-06", "2027-03-15"), rt("MEL", "PER", 250, "2027-03-07", "2027-03-14")]);
    expect(r.map((x) => x.total)).toEqual([1394]);
  });
});
