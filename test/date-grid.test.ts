import { describe, expect, it } from "vitest";
import { buildGridFiles, isCompleteRoundTrip, linkEndAirport } from "../src/date-grid";
import { createGeo } from "../src/geo";
import { indexLegs } from "../src/join";
import type { Fare } from "../src/types";

const geo = createGeo();
const fare = (depart: string, ret: string | null, price: number, over: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: "LIS", originAirport: "IAD", destAirport: "LIS", departDate: depart, returnDate: ret, airline: "TP", stops: 0,
  market: "us", priceUsd: price, foundAt: "2026-12-10T00:00:00.000Z", pulledAt: "2026-12-13T00:00:00.000Z", source: "out_seed", ...over,
});
// Real link shapes from the snapshot: t= lists the segments, the last three letters are where the trip ends.
const backToIad = "/search/WAS1003LIS20031?t=TP18047142001804807200001010IADLIS18055404001805650200002310LISIAD_abc&search_date=06122026";
const backToBwi = "/search/BWI1412MIA17121?t=F917972743801797284760000173BWIMIA17975311201797540840000162MIABWI_4586&search_date=11122026";
const backToJfk = "/search/WAS1003LIS20031?t=TP18047142001804807200001010IADLIS18055404001805650200002310LISJFK_abc&search_date=06122026";

describe("complete round trips from DC", () => {
  it("reads where a linked itinerary ends", () => {
    expect(linkEndAirport(backToIad)).toBe("IAD");
    expect(linkEndAirport(backToBwi)).toBe("BWI");
    expect(linkEndAirport(backToJfk)).toBe("JFK");
    expect(linkEndAirport("/search/WAS1301LIS1")).toBeUndefined();
    expect(linkEndAirport(undefined)).toBeUndefined();
  });

  it("needs a return date, a DC origin and, when the link shows it, a return to DCA, IAD or BWI", () => {
    expect(isCompleteRoundTrip(fare("2027-03-10", "2027-03-20", 600, { link: backToIad }))).toBe(true);
    expect(isCompleteRoundTrip(fare("2027-03-10", "2027-03-20", 600))).toBe(true); // no itinerary in the link: the API's round trip from home
    expect(isCompleteRoundTrip(fare("2027-03-10", null, 300))).toBe(false); // one-way
    expect(isCompleteRoundTrip(fare("2027-03-10", "2027-03-20", 600, { link: backToJfk }))).toBe(false); // ends in New York
    expect(isCompleteRoundTrip(fare("2027-03-10", "2027-03-01", 600))).toBe(false); // back before leaving
    expect(isCompleteRoundTrip(fare("2027-03-10", "2027-03-20", 600, { originCity: "NYC", originAirport: "JFK" }))).toBe(false);
    expect(isCompleteRoundTrip(fare("2027-03-10", "2027-03-20", 600, { originCity: "BWI", originAirport: "BWI", link: backToBwi }))).toBe(true);
  });
});

describe("grid files", () => {
  it("keep the cheapest complete round trip per depart/return pair, across the country's cities, as compact cells", () => {
    const fares = [
      fare("2027-03-10", "2027-03-20", 700),
      fare("2027-03-10", "2027-03-20", 640, { destCity: "OPO", destAirport: "OPO", foundAt: "2026-12-08T00:00:00.000Z" }), // cheaper city wins
      fare("2027-03-10", "2027-03-17", 610),
      fare("2027-03-12", "2027-03-20", 590, { link: backToJfk }), // not back to DC: no cell, no guess
      fare("2027-03-12", null, 280), // one-way: not a cell
      fare("2027-02-02", "2027-02-09", 560, { originAirport: "BWI", originCity: "BWI" }),
    ];
    const files = buildGridFiles(new Map([["PT", fares]]), geo, "2026-12-13T09:00:00.000Z");
    const pt = files.get("PT")!;
    expect(pt.cells).toEqual([
      ["2027-02-02", "2027-02-09", 560, "2026-12-10", "LIS", "BWI"],
      ["2027-03-10", "2027-03-17", 610, "2026-12-10", "LIS", "IAD"],
      ["2027-03-10", "2027-03-20", 640, "2026-12-08", "OPO", "IAD"],
    ]);
    expect(pt.names).toEqual({ LIS: "Lisbon", OPO: "Porto" });
    expect(pt.generatedAt).toBe("2026-12-13T09:00:00.000Z");
  });

  it("writes no file for a country with no complete round trip", () => {
    const files = buildGridFiles(new Map([["PT", [fare("2027-03-12", null, 280)]]]), geo, "2026-12-13T09:00:00.000Z");
    expect(files.has("PT")).toBe(false);
  });

  it("on a tie keeps the fresher sighting", () => {
    const files = buildGridFiles(
      new Map([["PT", [fare("2027-03-10", "2027-03-20", 600), fare("2027-03-10", "2027-03-20", 600, { destAirport: "OPO", destCity: "OPO", foundAt: "2026-12-12T00:00:00.000Z" })]]]),
      geo,
      "2026-12-13T09:00:00.000Z",
    );
    expect(files.get("PT")!.cells[0][3]).toBe("2026-12-12");
  });

  it("adds 2 tickets cells: a real one-way out plus a real one-way home 3-21 days later, priced as the two fares added", () => {
    const out = fare("2027-03-10", null, 280, { foundAt: "2026-12-09T00:00:00.000Z" });
    const back = (day: string, price: number) => fare(day, null, price, { originCity: "LIS", originAirport: "LIS", destCity: "WAS", destAirport: "IAD" });
    const home = [back("2027-03-20", 300), back("2027-03-11", 100) /* 1 night: too short */, back("2027-04-30", 100) /* 51 nights: too long */];
    const rt = fare("2027-03-10", "2027-03-20", 640); // dearer than the 2 tickets for the same dates
    const all = [out, ...home, rt];
    const files = buildGridFiles(new Map([["PT", [out, rt]]]), geo, "2026-12-13T09:00:00.000Z", indexLegs(all, Date.parse("2026-12-13T09:00:00Z")));
    expect(files.get("PT")!.cells).toEqual([
      ["2027-03-10", "2027-03-20", 580, "2026-12-09", "LIS", "IAD", [["IAD", "LIS", "2027-03-10", 280], ["LIS", "IAD", "2027-03-20", 300]]],
    ]);
    // without the index: round trips only
    expect(buildGridFiles(new Map([["PT", [out, rt]]]), geo, "2026-12-13T09:00:00.000Z").get("PT")!.cells).toEqual([["2027-03-10", "2027-03-20", 640, "2026-12-10", "LIS", "IAD"]]);
  });
});
