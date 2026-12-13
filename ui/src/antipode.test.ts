import { describe, expect, it } from "vitest";
import { AIRPORT_COORDS, kmToAntipode, kmToGo, ladder } from "./antipode";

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
