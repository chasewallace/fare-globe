import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/export";
import { weekStart } from "../src/dates";
import { createGeo } from "../src/geo";
import type { Fare } from "../src/types";

const geo = createGeo();
const NOW = Date.parse("2026-12-13T09:00:00Z");
const fare = (o: string, d: string, depart: string, ret: string | null, price: number, over: Partial<Fare> = {}): Fare => ({
  originCity: o, destCity: d, originAirport: o === "WAS" ? "IAD" : undefined, destAirport: d === "WAS" ? undefined : d, departDate: depart, returnDate: ret,
  airline: "TP", stops: 0, market: "us", priceUsd: price, foundAt: "2026-12-10T00:00:00.000Z", pulledAt: "2026-12-13T00:00:00.000Z", source: "out_seed", ...over,
});

describe("date files (complete trips)", () => {
  it("weeks start on Monday (UTC)", () => {
    expect(weekStart("2027-01-10")).toBe("2027-01-04"); // Sunday
    expect(weekStart("2027-01-11")).toBe("2027-01-11"); // Monday
    expect(weekStart("2027-02-01")).toBe("2027-02-01");
  });

  it("keeps the cheapest complete trip per departure week, with exact depart and return dates", () => {
    const fares = [
      fare("WAS", "LIS", "2027-01-11", "2027-01-18", 700), fare("WAS", "LIS", "2027-01-13", "2027-01-20", 640), // same week RT: 640 wins
      fare("WAS", "LIS", "2027-01-12", null, 280), fare("LIS", "WAS", "2027-01-19", null, 300, { source: "in_seed" }), // 2 tickets $580: cheaper
      fare("WAS", "LIS", "2027-01-19", "2027-01-26", 610), // next week RT
      fare("WAS", "LIS", "2027-02-02", "2027-02-09", 590), // February file
      fare("WAS", "LIS", "2027-03-02", null, 120), // one-way out, no way home that month: no row
    ];
    const snap = buildSnapshot({ fares, geo, now: NOW });
    const jan = snap.files.get("dates/2027-01.json") as any;
    expect(jan.countries.PT.map((r: any) => [r.depart, r.return, r.kind, r.price])).toEqual([
      ["2027-01-12", "2027-01-19", "two-one-ways", 580],
      ["2027-01-19", "2027-01-26", "round-trip", 610],
    ]);
    expect(jan.countries.PT[0].pieces.map((p: any) => p.price)).toEqual([280, 300]);
    expect((snap.files.get("dates/2027-02.json") as any).countries.PT).toHaveLength(1);
    expect((snap.files.get("dates/2027-03.json") as any).countries.PT).toBeUndefined();
    expect(jan.names.LIS).toBe("Lisbon");
    for (const rows of Object.values(jan.countries) as any[][]) for (const r of rows) {
      expect(r.type).toBe("rt");
      expect(r.return).toBeTruthy();
      expect(r.deepLink).toMatch(/^https:\/\//);
    }
  });
});
