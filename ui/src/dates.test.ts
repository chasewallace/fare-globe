import { describe, expect, it } from "vitest";
import { chipText, cheapestMatches, matches, monthsFor, nothingText, parseFilter, rowToFare, writeFilter, type DateFilter, type DateRow, type DatesFile } from "./dates";
import { shownMap } from "./triptype";
import type { Fare, GlobeResponse } from "./types";

const row = (depart: string, ret: string | null, price: number, over: Partial<DateRow> = {}): DateRow => ({
  origin: "IAD", dest: "LIS", depart, return: ret, type: ret ? "rt" : "ow", price, seenAt: "2026-12-10T00:00:00Z",
  deepLink: "https://www.aviasales.com/search/WAS1201LIS1?t=1", ...over,
});
const f = (d: string, r: string | null, flex: DateFilter["flex"]): DateFilter => ({ d, r, flex });

describe("date matching", () => {
  it("exact: depart on the day; RT also needs the return on the day", () => {
    expect(matches(row("2027-01-12", null, 300), f("2027-01-12", null, 0), "ow")).toBe(true);
    expect(matches(row("2027-01-13", null, 300), f("2027-01-12", null, 0), "ow")).toBe(false);
    expect(matches(row("2027-01-12", "2027-01-19", 600), f("2027-01-12", "2027-01-19", 0), "rt")).toBe(true);
    expect(matches(row("2027-01-12", "2027-01-20", 600), f("2027-01-12", "2027-01-19", 0), "rt")).toBe(false);
  });

  it("plus/minus 3 days: both ends inclusive, across a month boundary", () => {
    const flt = f("2027-01-30", "2027-02-06", 3);
    expect(matches(row("2027-01-27", "2027-02-09", 600), flt, "rt")).toBe(true);
    expect(matches(row("2027-02-02", "2027-02-03", 600), flt, "rt")).toBe(true);
    expect(matches(row("2027-01-26", "2027-02-06", 600), flt, "rt")).toBe(false); // depart 4 days early
    expect(matches(row("2027-01-30", "2027-02-10", 600), flt, "rt")).toBe(false); // return 4 days late
    expect(monthsFor(flt)).toEqual(["2027-01", "2027-02"]);
    expect(monthsFor(f("2027-01-12", null, 3))).toEqual(["2027-01"]);
  });

  it("round trip requires both dates; one-way ignores the return; no return date given = any return", () => {
    const flt = f("2027-01-12", "2027-01-19", 3);
    expect(matches(row("2027-01-12", null, 300), flt, "rt")).toBe(false); // RT match needs a return date
    expect(matches(row("2027-01-12", "2027-03-01", 600), flt, "ow")).toBe(true);
    expect(matches(row("2027-01-12", "2027-03-01", 600), f("2027-01-12", null, 3), "rt")).toBe(true);
  });

  it("whole month: any depart that month, any return", () => {
    const flt = f("2027-01-12", "2027-01-19", "month");
    expect(matches(row("2027-01-01", "2027-03-30", 600), flt, "rt")).toBe(true);
    expect(matches(row("2027-01-31", null, 300), flt, "ow")).toBe(true);
    expect(matches(row("2027-02-01", "2027-02-08", 600), flt, "rt")).toBe(false);
    expect(monthsFor(flt)).toEqual(["2027-01"]);
  });

  it("cheapest match per country, selected trip type first, the other type as a labelled fallback", () => {
    const file: DatesFile = {
      generatedAt: "", month: "2027-01",
      countries: {
        PT: [row("2027-01-11", "2027-01-18", 640), row("2027-01-13", "2027-01-20", 590), row("2027-01-12", null, 280), row("2027-01-25", "2027-02-01", 400)],
        JP: [row("2027-01-12", null, 550, { dest: "HND" })],
        AR: [row("2027-01-28", "2027-02-10", 700)],
      },
    };
    const m = cheapestMatches([file, null], f("2027-01-12", "2027-01-19", 3), "rt");
    expect(m.get("PT")).toMatchObject({ row: { price: 590 }, otherType: false }); // $400 is outside the window
    expect(m.get("JP")).toMatchObject({ row: { price: 550, type: "ow" }, otherType: true });
    expect(m.has("AR")).toBe(false); // has fares, none in the window: grey
    expect(cheapestMatches([file], f("2027-01-12", null, 3), "ow").get("PT")!.row.price).toBe(280);
  });
});

