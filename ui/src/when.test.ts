// Anywhere by month (FLAGS.monthPicker) and the live check on every row (FLAGS.liveCheck).
import { afterEach, describe, expect, it } from "vitest";
import type { DatesFile } from "./dates";
import type { Fare } from "./types";
import { FLAGS, homeHtml, rowHtml } from "./views";
import { activeMonth, countriesInMonth, liveSearchUrl, monthChipsHtml, monthFilter, monthLabel, rowLiveHtml, upcomingMonths } from "./when";

const fare = (over: Partial<Fare> = {}): Fare =>
  ({
    price: 612, depart: "2027-02-03", return: "2027-02-12", oneWay: false, originAirport: "IAD", destAirport: "LIS", destCity: "LIS",
    destCityName: "Lisbon", countryCode: "PT", airline: "TP", stops: 0, market: "us", seenDaysAgo: 2, ...over,
  }) as Fare;

const twoTickets = fare({
  price: 590,
  trip: {
    kind: "two-one-ways",
    googleFlightsUrl: "https://www.google.com/travel/flights?q=x",
    pieces: [
      fare({ price: 280, oneWay: true, return: null, originAirport: "IAD", destAirport: "LIS", depart: "2027-02-03" }),
      fare({ price: 310, oneWay: true, return: null, originAirport: "LIS", destAirport: "DCA", depart: "2027-02-12" }),
    ],
  },
});

describe("month chips", () => {
  it("lists this month and the next eleven, across the year end", () => {
    const m = upcomingMonths(new Date(2026, 11, 13));
    expect(m.length).toBe(12);
    expect(m[0]).toBe("2026-12");
    expect(m[1]).toBe("2027-01");
    expect(m[11]).toBe("2027-11");
    expect(monthLabel("2027-01")).toBe("Jan ’27");
  });

  it("a chip sets the whole month; only a whole-month filter lights a chip", () => {
    expect(monthFilter("2027-03")).toEqual({ d: "2027-03-01", r: null, flex: "month" });
    expect(activeMonth(monthFilter("2027-03"))).toBe("2027-03");
    expect(activeMonth({ d: "2027-03-10", r: null, flex: 3 })).toBeNull();
    expect(activeMonth(null)).toBeNull();
  });

  it("counts countries with a complete trip only (a row with a return date)", () => {
    const file: DatesFile = {
      generatedAt: "2026-12-13T06:00:00Z", month: "2027-02",
      countries: {
        PT: [{ origin: "IAD", dest: "LIS", depart: "2027-02-03", return: "2027-02-12", type: "rt", price: 612 } as never],
        JP: [{ origin: "IAD", dest: "TYO", depart: "2027-02-03", return: null, type: "ow", price: 500 } as never],
        KE: [],
      },
    };
    expect(countriesInMonth(file)).toBe(1);
    expect(countriesInMonth(null)).toBe(0);
  });

  it("renders Any time plus a chip per month, with the count, the empty months dimmed and the active one pressed", () => {
    const html = monthChipsHtml([{ ym: "2027-01", count: 59 }, { ym: "2027-02", count: 0 }, { ym: "2027-03", count: null }], "2027-01");
    expect(html).toContain('data-ym=""');
    expect(html).toContain("Any time");
    expect(html).toMatch(/class="mchip on"[^>]*data-ym="2027-01"[^>]*aria-pressed="true">Jan ’27<span class="mc-n">59<\/span>/);
    expect(html).toContain('class="mchip empty" data-action="when-month" data-ym="2027-02"');
    expect(html).not.toMatch(/data-ym="2027-03"[^>]*>Mar 27<span/);
    expect(monthChipsHtml([], null)).toContain('class="mchip on" data-action="when-month" data-ym=""');
  });
});

describe("live check", () => {
  it("a round trip opens the same airports and dates on Google Flights", () => {
    const url = liveSearchUrl(fare())!;
    expect(url.startsWith("https://www.google.com/travel/flights?q=")).toBe(true);
    const q = decodeURIComponent(url.split("q=")[1]);
    expect(q).toBe("Flights from IAD to LIS on 2027-02-03 through 2027-02-12");
  });

  it("2 tickets open one multi-city search with both tickets' dates", () => {
    const q = decodeURIComponent(liveSearchUrl(twoTickets)!.split("q=")[1]);
    expect(q).toBe("Multi-city flights IAD to LIS on 2027-02-03, LIS to DCA on 2027-02-12");
  });

  it("no link without a way home (never a one-way search)", () => {
    expect(liveSearchUrl(fare({ return: null }))).toBeNull();
    expect(liveSearchUrl(fare({ depart: "" }))).toBeNull();
  });

  it("the row shows the fare's age and the link, escaped", () => {
    const r = rowLiveHtml(fare({ seenDaysAgo: 0 }));
    expect(r.age).toBe('<span class="row-age">seen today</span>');
    expect(r.link).toContain('class="row-live"');
    expect(r.link).toContain('target="_blank" rel="noopener noreferrer"');
    expect(r.link).not.toContain("<script");
    expect(rowLiveHtml(fare({ seenDaysAgo: 3 })).age).toContain("seen 3 days ago");
  });
});

describe("flags", () => {
  const saved = { monthPicker: FLAGS.monthPicker, liveCheck: FLAGS.liveCheck };
  afterEach(() => Object.assign(FLAGS, saved));

  it("both ship on (Dec 14), and with liveCheck off the row is unchanged", () => {
    expect(FLAGS.monthPicker).toBe(true);
    expect(FLAGS.liveCheck).toBe(true);
    FLAGS.liveCheck = false;
    const html = rowHtml(fare(), 1);
    expect(html).not.toContain("row-live");
    expect(html).not.toContain("row-age");
  });

  it("liveCheck adds the age and the live link to every row", () => {
    FLAGS.liveCheck = true;
    const html = rowHtml(fare(), 1);
    expect(html).toContain('<li class="has-live">');
    expect(html).toContain("seen 2 days ago");
    expect(html).toContain('class="row-live"');
    // the link follows the row's button, not inside it
    expect(html.indexOf("</button>")).toBeLessThan(html.indexOf("row-live"));
  });

  it("monthPicker adds the chips to the Anywhere list only", () => {
    const base = { view: "anywhere", trip: "rt", shown: new Map(), dates: null, flex: 0, globe: null, fares: [], otherFares: [], loading: false, error: null, cached: false, fixtures: false, months: [{ ym: "2027-01", count: 59 }] } as any;
    FLAGS.monthPicker = false;
    expect(homeHtml(base)).not.toContain("mchips");
    FLAGS.monthPicker = true;
    expect(homeHtml(base)).toContain("mchips");
    expect(homeHtml({ ...base, view: "country" })).not.toContain("mchips");
  });
});
