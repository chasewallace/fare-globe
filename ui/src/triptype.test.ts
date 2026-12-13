import { describe, expect, it } from "vitest";
import { faresForTrip, otherTypeLabel, rankedShown, shownFor, shownMap } from "./triptype";
import type { Fare, GlobeResponse } from "./types";

const fare = (cc: string, price: number, oneWay: boolean): Fare => ({
  price, depart: "2027-02-01", return: oneWay ? null : "2027-02-10", oneWay, originAirport: "IAD", destAirport: "XXX", destCity: "XXX",
  destCityName: "X", countryCode: cc, airline: "", stops: 1, market: "us", seenDaysAgo: 1, stale: false, estimate: false,
});

describe("trip type selection", () => {
  const rt = fare("PT", 610, false);
  const ow = fare("PT", 289, true);

  it("round trip by default picks the RT fare; one-way picks the OW fare", () => {
    const e = { cheapest: rt, cheapestRoundTrip: rt, cheapestOneWay: ow };
    expect(shownFor(e, "rt")).toEqual({ fare: rt, otherType: false });
    expect(shownFor(e, "ow")).toEqual({ fare: ow, otherType: false });
  });

  it("a country with only a one-way fare shows it in round-trip view, labelled, not grey", () => {
    const e = { cheapest: ow, cheapestRoundTrip: null, cheapestOneWay: ow };
    expect(shownFor(e, "rt")).toEqual({ fare: ow, otherType: true });
    expect(otherTypeLabel("rt")).toBe("one-way");
  });

  it("grey (null) only when there is no fare at all", () => {
    expect(shownFor({ cheapest: null, cheapestRoundTrip: null, cheapestOneWay: null }, "rt")).toEqual({ fare: null, otherType: false });
    expect(shownFor(undefined, "ow").fare).toBeNull();
  });

  it("older snapshots with only `cheapest` still work (its oneWay flag decides)", () => {
    expect(shownFor({ cheapest: ow }, "ow")).toEqual({ fare: ow, otherType: false });
    expect(shownFor({ cheapest: ow }, "rt")).toEqual({ fare: ow, otherType: true });
    expect(shownFor({ cheapest: rt }, "rt")).toEqual({ fare: rt, otherType: false });
  });

  it("ranked list and per-city filtering", () => {
    const g: GlobeResponse = {
      asOf: "",
      countries: {
        PT: { cheapest: rt, cheapestRoundTrip: rt, cheapestOneWay: ow },
        JP: { cheapest: fare("JP", 552, true), cheapestRoundTrip: null, cheapestOneWay: fare("JP", 552, true) },
        MN: { cheapest: null, cheapestRoundTrip: null, cheapestOneWay: null },
      },
    };
    const m = shownMap(g, "rt");
    expect(rankedShown(m, new Set(), 10).map((x) => [x.fare.countryCode, x.otherType])).toEqual([["JP", true], ["PT", false]]);
    expect(faresForTrip([rt, ow], "rt").fares).toEqual([rt]);
    expect(faresForTrip([ow], "rt")).toEqual({ fares: [ow], otherType: true });
  });
});
