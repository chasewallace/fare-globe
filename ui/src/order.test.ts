// C22 in Screens' five places (Audit 4, 5.3): trips you'd take first, then fresh first, then cheapest.
import { describe, expect, it } from "vitest";
import { cheapestMatches, type DatesFile } from "./dates";
import { sortAnywhere } from "./rules";
import { stateListFares, stateShown } from "./states";
import type { Fare, StatesResponse } from "./types";

const now = Date.UTC(2026, 11, 27, 12);
const ago = (d: number) => new Date(now - d * 86_400_000).toISOString();
const fare = (o: Partial<Fare>): Fare =>
  ({ price: 300, depart: "2027-03-01", return: "2027-03-08", oneWay: false, originAirport: "IAD", destAirport: "LIS", destCity: "LIS", destCityName: "Lisbon", countryCode: "PT", airline: "TP", stops: 0, market: "us", seenDaysAgo: 0, stale: false, ...o }) as Fare;

describe("C22 order", () => {
  it("rules.ts sortAnywhere: a fresh $400 beats a $300 seen 5 days ago; fit beats both", () => {
    const old = fare({ countryCode: "A", price: 300, seenAt: ago(5) });
    const fresh = fare({ countryCode: "B", price: 400, seenAt: ago(1) });
    const fits = fare({ countryCode: "C", price: 500, seenAt: ago(5), fit: 0 });
    expect(sortAnywhere([old, fresh, fits], now).map((f) => f.countryCode)).toEqual(["C", "B", "A"]);
  });
  it("dates.ts cheapestMatches picks the fresh row over a cheaper old one", () => {
    const file: DatesFile = {
      generatedAt: ago(0),
      month: "2027-03",
      countries: { PT: [
        { origin: "IAD", dest: "LIS", depart: "2027-03-01", return: "2027-03-08", type: "rt", price: 300, seenAt: ago(5), deepLink: "" },
        { origin: "IAD", dest: "LIS", depart: "2027-03-02", return: "2027-03-09", type: "rt", price: 380, seenAt: ago(1), deepLink: "" },
      ] },
    };
    expect(cheapestMatches([file], null, "2026-12-27", () => true, now).get("PT")!.price).toBe(380);
  });
  it("states.ts stateShown and stateListFares use the same order", () => {
    const a = fare({ state: "TX", price: 90, seenAt: ago(5) }), b = fare({ state: "TX", price: 120, seenAt: ago(0) });
    const doc: StatesResponse = { asOf: ago(0), states: { TX: { name: "Texas", cheapestRoundTrip: a, fares: [a, b] } } };
    expect(stateShown(doc, null, now).get("TX")!.price).toBe(120);
    const list = stateListFares(new Map([["TX", { ...a, state: "TX" }], ["FL", fare({ state: "FL", price: 150, seenAt: ago(0) })]]), now);
    expect(list.map((f) => f.state)).toEqual(["FL", "TX"]);
  });
});
