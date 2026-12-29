import { describe, expect, it } from "vitest";
import {
  addMonths,
  aviasalesUrl,
  checkLinks,
  provenanceText,
  asOfText,
  formatAge,
  formatDateRange,
  formatDelta,
  formatMonthRange,
  formatPrice,
  googleFlightsLink,
  isSeenOld,
  nights,
  nightsLabel,
  optionCheckLiveUrl,
  seenTag,
  seenText,
} from "./format";
import { decodeTfs } from "../../test/helpers/tfs";

const NOW = Date.parse("2026-12-13T12:00:00Z");

describe("formatPrice", () => {
  it("rounds and groups", () => {
    expect(formatPrice(1199.6)).toBe("$1,200");
    expect(formatPrice(389)).toBe("$389");
  });
  it("never marks a price as an estimate (real observed fares only)", () => {
    expect(formatPrice(1200)).toBe("$1,200");
  });
  it("shows a dash for missing prices", () => {
    expect(formatPrice(null)).toBe("—");
    expect(formatPrice(Number.NaN)).toBe("—");
  });
  it("formats deltas with a sign", () => {
    expect(formatDelta(84)).toBe("+$84");
    expect(formatDelta(-1200)).toBe("−$1,200");
  });
});

describe("dates", () => {
  it("formats same-month, cross-month and one-way ranges", () => {
    expect(formatDateRange("2027-03-06", "2027-03-13")).toBe("Mar 6–13");
    expect(formatDateRange("2027-03-06", "2027-03-13", true)).toBe("Mar 6 – 13");
    expect(formatDateRange("2027-01-30", "2027-02-04")).toBe("Jan 30 – Feb 4");
    expect(formatDateRange("2027-03-06", null)).toBe("Mar 6");
  });
  it("counts nights", () => {
    expect(nights("2027-03-06", "2027-03-13")).toBe(7);
    expect(nightsLabel(1)).toBe("1 night");
    expect(nightsLabel(null)).toBe("");
  });
  it("adds months across years", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2027-03", 14)).toBe("2028-05");
  });
  it("formats month ranges", () => {
    expect(formatMonthRange("2027-03", "2027-03")).toBe("Mar 2027");
    expect(formatMonthRange("2027-03", "2027-05")).toBe("Mar – May 2027");
    expect(formatMonthRange("2027-11", "2028-02")).toBe("Nov 2027 – Feb 2028");
  });
});

describe("price age", () => {
  it("says how old the snapshot is", () => {
    expect(formatAge("2026-12-13T11:59:40Z", NOW)).toBe("just now");
    expect(formatAge("2026-12-13T11:48:00Z", NOW)).toBe("12m ago");
    expect(formatAge("2026-12-13T10:00:00Z", NOW)).toBe("2h ago");
    expect(formatAge("2026-12-10T12:00:00Z", NOW)).toBe("3d ago");
    expect(asOfText("2026-12-13T10:00:00Z", NOW)).toBe("Indicative · as of 2h ago");
    expect(asOfText("garbage", NOW)).toBe("Indicative");
  });
  it("says when the fare was last seen", () => {
    expect(seenText(0)).toBe("seen today");
    expect(seenText(1)).toBe("seen 1 day ago");
    expect(seenText(9)).toBe("seen 9 days ago");
    expect(seenText(undefined)).toBe("");
    expect(seenTag(3)).toBe("Seen 3 days ago");
  });
  it("calls a fare old from 1 day on, but never hides it", () => {
    expect(isSeenOld(0)).toBe(false);
    expect(isSeenOld(1)).toBe(true);
    expect(isSeenOld(30)).toBe(true);
  });
});

describe("links", () => {
  const leg = { originAirport: "IAD", destAirport: "EZE", depart: "2027-03-06", return: "2027-03-17" };
  it("builds a Google Flights search for the exact route and dates", () => {
    const u = googleFlightsLink(leg);
    expect(decodeTfs(u)).toEqual({ kind: 1, legs: [{ date: "2027-03-06", from: ["IAD"], to: ["EZE"] }, { date: "2027-03-17", from: ["EZE"], to: ["IAD"] }] });
  });
  it("uses a multi-city search for options made of several tickets", () => {
    const u = optionCheckLiveUrl({
      structure: "two-one-ways",
      googleFlightsUrl: "",
      legs: [
        { ...leg, return: null },
        { originAirport: "SCL", destAirport: "IAD", depart: "2027-03-17", return: null },
      ],
    });
    expect(decodeTfs(u!).kind).toBe(3);
  });
  it("ignores a backend URL that is not Google Flights", () => {
    const u = optionCheckLiveUrl({ structure: "round-trip", googleFlightsUrl: "https://evil.example/x", legs: [leg] });
    expect(u!.startsWith("https://www.google.com/travel/flights")).toBe(true);
  });
});

describe("check live and compare", () => {
  const f = { originAirport: "IAD", destAirport: "MEL", depart: "2027-03-04", return: "2027-03-18" };
  it("opens Aviasales with the fare's link, and Google Flights as Compare", () => {
    const l = checkLinks({ ...f, link: "/search/WAS0403MEL18031" });
    expect(l.check).toBe("https://www.aviasales.com/search/WAS0403MEL18031");
    expect(l.compare!.startsWith("https://www.google.com/travel/flights")).toBe(true);
  });
  it("falls back to Google Flights when there is no usable link", () => {
    for (const link of [undefined, "", "//evil.example/x", "https://evil.example", "/a b"]) {
      const l = checkLinks({ ...f, link });
      expect(l.check.startsWith("https://www.google.com/travel/flights")).toBe(true);
      expect(l.compare).toBeNull();
    }
  });
  it("aviasalesUrl only takes a site-relative path", () => {
    expect(aviasalesUrl("/x")).toBe("https://www.aviasales.com/x");
    expect(aviasalesUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("provenance", () => {
  it("names market, seller, round trip or 2 tickets, and only-fare", () => {
    expect(provenanceText({ market: "us", gate: "Kiwi.com", onlyFareSeen: true })).toBe(
      "US market · via Kiwi.com · round trip · only fare seen",
    );
    expect(provenanceText({ market: "us", trip: { kind: "two-one-ways" } })).toBe("US market · 2 tickets");
  });
});
