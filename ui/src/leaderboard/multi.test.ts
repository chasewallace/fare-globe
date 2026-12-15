// Multi-country trips on Countries per dollar: multi.json entries are checked again, and the shared filters
// apply before the board keeps the best trip per set of cities.
import { describe, expect, it } from "vitest";
import { fitsCountries, fitsTrip, DEFAULT_FILTERS } from "../filters/model";
import type { Fare } from "../types";
import { bestPerKey, multiEntries, rankTrips, type MultiTripDoc, type PlaceLookup } from "./rank";
import { boardHtml, emptyBoard } from "./view";

const leg = (from: string, to: string, city: string, cc: string, depart: string, price: number, o: Partial<Fare> = {}): Fare => ({
  price, depart, return: null, oneWay: true, originAirport: from, destAirport: to, destCity: city, destCityName: city,
  countryCode: cc, airline: "XX", stops: 0, market: "us", seenDaysAgo: 1, stale: false, ...o,
});
const PLACES: Record<string, [number, number]> = { PAR: [49.0, 2.55], CDG: [49.0, 2.55], MAD: [40.47, -3.56], LIS: [38.77, -9.13], ROM: [41.8, 12.25], VIE: [48.11, 16.57] };
const place: PlaceLookup = (c) => PLACES[c] ?? null;
const trip = (legs: Fare[], o: Partial<MultiTripDoc> = {}): MultiTripDoc => ({
  shape: "open-jaw", cities: [], countries: [], label: `${legs.length} tickets`, price: legs.reduce((s, l) => s + l.price, 0),
  depart: legs[0].depart, return: legs[legs.length - 1].depart, nights: 0, legs, googleFlightsUrl: "", ...o,
});
const parMad = (d1: string, d2: string, d3: string, p = [300, 40, 350]) =>
  trip([leg("IAD", "CDG", "PAR", "FR", d1, p[0]), leg("CDG", "MAD", "MAD", "ES", d2, p[1]), leg("MAD", "IAD", "WAS", "US", d3, p[2])]);

describe("multiEntries", () => {
  it("turns a real open jaw into a 2-country entry titled by its stops", () => {
    const [e] = multiEntries({ trips: [parMad("2027-03-01", "2027-03-05", "2027-03-09")] }, place);
    expect(e.kind).toBe("multi");
    expect(e.countries).toEqual(["FR", "ES"]);
    expect(e.title).toBe("PAR → MAD");
    expect(e.price).toBe(690);
    expect(e.depart).toBe("2027-03-01");
    expect(e.return).toBe("2027-03-09");
  });

  it("counts a side trip's countries once and titles it by its stops", () => {
    const rt = leg("IAD", "FCO", "ROM", "IT", "2027-04-01", 500, { oneWay: false, return: "2027-04-12" });
    const t = trip([rt, leg("FCO", "VIE", "VIE", "AT", "2027-04-04", 60), leg("VIE", "FCO", "ROM", "IT", "2027-04-08", 70)], { shape: "side-trip", label: "round trip + 2 tickets", return: "2027-04-12" });
    const [e] = multiEntries({ trips: [t] }, place);
    expect(e.countries).toEqual(["IT", "AT"]);
    expect(e.title).toBe("ROM → VIE");
    expect(e.return).toBe("2027-04-12");
  });

  it("drops anything that isn't a complete trip of real fares", () => {
    const good = parMad("2027-03-01", "2027-03-05", "2027-03-09");
    const bad = [
      { ...good, price: good.price - 50 }, // total isn't the sum of the legs
      trip(good.legs.slice(0, 2)), // never comes home
      trip(good.legs.map((l, i) => (i === 1 ? { ...l, price: 0 } : l))), // an unpriced leg
      parMad("2027-03-01", "2027-02-27", "2027-03-09"), // legs out of order
      trip([leg("IAD", "CDG", "PAR", "FR", "2027-03-01", 300), leg("CDG", "NCE", "NCE", "FR", "2027-03-05", 40), leg("NCE", "IAD", "WAS", "US", "2027-03-09", 350)]), // one country
    ];
    expect(multiEntries({ trips: bad }, place)).toEqual([]);
    expect(multiEntries(null, place)).toEqual([]);
  });
});

describe("filters before the best trip per set of cities", () => {
  const short = parMad("2027-03-01", "2027-03-05", "2027-03-09"); // 8 nights, $690
  const long = parMad("2027-03-20", "2027-03-31", "2027-04-11", [200, 40, 100]); // 22 nights, $340
  const all = multiEntries({ trips: [short, long] }, place);
  const keep = (e: (typeof all)[number]) => fitsTrip(DEFAULT_FILTERS, e) && fitsCountries({ countries: 2 }, e.countries.length);

  it("rankTrips alone keeps the cheaper, longer one", () => {
    expect(rankTrips({ countries: [], multi: { trips: [short, long] } }, place).map((e) => e.price)).toEqual([340]);
  });

  it("with the default 21-night filter the 8-night trip shows instead of nothing", () => {
    expect(bestPerKey(all.filter(keep)).map((e) => e.price)).toEqual([690]);
    const m = { ...emptyBoard(), status: "ready" as const, entries: all };
    expect(boardHtml(m, keep)).toContain("PAR → MAD");
  });
});
