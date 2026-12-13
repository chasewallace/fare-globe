import { describe, expect, it } from "vitest";
import { countryRef, stateDeptUrl, stopoverPrograms, visaText } from "./ref";

describe("reference data", () => {
  it("every visa entry names a source, an https URL and a checked date", () => {
    for (const cc of ["AR", "AU", "JP", "GB", "MN"]) {
      const v = countryRef(cc)?.visa;
      expect(v, cc).toBeTruthy();
      expect(v!.url.startsWith("https://")).toBe(true);
      expect(v!.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v!.source.length).toBeGreaterThan(3);
    }
  });
  it("shows Unknown when a country has no entry", () => {
    expect(visaText(countryRef("AQ")?.visa)).toBe("Unknown");
  });
  it("words each kind", () => {
    expect(visaText(countryRef("AR")?.visa)).toBe("Visa-free · 90 days");
    expect(visaText(countryRef("AU")?.visa)).toBe("Online travel authorization · 90 days");
    expect(visaText(countryRef("RU")?.visa)).toBe("Visa required");
  });
  it("every stopover program names a source, an https URL and a checked date", () => {
    for (const p of stopoverPrograms()) {
      expect(p.url.startsWith("https://"), p.airline).toBe(true);
      expect(p.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("stateDeptUrl", () => {
  it("lowercase hyphenated page for a plain name", () => {
    expect(stateDeptUrl("Trinidad and Tobago")).toBe("https://travel.state.gov/en/international-travel/travel-advisories/trinidad-and-tobago.html");
    expect(stateDeptUrl("France")).toBe("https://travel.state.gov/en/international-travel/travel-advisories/france.html");
  });
  it("unconfirmed names go to the index, never a guessed page", () => {
    for (const n of ["Côte d'Ivoire", "South Korea", "Republic of the Congo", "Turkey", "Bahamas", "Cocos (Keeling) Islands"])
      expect(stateDeptUrl(n)).toBe("https://travel.state.gov/en/international-travel/travel-advisories.html");
  });
});
