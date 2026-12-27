// The one Google Flights builder (Audit 1, 4.3; Audit 4 C59, C60), checked with a decoder of its own so the
// test doesn't share the builder's mistakes.
import { describe, expect, it } from "vitest";
import { fareGoogleUrl, googleFlightsUrl, isMixedAirline, tripGoogleUrl } from "../src/gflights";
import { decodeTfs as decode } from "./helpers/tfs";

const link = (t: string) => `/search/X?t=${t}_abc&search_date=01122026`;
// out IAD -> LIS, home LIS -> DCA
const SPLIT = link("TP17991216001799154000000425IADLIS17998092001799836000000450LISDCA");
const MIRROR = link("TP17991216001799154000000425IADLIS17998092001799836000000450LISIAD");

describe("googleFlightsUrl", () => {
  it("matches the link Google made by hand for DC to Lisbon, May 8 to 16 (Audit 4, 5.1)", () => {
    expect(googleFlightsUrl([{ from: ["BWI", "DCA", "IAD"], to: ["LIS"], date: "2027-05-08" }, { from: ["LIS"], to: ["BWI", "DCA", "IAD"], date: "2027-05-16" }], "round-trip"))
      .toBe("https://www.google.com/travel/flights/search?tfs=CBwQAhowEgoyMDI3LTA1LTA4agcIARIDQldJagcIARIDRENBagcIARIDSUFEcgcIARIDTElTGjASCjIwMjctMDUtMTZqBwgBEgNMSVNyBwgBEgNCV0lyBwgBEgNEQ0FyBwgBEgNJQURAAUgBcAGYAQE&hl=en&gl=us&curr=USD");
  });
  it("writes nothing for a city code that isn't an airport list, or a bad date", () => {
    expect(googleFlightsUrl([{ from: ["rail:WAS"], to: ["LIS"], date: "2027-05-08" }], "one-way")).toBeNull();
    expect(googleFlightsUrl([{ from: ["IAD"], to: ["LIS"], date: "May 8" }], "one-way")).toBeNull();
    expect(googleFlightsUrl([], "one-way")).toBeNull();
  });
});

describe("fareGoogleUrl", () => {
  const fare = { depart: "2027-01-05", return: "2027-01-12", originAirport: "IAD", destAirport: "LIS" };
  it("a trip home to another airport goes out as multi-city with its own four airports", () => {
    const d = decode(fareGoogleUrl({ ...fare, link: SPLIT }));
    expect(d).toEqual({ kind: 3, legs: [{ date: "2027-01-05", from: ["IAD"], to: ["LIS"] }, { date: "2027-01-12", from: ["LIS"], to: ["DCA"] }] });
  });
  it("a mirrored one stays a round trip, and the airports come from the flights", () => {
    expect(decode(fareGoogleUrl({ ...fare, originAirport: "WAS", link: MIRROR }))).toEqual({ kind: 1, legs: [{ date: "2027-01-05", from: ["IAD"], to: ["LIS"] }, { date: "2027-01-12", from: ["LIS"], to: ["IAD"] }] });
  });
  it("one way is one leg; anything it can't write falls back to the old link", () => {
    expect(decode(fareGoogleUrl({ ...fare, return: null })).kind).toBe(2);
    expect(fareGoogleUrl({ ...fare, depart: "soon" })).toMatch(/^https:\/\/www\.google\.com\/travel\/flights\?q=/);
  });
  it("2 tickets: out on one, home on the other, with both dates", () => {
    const d = decode(tripGoogleUrl([{ ...fare, return: null }, { depart: "2027-01-12", return: null, originAirport: "OPO", destAirport: "BWI" }]));
    expect(d).toEqual({ kind: 3, legs: [{ date: "2027-01-05", from: ["IAD"], to: ["LIS"] }, { date: "2027-01-12", from: ["OPO"], to: ["BWI"] }] });
  });
});

it("says Mixed airlines when the link's carrier isn't the card's (C60)", () => {
  expect([isMixedAirline("UA", MIRROR), isMixedAirline("TP", MIRROR), isMixedAirline("", MIRROR), isMixedAirline("UA", undefined)]).toEqual([true, false, false, false]);
});
