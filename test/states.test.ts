import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createGeo } from "../src/geo";
import { buildStatesDoc, CITY_STATES, isStateRoundTrip, stateOf } from "../src/states";
import type { ApiFare } from "../src/trips";
import type { Fare } from "../src/types";
import { US_STATES, isUsState, usStateName } from "../src/us-states";

const geo = createGeo();
const TODAY = "2026-12-13";
const HEAD = { generatedAt: "2026-12-13T09:00:00.000Z", asOf: "2026-12-13T06:00:00.000Z" };
const f = (dest: string, depart: string, ret: string | null, price: number, over: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: dest, departDate: depart, returnDate: ret, airline: "XX", stops: 0, market: "us", priceUsd: price,
  foundAt: "2026-12-12T00:00:00Z", pulledAt: "2026-12-13T00:00:00Z", source: "out_seed", ...over,
});
// The export's toApi, cut down: enough to check that the state rules drop weak/options.
const toApi = (x: Fare) =>
  ({ price: x.priceUsd, depart: x.departDate, return: x.returnDate, oneWay: x.returnDate === null, destCity: x.destCity, countryCode: "US", weak: true, options: [] }) as unknown as ApiFare;

describe("US states list", () => {
  it("has the 50 states, no DC or territories", () => {
    expect(US_STATES).toHaveLength(50);
    expect(new Set(US_STATES.map((s) => s.code)).size).toBe(50);
    expect(isUsState("DC")).toBe(false);
    expect(isUsState("PR")).toBe(false);
    expect(usStateName("HI")).toBe("Hawaii");
  });

  it("maps cities to states at the city point; home cities are not a state destination", () => {
    expect(CITY_STATES.MIA).toBe("FL");
    expect(CITY_STATES.NYC).toBe("NY");
    expect(CITY_STATES.HNL).toBe("HI");
    expect(CITY_STATES.ANC).toBe("AK");
    expect(stateOf(geo, { destCity: "LAX" })).toBe("CA");
    expect(stateOf(geo, { destCity: "WAS" })).toBeUndefined();
    expect(stateOf(geo, { destCity: "BWI" })).toBeUndefined();
    expect(stateOf(geo, { destCity: "LON" })).toBeUndefined();
  });
});

describe("states.json (complete round trips only)", () => {
  const fares = [
    f("MIA", "2027-01-14", "2027-01-21", 120),
    f("MIA", "2027-01-12", "2027-01-19", 90), // same city, same week (Mon 11th): the cheaper one stays
    f("ORL", "2027-02-01", "2027-02-08", 80),
    f("MIA", "2027-01-10", null, 40), // one-way: never a state fare
    f("LAX", "2027-01-10", null, 70), // one-way only: California stays grey
    f("DEN", "2026-12-01", "2026-12-08", 60), // departed already
    { ...f("ATL", "2027-01-10", "2027-01-15", 50), originCity: "NYC" }, // not from home
    f("CHI", "2027-01-20", "2027-01-10", 99), // return before departure
    f("LON", "2027-01-10", "2027-01-17", 400), // not a US state
  ];
  const doc = buildStatesDoc(fares, geo, TODAY, toApi, HEAD);

  it("lists all 50 states, null where there is no real round trip", () => {
    expect(Object.keys(doc.states)).toHaveLength(50);
    expect(doc.coverage).toMatchObject({ states: 50, withRoundTrip: 1 });
    expect(doc.states.CA.cheapestRoundTrip).toBeNull();
    expect(doc.states.CA.fares).toEqual([]);
    expect(doc.states.CO.cheapestRoundTrip).toBeNull();
    expect(doc.states.GA.cheapestRoundTrip).toBeNull();
    expect(doc.states.IL.cheapestRoundTrip).toBeNull();
  });

  it("keeps the cheapest round trip per city per week, cheapest first, real round trips only", () => {
    const fl = doc.states.FL;
    expect(fl.name).toBe("Florida");
    expect(fl.fares.map((x) => [x.destCity, x.price])).toEqual([["ORL", 80], ["MIA", 90]]);
    expect(fl.cheapestRoundTrip).toMatchObject({ price: 80, oneWay: false, state: "FL" });
    for (const x of fl.fares) {
      expect(x.oneWay).toBe(false);
      expect(x.return).toBeTruthy();
      expect("estimate" in x).toBe(false);
      expect("weak" in x).toBe(false);
      expect("options" in x).toBe(false);
    }
  });

  it("isStateRoundTrip is the whole rule", () => {
    expect(isStateRoundTrip(geo, fares[0], TODAY)).toBe(true);
    expect(fares.slice(3).some((x) => isStateRoundTrip(geo, x, TODAY))).toBe(false);
  });
});

const STATES_JSON = new URL("../public/api/states.json", import.meta.url);
describe.skipIf(!existsSync(STATES_JSON))("[snapshot] committed public/api/states.json", () => {
  const doc = existsSync(STATES_JSON) ? JSON.parse(readFileSync(STATES_JSON, "utf8")) : { states: {} };
  it("has all 50 states and only real, complete round trips from home", () => {
    expect(Object.keys(doc.states).sort()).toEqual(US_STATES.map((s) => s.code).sort());
    let n = 0;
    for (const [st, e] of Object.entries<any>(doc.states)) {
      if (e.cheapestRoundTrip) n++;
      for (const x of [e.cheapestRoundTrip, ...e.fares].filter(Boolean)) {
        expect(x.oneWay).toBe(false);
        expect(x.return >= x.depart).toBe(true);
        expect("estimate" in x).toBe(false);
        expect(x.state).toBe(st);
        expect(["DCA", "IAD", "BWI"]).toContain(x.originAirport);
        expect(x.price).toBeGreaterThan(0);
      }
    }
    expect(doc.coverage.withRoundTrip).toBe(n);
  });
});
