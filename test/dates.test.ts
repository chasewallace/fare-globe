import { describe, expect, it } from "vitest";
import { buildDateFiles, deepLinkFor, weekStart } from "../src/dates";
import { createGeo } from "../src/geo";
import type { Fare } from "../src/types";

const geo = createGeo();
const fare = (depart: string, ret: string | null, price: number, over: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: "LIS", originAirport: "IAD", destAirport: "LIS", departDate: depart, returnDate: ret, airline: "TP", stops: 0,
  market: "us", priceUsd: price, foundAt: "2026-12-10T00:00:00.000Z", pulledAt: "2026-12-13T00:00:00.000Z", source: "out_seed", ...over,
});

describe("date files", () => {
  it("weeks start on Monday (UTC)", () => {
    expect(weekStart("2027-01-10")).toBe("2027-01-04"); // Sunday
    expect(weekStart("2027-01-11")).toBe("2027-01-11"); // Monday
    expect(weekStart("2027-02-01")).toBe("2027-02-01");
  });

  it("keeps the cheapest fare per departure week per trip type, per month file, with exact dates", () => {
    const fares = [
      fare("2027-01-11", "2027-01-18", 700), fare("2027-01-13", "2027-01-20", 640), // same week RT: 640 wins
      fare("2027-01-12", null, 300), fare("2027-01-14", null, 280), // same week OW: 280 wins
      fare("2027-01-19", "2027-01-26", 610), // next week RT
      fare("2027-02-02", "2027-02-09", 590), // February file
      fare("2028-05-01", null, 100), // outside the months: dropped
    ];
    const files = buildDateFiles(new Map([["PT", fares]]), geo, ["2027-01", "2027-02"], "2026-12-13T09:00:00.000Z");
    const jan = files.get("2027-01")!;
    expect(jan.countries.PT.map((r) => [r.depart, r.return, r.type, r.price])).toEqual([
      ["2027-01-13", "2027-01-20", "rt", 640],
      ["2027-01-14", null, "ow", 280],
      ["2027-01-19", "2027-01-26", "rt", 610],
    ]);
    expect(files.get("2027-02")!.countries.PT).toHaveLength(1);
    expect(jan.names.LIS).toBe("Lisbon");
    expect(jan.generatedAt).toBe("2026-12-13T09:00:00.000Z");
  });

  it("every row has a link: Aviasales when the fare has one, else Google Flights for the same route and dates", () => {
    expect(deepLinkFor(fare("2027-01-13", null, 280, { link: "/search/WAS1301LIS1" }))).toBe("https://www.aviasales.com/search/WAS1301LIS1");
    expect(deepLinkFor(fare("2027-01-13", "2027-01-20", 640))).toMatch(/^https:\/\/www\.google\.com\/travel\/flights\?q=Flights%20from%20IAD%20to%20LIS%20on%202027-01-13%20through%202027-01-20/);
    expect(deepLinkFor(fare("2027-01-13", null, 280))).toMatch(/One%20way%20flights%20from%20IAD%20to%20LIS%20on%202027-01-13/);
  });
});
