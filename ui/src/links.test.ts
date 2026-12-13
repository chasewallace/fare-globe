import { describe, expect, it } from "vitest";
import { aviasalesSearch, aviasalesUrl, checkLinks, googleFlightsLink, legsText, optionLink } from "./links";

const rt = { originAirport: "IAD", destAirport: "MEL", depart: "2027-03-04", return: "2027-03-18" };
const ow = { ...rt, return: null };

describe("check live (Aviasales)", () => {
  it("uses the backend's link path, deepLink first", () => {
    expect(checkLinks({ ...rt, deepLink: "/search/WAS0403MEL18031?marker=x", link: "/other" }).check).toBe(
      "https://www.aviasales.com/search/WAS0403MEL18031?marker=x",
    );
    expect(checkLinks({ ...rt, link: "/search/WAS0403MEL18031" }).check).toBe("https://www.aviasales.com/search/WAS0403MEL18031");
  });
  it("builds /search/{ORIG}{DDMM}{DEST}{DDMM}1 without a path", () => {
    expect(checkLinks(rt).check).toBe("https://www.aviasales.com/search/IAD0403MEL18031");
  });
  it("leaves the return part off one-ways", () => {
    expect(aviasalesSearch(ow)).toBe("https://www.aviasales.com/search/IAD0403MEL1");
  });
  it("never takes an absolute or odd path from the backend", () => {
    for (const p of ["//evil.example/x", "https://evil.example", "/a b", "javascript:alert(1)", "/a\\b"]) {
      expect(aviasalesUrl(p)).toBeNull();
      expect(checkLinks({ ...rt, deepLink: p }).check).toBe("https://www.aviasales.com/search/IAD0403MEL18031");
    }
  });
  it("won't build a search from bad codes or dates", () => {
    expect(aviasalesSearch({ ...rt, destAirport: "Melbourne" })).toBeNull();
    expect(aviasalesSearch({ ...rt, depart: "March 4" })).toBeNull();
  });
});

describe("compare (Google Flights)", () => {
  it("searches the same route and dates", () => {
    const u = checkLinks(rt).compare!;
    expect(u.startsWith("https://www.google.com/travel/flights?q=")).toBe(true);
    expect(decodeURIComponent(u.split("?q=")[1])).toBe("Flights from IAD to MEL on 2027-03-04 through 2027-03-18");
  });
  it("drops 'through' for one-ways", () => {
    expect(decodeURIComponent(googleFlightsLink(ow).split("?q=")[1])).toBe("Flights from IAD to MEL on 2027-03-04");
  });
});

describe("multi-city", () => {
  const legs = [
    { originAirport: "IAD", destAirport: "EZE", depart: "2027-03-06", return: null },
    { originAirport: "SCL", destAirport: "IAD", depart: "2027-03-17", return: null },
  ];
  it("opens the Google Flights search page and shows the legs as text", () => {
    expect(optionLink({ legs })).toEqual({ url: "https://www.google.com/travel/flights", multiCity: true });
    expect(legsText(legs, (d) => d.slice(5))).toBe("IAD → EZE 03-06 · SCL → IAD 03-17");
  });
  it("one ticket gets the route search", () => {
    expect(optionLink({ legs: [rt] })!.url).toBe(googleFlightsLink(rt));
  });
  it("ignores a backend URL that isn't Google Flights", () => {
    expect(optionLink({ googleFlightsUrl: "https://evil.example/x", legs: [rt] })!.url).toBe(googleFlightsLink(rt));
    expect(optionLink({ googleFlightsUrl: "https://www.google.com/travel/flightsx.evil", legs: [rt] })!.url).toBe(googleFlightsLink(rt));
  });
});
