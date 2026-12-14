import { describe, expect, it } from "vitest";
import { chipText, cheapestMatches, matches, monthsFor, nothingText, parseFilter, rowToFare, writeFilter, type DateFilter, type DateRow, type DatesFile } from "./dates";
import { shownMap } from "./shown";
import type { Fare, GlobeResponse } from "./types";

// Every row is a complete trip from DC back to DC (depart = day out, return = day it leaves for home).
const row = (depart: string, ret: string | null, price: number, over: Partial<DateRow> = {}): DateRow => ({
  origin: "IAD", dest: "LIS", depart, return: ret, type: ret ? "rt" : "ow", price, seenAt: "2026-12-10T00:00:00Z",
  deepLink: "https://www.aviasales.com/search/WAS1201LIS1?t=1", ...over,
});
const f = (d: string, r: string | null, flex: DateFilter["flex"]): DateFilter => ({ d, r, flex });

describe("date matching (complete trips)", () => {
  it("exact: depart on the day, and the return on the day when one is given", () => {
    expect(matches(row("2027-01-12", "2027-01-19", 600), f("2027-01-12", "2027-01-19", 0))).toBe(true);
    expect(matches(row("2027-01-12", "2027-01-20", 600), f("2027-01-12", "2027-01-19", 0))).toBe(false);
    expect(matches(row("2027-01-13", "2027-01-19", 600), f("2027-01-12", "2027-01-19", 0))).toBe(false);
  });

  it("plus/minus 3 days: both ends inclusive, across a month boundary", () => {
    const flt = f("2027-01-30", "2027-02-06", 3);
    expect(matches(row("2027-01-27", "2027-02-09", 600), flt)).toBe(true);
    expect(matches(row("2027-02-02", "2027-02-03", 600), flt)).toBe(true);
    expect(matches(row("2027-01-26", "2027-02-06", 600), flt)).toBe(false); // depart 4 days early
    expect(matches(row("2027-01-30", "2027-02-10", 600), flt)).toBe(false); // return 4 days late
    expect(monthsFor(flt)).toEqual(["2027-01", "2027-02"]);
    expect(monthsFor(f("2027-01-12", null, 3))).toEqual(["2027-01"]);
  });

  it("a row with no way home never matches; no return date given = any return", () => {
    const flt = f("2027-01-12", "2027-01-19", 3);
    expect(matches(row("2027-01-12", null, 300), flt)).toBe(false);
    expect(matches(row("2027-01-12", null, 300), f("2027-01-12", null, 3))).toBe(false);
    expect(matches(row("2027-01-12", "2027-03-01", 600), f("2027-01-12", null, 3))).toBe(true);
  });

  it("whole month: any depart that month, any return", () => {
    const flt = f("2027-01-12", "2027-01-19", "month");
    expect(matches(row("2027-01-01", "2027-03-30", 600), flt)).toBe(true);
    expect(matches(row("2027-01-31", null, 300), flt)).toBe(false);
    expect(matches(row("2027-02-01", "2027-02-08", 600), flt)).toBe(false);
    expect(monthsFor(flt)).toEqual(["2027-01"]);
  });

  it("cheapest matching trip per country; old one-way rows are ignored", () => {
    const file: DatesFile = {
      generatedAt: "", month: "2027-01",
      countries: {
        PT: [row("2027-01-11", "2027-01-18", 640), row("2027-01-13", "2027-01-20", 590), row("2027-01-12", null, 280), row("2027-01-25", "2027-02-01", 400)],
        JP: [row("2027-01-12", null, 550, { dest: "HND" })],
        AR: [row("2027-01-28", "2027-02-10", 700)],
      },
    };
    const m = cheapestMatches([file, null], f("2027-01-12", "2027-01-19", 3), "2026-12-13");
    expect(m.get("PT")?.price).toBe(590); // $400 is outside the window, $280 is a bare one-way
    expect(m.has("JP")).toBe(false); // a one-way out alone is never a price
    expect(m.has("AR")).toBe(false); // has trips, none in the window: grey
  });
});

