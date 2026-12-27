// What a fare's link says about its flights (Audit 1, 4.3 and 4.4; Audit 4 C22, C23, C66).
import { describe, expect, it } from "vitest";
import { createGeo } from "../src/geo";
import { airportChanges, arrivalDate, capMinutes, changesOf, fitOf, landingDays, linkCarrier, parseItinerary, statedBags, stopsOf } from "../src/itinerary";

const geo = createGeo();
const PT = "/search/WAS2203LIS29031?t=LX18057312001805796600000850DCAYULLIS18063351001806425100001800LISZRHIAD_2f21c7ddf405fe953db8083968affa31_35570&search_date=08122026&static_fare_key=TY%7CP0%7CH0%7CL0%7CCH0%7CR0%7CTBC0";
/** A link with one direction: epoch seconds of the local clock times, minutes, airports. */
const one = (dep: string, arr: string, minutes: number, airports: string, carrier = "BA") =>
  `/search/X?t=${carrier}${Date.parse(dep + "Z") / 1000}${Date.parse(arr + "Z") / 1000}${String(minutes).padStart(6, "0")}${airports}_abc&search_date=01122026`;

describe("parseItinerary", () => {
  it("reads both directions, as local clock times", () => {
    const [out, back] = parseItinerary(PT)!;
    expect(out).toEqual({ departs: "2027-03-22T16:00", arrives: "2027-03-23T10:10", minutes: 850, airports: ["DCA", "YUL", "LIS"] });
    expect(back.airports).toEqual(["LIS", "ZRH", "IAD"]);
    expect(linkCarrier(PT)).toBe("LX");
  });
  it("anything it can't read whole is null, never a guess", () => {
    for (const l of [undefined, null, "", "/search/X?t=LX123", "/search/X?t=LX1805731200180579660000085DCAYUL", "/search/X?foo=1"]) expect(parseItinerary(l)).toBeNull();
    expect(linkCarrier("/search/X")).toBeNull();
  });
});

describe("stops and airport changes (C23)", () => {
  it("an airport change by road is one change, not a stop", () => {
    const leg = parseItinerary(one("2027-02-01T18:00", "2027-02-02T13:00", 900, "IADLHRSTNRAK"))![0];
    expect(airportChanges(leg, geo)).toEqual([["LHR", "STN"]]);
    expect([leg.airports.length - 2, stopsOf(leg, geo)]).toEqual([2, 1]);
  });
  it("Orly to Beauvais counts as a change (BVA's coordinates were swapped)", () => {
    const leg = parseItinerary(one("2027-02-01T18:00", "2027-02-02T13:00", 900, "IADORYBVARAK"))![0];
    expect(airportChanges(leg, geo)).toEqual([["ORY", "BVA"]]);
    expect(changesOf(one("2027-02-01T18:00", "2027-02-02T13:00", 900, "IADORYBVARAK"), geo)).toEqual([[["ORY", "BVA"]]]);
    expect(changesOf(PT, geo)).toBeNull();
  });
  it("a real connection is a stop", () => expect(stopsOf(parseItinerary(PT)![0], geo)).toBe(1));
});

describe("landing days (C66)", () => {
  it("says +1 from the link's own clocks, and falls back with room to spare", () => {
    expect(landingDays(parseItinerary(PT)![0])).toBe(1);
    expect(arrivalDate({ link: PT, departDate: "2027-03-22", stops: 1 })).toBe("2027-03-23");
    expect(arrivalDate({ departDate: "2027-03-22", stops: 0 })).toBe("2027-03-23");
    expect(arrivalDate({ departDate: "2027-03-22", stops: 1 })).toBe("2027-03-24");
    expect(arrivalDate({ departDate: "2027-03-22", stops: -1 })).toBe("2027-03-24");
  });
});

describe("fit (C22)", () => {
  const miles = 3600;
  it("0 a trip you'd take, 1 times unknown, 2 long, 2+ stops or a road change", () => {
    expect(fitOf(one("2027-02-01T18:00", "2027-02-02T07:00", 480, "IADLIS"), miles, geo)).toBe(0);
    expect(fitOf(PT, miles, geo)).toBe(2); // 30 hours home
    expect(fitOf(undefined, miles, geo)).toBe(1);
    expect(fitOf(one("2027-02-01T18:00", "2027-02-02T13:00", 900, "IADORDLHRLIS"), miles, geo)).toBe(2); // two stops
    expect(fitOf(one("2027-02-01T18:00", "2027-02-02T13:00", capMinutes(miles) + 1, "IADLIS"), miles, geo)).toBe(2); // too long
    expect(fitOf(one("2027-02-01T18:00", "2027-02-02T13:00", 900, "IADLHRSTNRAK"), miles, geo)).toBe(2); // by road: never 0
  });
});

it("reads the bags the seller stated, and nothing it can't", () => {
  expect(statedBags(PT)).toEqual({ carryOn: false, checked: 0 });
  expect(statedBags("/search/X?static_fare_key=TY%7CP0%7CH1%7CL1_2%7CCH0")).toEqual({ carryOn: true, checked: 2 });
  expect([statedBags(undefined), statedBags("/search/X?static_fare_key=%E0%A4%A")]).toEqual([null, null]);
});
