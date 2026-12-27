// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { moreTripRow, stateHtml } from "./state-views";
import type { Fare, StatesResponse } from "./types";
import { decodeTfs } from "../../test/helpers/tfs";

const fare = (over: Partial<Fare>): Fare =>
  ({
    price: 91,
    depart: "2027-01-12",
    return: "2027-01-16",
    oneWay: false,
    originAirport: "IAD",
    destAirport: "IAH",
    destCity: "HOU",
    destCityName: "Houston",
    countryCode: "US",
    airline: "F9",
    stops: 1,
    seenDaysAgo: 2,
    stale: false,
    state: "TX",
    ...over,
  }) as Fare;

const top = fare({ link: "/search/WAS1201HOU16011?t=a" });
const dal = fare({ price: 197, destAirport: "DAL", destCity: "DFW", destCityName: "Dallas", depart: "2027-02-03", return: "2027-02-07", link: "/search/WAS0302DFW07021?t=b" });
const dfw = fare({ price: 241, destAirport: "DFW", destCity: "DFW", destCityName: "Dallas", depart: "2027-02-10", return: "2027-02-14", link: "/search/WAS1002DFW14021?t=c" });
const bare = fare({ price: 260, destAirport: "AUS", destCity: "AUS", destCityName: "Austin", depart: "2027-03-01", return: "2027-03-05" }); // no Aviasales link

const doc: StatesResponse = { asOf: "2026-12-21T00:00:00Z", states: { TX: { name: "Texas", cheapestRoundTrip: top, fares: [top, dal, dfw] } } };

function card(): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = stateHtml({ st: "TX", doc, shown: top, filter: null, loading: false });
  return el;
}

describe('state card "More round trips": every row is actionable', () => {
  it("each listed destination has its own Check live and Compare for that exact route", () => {
    const rows = [...card().querySelectorAll<HTMLElement>(".more-trips .more-trip")];
    expect(rows.map((r) => r.dataset.dest)).toEqual(["DAL", "DFW"]);
    for (const r of rows) {
      const check = r.querySelector<HTMLAnchorElement>("a.trip-action.ta-check");
      expect(check, `${r.dataset.dest} Check live`).toBeTruthy();
      expect(check!.getAttribute("href")).toMatch(/^https:\/\//);
      expect(check!.target).toBe("_blank");
      expect(check!.getAttribute("aria-label")).toContain(`IAD to ${r.dataset.dest}`);
      const compare = r.querySelector<HTMLAnchorElement>("a.trip-action.ta-compare");
      expect(compare, `${r.dataset.dest} Compare`).toBeTruthy();
      expect(compare!.getAttribute("href")).toMatch(/^https:\/\/www\.google\.com\/travel\/flights/);
      // no row looks like a button that does nothing
      expect(r.matches("button, .row")).toBe(false);
    }
  });

  it("links point at that row's own trip, not the card's cheapest one", () => {
    const dalRow = card().querySelector<HTMLElement>('.more-trip[data-dest="DAL"]')!;
    expect(dalRow.querySelector<HTMLAnchorElement>(".ta-check")!.href).toContain("aviasales.com/search/WAS0302DFW07021");
    const gf = JSON.stringify(decodeTfs(dalRow.querySelector<HTMLAnchorElement>(".ta-compare")!.href));
    expect(gf).toContain("DAL");
    expect(gf).toContain("2027-02-03");
    expect(gf).not.toContain("IAH");
  });

  it("a row with no Aviasales link still checks live on Google Flights", () => {
    const html = moreTripRow(bare);
    const el = document.createElement("ol");
    el.innerHTML = html;
    const check = el.querySelector<HTMLAnchorElement>(".ta-check")!;
    expect(check.href).toMatch(/^https:\/\/www\.google\.com\/travel\/flights/);
    expect(el.querySelector(".ta-compare")).toBeNull(); // nothing different to compare against
  });

  it("shows the real observed price and nothing estimated", () => {
    const text = card().querySelector(".more-trips")!.textContent!;
    expect(text).toContain("$197");
    expect(text).toContain("$241");
    expect(text).not.toMatch(/estimate|~|from \$/i);
  });
});
