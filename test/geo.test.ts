import { describe, it, expect } from "vitest";
import { lookup, isUS, distanceKm } from "../scripts/lib/geo";

describe("geo", () => {
  it("maps airports and city codes to countries/continents", () => {
    expect(lookup("EZE")?.city).toBe("BUE");
    expect(lookup("BUE")?.country).toBe("AR");
    expect(lookup("SCL")?.continent).toBe("SA");
    expect(lookup("LHR")?.city).toBe("LON");
    expect(isUS("IAD")).toBe(true);
    expect(isUS("WAS")).toBe(true);
    expect(isUS("LON")).toBe(false);
  });
  it("great-circle distance BUE-SCL is roughly 1100-1200 km", () => {
    const d = distanceKm(lookup("BUE")!, lookup("SCL")!);
    expect(d).toBeGreaterThan(1000);
    expect(d).toBeLessThan(1300);
  });
});
