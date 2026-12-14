// Verify live on the trip planner: one live search for the whole trip on show, using the globe's checker.
import { describe, expect, it } from "vitest";
import { CITY_NAMES, COUNTRY_LABEL, VEGAS_RESULT, VEGAS_SPEC } from "./fixtures";
import { itineraryTripQuery, resultsHtml, type ResultsModel } from "./view";
import type { Itinerary } from "../../../src/tripbuilder/types";
import type { CardState, TripQuery } from "../verify-live";

const best = VEGAS_RESULT.best!;
const model = (live: ResultsModel["live"], travelers = 1): ResultsModel => ({
  spec: { ...VEGAS_SPEC, travelers },
  state: "ready",
  result: VEGAS_RESULT,
  chosenKey: null,
  saved: "no",
  whyOpen: false,
  name: (c) => CITY_NAMES[c] ?? c,
  country: (cc) => COUNTRY_LABEL[cc] ?? cc,
  live,
});
const checker = (state: CardState | null = null) => ({ ready: true as boolean | null, state: (_t: TripQuery) => state });

/** Two one-way tickets, DCA -> LAS out and LAS -> DCA home. */
const twoTickets: Itinerary = {
  ...best,
  key: "ow2",
  legs: [
    { ...best.legs[0], ticket: 0, fare: { ...best.legs[0].fare, return: null, priceUsd: 200 } },
    { ...best.legs[1], ticket: 1, priceUsd: 210, fare: { ...best.legs[0].fare, from: "LAS", to: "WAS", fromAirport: "LAS", toAirport: "DCA", depart: "2027-05-04", return: null, priceUsd: 210 } },
  ],
  tickets: [
    { kind: "one-way", legs: [0], priceUsd: 200 },
    { kind: "one-way", legs: [1], priceUsd: 210 },
  ],
  ticketCount: 2,
  totalUsd: 410,
};

describe("planner Verify live", () => {
  it("checks a round-trip ticket by its exact airports and dates", () => {
    expect(itineraryTripQuery(best)).toEqual({ kind: "rt", legs: [{ from: "DCA", to: "LAS", date: "2027-05-01" }], ret: "2027-05-04" });
  });

  it("checks 2 tickets as two one-ways", () => {
    expect(itineraryTripQuery(twoTickets)).toEqual({
      kind: "ow2",
      legs: [
        { from: "DCA", to: "LAS", date: "2027-05-01" },
        { from: "LAS", to: "DCA", date: "2027-05-04" },
      ],
    });
  });

  it("offers nothing when an airport is missing or the trip has more tickets", () => {
    const noAirport: Itinerary = { ...best, legs: best.legs.map((l) => ({ ...l, fare: { ...l.fare, fromAirport: undefined } })) };
    expect(itineraryTripQuery(noAirport)).toBeNull();
    const three: Itinerary = { ...twoTickets, tickets: [...twoTickets.tickets, { kind: "one-way", legs: [1], priceUsd: 1 }] };
    expect(itineraryTripQuery(three)).toBeNull();
  });

  it("shows the button only once the checker says it's set up, and only for one traveller", () => {
    expect(resultsHtml(model(null))).not.toContain('data-tb="verify"');
    expect(resultsHtml(model({ ready: false, state: () => null }))).not.toContain('data-tb="verify"');
    expect(resultsHtml(model(checker(), 2))).not.toContain('data-tb="verify"');
    const html = resultsHtml(model(checker()));
    expect(html).toContain('data-tb="verify"');
    expect(html).toContain("Verify live");
  });

  it("shows the live answer against the per-person price", () => {
    const same = resultsHtml(model(checker({ status: "live", price: 442, checkedAt: "2026-12-14T15:00:00Z", legs: [], cached: false })));
    expect(same).toContain("Live $442, same as shown");
    const gone = resultsHtml(model(checker({ status: "gone", checkedAt: "2026-12-14T15:00:00Z", cached: false })));
    expect(gone).toContain("Gone: no flights for these dates now");
  });
});