describe("window (From / To)", () => {
  const win = f("2027-03-20", "2027-04-05", "window");

  it("departs on or after From and returns on or before To", () => {
    expect(matches(row("2027-03-20", "2027-04-05", 600), win)).toBe(true); // both ends inclusive
    expect(matches(row("2027-03-25", "2027-03-30", 600), win)).toBe(true);
    expect(matches(row("2027-03-19", "2027-03-30", 600), win)).toBe(false); // leaves a day early
    expect(matches(row("2027-03-25", "2027-04-06", 600), win)).toBe(false); // back a day late
    expect(matches(row("2027-04-06", "2027-04-10", 600), win)).toBe(false);
    expect(matches(row("2027-03-25", null, 300), win)).toBe(false); // needs a way home
  });

  it("months to load span the window; no To = the From day alone", () => {
    expect(monthsFor(win)).toEqual(["2027-03", "2027-04"]);
    expect(monthsFor(f("2027-11-20", "2028-01-10", "window"))).toEqual(["2027-11", "2027-12", "2028-01"]);
    expect(matches(row("2027-03-20", "2027-03-20", 300), f("2027-03-20", null, "window"))).toBe(true);
    expect(matches(row("2027-03-20", "2027-03-25", 300), f("2027-03-20", null, "window"))).toBe(false);
  });

  it("the ±3-day wiggle still works for dates inside the same span", () => {
    const wiggle = f("2027-03-24", "2027-04-02", 3);
    expect(matches(row("2027-03-21", "2027-04-05", 600), wiggle)).toBe(true);
    expect(matches(row("2027-03-20", "2027-04-02", 600), wiggle)).toBe(false);
    expect(monthsFor(wiggle)).toEqual(["2027-03"]);
  });

  it("URL keeps flex=window and To; chip text", () => {
    const p = writeFilter(new URLSearchParams(), win);
    expect(p.toString()).toBe("d=2027-03-20&r=2027-04-05&flex=window");
    expect(parseFilter(p)).toEqual(win);
    expect(chipText(win)).toBe("Mar 20–Apr 5, window");
    expect(chipText(f("2027-03-20", "2027-03-28", "window"))).toBe("Mar 20–28, window");
  });
});

describe("URL and display", () => {
  it("round-trips ?d=&r=&flex= and ignores junk", () => {
    const p = writeFilter(new URLSearchParams("x=1"), f("2027-01-12", "2027-01-19", 3));
    expect(p.toString()).toBe("x=1&d=2027-01-12&r=2027-01-19&flex=3");
    expect(parseFilter(p)).toEqual(f("2027-01-12", "2027-01-19", 3));
    expect(parseFilter(new URLSearchParams("d=2027-01-12&flex=month"))).toEqual(f("2027-01-12", null, "month"));
    expect(parseFilter(new URLSearchParams("d=2027-01-12&flex=0"))!.flex).toBe(0);
    expect(parseFilter(new URLSearchParams("d=2027-01-12"))!.flex).toBe(3); // default plus/minus 3 days
    expect(parseFilter(new URLSearchParams("d=2027-01-12&r=2027-01-02"))!.r).toBeNull(); // return before depart
    expect(parseFilter(new URLSearchParams("d=garbage"))).toBeNull();
    expect(writeFilter(new URLSearchParams("d=2027-01-12&flex=3&x=1"), null).toString()).toBe("x=1");
  });

  it("chip and the no-match line", () => {
    expect(chipText(f("2027-01-12", "2027-01-19", 3))).toBe("Jan 12–19, ±3d");
    expect(chipText(f("2027-01-30", "2027-02-04", 0))).toBe("Jan 30–Feb 4, exact");
    expect(chipText(f("2027-01-12", null, 3))).toBe("Jan 12, ±3d");
    expect(chipText(f("2027-01-12", null, "month"))).toBe("January 2027, whole month");
    expect(nothingText({ price: 1412, depart: "2027-03-04" } as Fare)).toBe("Nothing these dates, cheapest in March: $1,412");
  });

  it("a round-trip row becomes a fare with its link kept", () => {
    const fare = rowToFare(row("2027-01-12", "2027-01-19", 590), "PT", { LIS: "Lisbon" }, Date.parse("2026-12-13T00:00:00Z"));
    expect(fare).toMatchObject({ price: 590, oneWay: false, destCityName: "Lisbon", countryCode: "PT", seenDaysAgo: 3, link: "/search/WAS1201LIS1?t=1" });
  });

  it("a 2-tickets row becomes a fare with both tickets and the multi-city link", () => {
    const gf = "https://www.google.com/travel/flights?q=Multi-city";
    const fare = rowToFare(
      row("2027-01-25", "2027-02-06", 337, {
        origin: "BWI", dest: "SXM", deepLink: gf, kind: "two-one-ways",
        pieces: [
          { origin: "BWI", dest: "SXM", depart: "2027-01-25", return: null, price: 107 },
          { origin: "SXM", dest: "BWI", depart: "2027-02-06", return: null, price: 230 },
        ],
      }),
      "SX", { SXM: "St. Maarten" },
    );
    expect(fare.price).toBe(337);
    expect(fare.oneWay).toBe(false);
    expect(fare.link).toBeUndefined();
    expect(fare.trip?.kind).toBe("two-one-ways");
    expect(fare.trip?.googleFlightsUrl).toBe(gf);
    expect(fare.trip?.pieces.map((p) => p.price)).toEqual([107, 230]);
  });

  it("no dates set: the globe view is exactly the undated one", () => {
    const g: GlobeResponse = { asOf: "", countries: { PT: { cheapestTrip: null } } };
    expect(parseFilter(new URLSearchParams(""))).toBeNull();
    expect([...shownMap(g)]).toEqual([["PT", { fare: null, noWayHome: false }]]);
  });
});