describe("window (From / To)", () => {
  const win = f("2027-03-20", "2027-04-05", "window");

  it("round trip: departs on or after From and returns on or before To", () => {
    expect(matches(row("2027-03-20", "2027-04-05", 600), win, "rt")).toBe(true); // both ends inclusive
    expect(matches(row("2027-03-25", "2027-03-30", 600), win, "rt")).toBe(true);
    expect(matches(row("2027-03-19", "2027-03-30", 600), win, "rt")).toBe(false); // leaves a day early
    expect(matches(row("2027-03-25", "2027-04-06", 600), win, "rt")).toBe(false); // back a day late
    expect(matches(row("2027-04-06", "2027-04-10", 600), win, "rt")).toBe(false);
    expect(matches(row("2027-03-25", null, 300), win, "rt")).toBe(false); // RT needs a return
  });

  it("one-way: departs inside the window", () => {
    expect(matches(row("2027-04-05", null, 300), win, "ow")).toBe(true);
    expect(matches(row("2027-04-06", null, 300), win, "ow")).toBe(false);
    expect(matches(row("2027-03-19", null, 300), win, "ow")).toBe(false);
  });

  it("months to load span the window; no To = the From day alone", () => {
    expect(monthsFor(win)).toEqual(["2027-03", "2027-04"]);
    expect(monthsFor(f("2027-11-20", "2028-01-10", "window"))).toEqual(["2027-11", "2027-12", "2028-01"]);
    expect(matches(row("2027-03-20", null, 300), f("2027-03-20", null, "window"), "ow")).toBe(true);
    expect(matches(row("2027-03-21", null, 300), f("2027-03-20", null, "window"), "ow")).toBe(false);
  });

  it("the ±3-day wiggle still works for dates inside the same span", () => {
    const wiggle = f("2027-03-24", "2027-04-02", 3);
    expect(matches(row("2027-03-21", "2027-04-05", 600), wiggle, "rt")).toBe(true);
    expect(matches(row("2027-03-20", "2027-04-02", 600), wiggle, "rt")).toBe(false);
    expect(monthsFor(wiggle)).toEqual(["2027-03"]);
  });

  it("URL keeps flex=window and To; chip text", () => {
    const p = writeFilter(new URLSearchParams(), win);
    expect(p.toString()).toBe("d=2027-03-20&r=2027-04-05&flex=window");
    expect(parseFilter(p)).toEqual(win);
    expect(chipText(win, "rt")).toBe("Mar 20–Apr 5, window");
    expect(chipText(win, "ow")).toBe("Mar 20–Apr 5, window");
    expect(chipText(f("2027-03-20", "2027-03-28", "window"), "rt")).toBe("Mar 20–28, window");
  });
});

describe("URL and display", () => {
  it("round-trips ?d=&r=&flex= and ignores junk", () => {
    const p = writeFilter(new URLSearchParams("trip=ow"), f("2027-01-12", "2027-01-19", 3));
    expect(p.toString()).toBe("trip=ow&d=2027-01-12&r=2027-01-19&flex=3");
    expect(parseFilter(p)).toEqual(f("2027-01-12", "2027-01-19", 3));
    expect(parseFilter(new URLSearchParams("d=2027-01-12&flex=month"))).toEqual(f("2027-01-12", null, "month"));
    expect(parseFilter(new URLSearchParams("d=2027-01-12&flex=0"))!.flex).toBe(0);
    expect(parseFilter(new URLSearchParams("d=2027-01-12"))!.flex).toBe(3); // default plus/minus 3 days
    expect(parseFilter(new URLSearchParams("d=2027-01-12&r=2027-01-02"))!.r).toBeNull(); // return before depart
    expect(parseFilter(new URLSearchParams("d=garbage"))).toBeNull();
    expect(writeFilter(new URLSearchParams("d=2027-01-12&flex=3&x=1"), null).toString()).toBe("x=1");
  });

  it("chip and the no-match line", () => {
    expect(chipText(f("2027-01-12", "2027-01-19", 3), "rt")).toBe("Jan 12–19, ±3d");
    expect(chipText(f("2027-01-30", "2027-02-04", 0), "rt")).toBe("Jan 30–Feb 4, exact");
    expect(chipText(f("2027-01-12", "2027-01-19", 3), "ow")).toBe("Jan 12, ±3d");
    expect(chipText(f("2027-01-12", null, "month"), "rt")).toBe("January 2027, whole month");
    expect(nothingText({ price: 1412, depart: "2027-03-04" } as Fare)).toBe("Nothing these dates, cheapest in March: $1,412");
  });

  it("a date row becomes a fare with its link kept", () => {
    const fare = rowToFare(row("2027-01-12", "2027-01-19", 590), "PT", { LIS: "Lisbon" }, Date.parse("2026-12-13T00:00:00Z"));
    expect(fare).toMatchObject({ price: 590, oneWay: false, destCityName: "Lisbon", countryCode: "PT", seenDaysAgo: 3, link: "/search/WAS1201LIS1?t=1" });
  });

  it("no dates set: the globe view is exactly the undated one", () => {
    const g: GlobeResponse = { asOf: "", countries: { PT: { cheapest: null, cheapestRoundTrip: null, cheapestOneWay: null } } };
    expect(parseFilter(new URLSearchParams(""))).toBeNull();
    expect([...shownMap(g, "rt")]).toEqual([["PT", { fare: null, otherType: false }]]);
  });
});
