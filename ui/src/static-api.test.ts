import { describe, expect, it } from "vitest";
import { createStaticApi, snapshotUrl } from "./static-api";
import type { CheapestResponse, CombosResponse, CountryResponse, Fare, GlobeResponse } from "./types";

const fare = (price: number, depart: string, cc = "AR"): Fare => ({
  price, depart, return: null, oneWay: true, originAirport: "IAD", destAirport: "EZE", destCity: "BUE", destCityName: "Buenos Aires",
  countryCode: cc, airline: "AA", stops: 1, market: "us", seenDaysAgo: 0, stale: false, estimate: false,
});

const docs: Record<string, unknown> = {
  globe: { asOf: "2026-12-13T09:00:00Z", countries: { AR: { cheapest: fare(500, "2027-01-10") }, MN: { cheapest: null } } },
  "globe-2027-01": { asOf: "2026-12-13T09:00:00Z", countries: { AR: { cheapest: fare(600, "2027-01-10") }, CL: { cheapest: fare(700, "2027-01-02", "CL") } } },
  "globe-2027-02": { asOf: "2026-12-13T09:00:00Z", countries: { AR: { cheapest: fare(450, "2027-02-10") } } },
  cheapest: { asOf: "2026-12-13T09:00:00Z", fares: [fare(500, "2027-01-10")] },
  "country-AR": { asOf: "2026-12-13T09:00:00Z", country: { cc: "AR", name: "Argentina" }, fares: [fare(600, "2027-01-10"), fare(450, "2027-02-10")], facts: null },
  "combos-AR": { asOf: "2026-12-13T09:00:00Z", combos: [{ cityA: "BUE" }] },
};
const handle = createStaticApi(async <T,>(name: string) => (docs[name] as T) ?? null);

describe("static snapshot api", () => {
  it("maps document names to snapshot files", () => {
    expect(snapshotUrl("globe")).toBe("/api/globe.json");
    expect(snapshotUrl("globe-2027-01")).toBe("/api/globe/2027-01.json");
    expect(snapshotUrl("country-AR")).toBe("/api/country/AR.json");
    expect(snapshotUrl("combos-AR")).toBe("/api/combos/AR.json");
    expect(snapshotUrl("cheapest")).toBe("/api/cheapest.json");
  });

  it("merges per-month globe files for a range, cheapest wins", async () => {
    const g = (await handle("/globe?from=2027-01&to=2027-02")) as GlobeResponse;
    expect(g.countries.AR.cheapest!.price).toBe(450);
    expect(g.countries.CL.cheapest!.price).toBe(700);
    const all = (await handle("/globe")) as GlobeResponse;
    expect(all.countries.MN.cheapest).toBeNull();
  });

  it("cheapest in a range comes from the merged globe; country fares filter by month", async () => {
    const c = (await handle("/cheapest?from=2027-01&to=2027-01&limit=1")) as CheapestResponse;
    expect(c.fares.map((f) => f.price)).toEqual([600]);
    const ar = (await handle("/country/AR?from=2027-02&to=2027-02")) as CountryResponse;
    expect(ar.fares.map((f) => f.price)).toEqual([450]);
  });

  it("combos answer both ?country= and /combos/CC; unknown country is empty, not an error", async () => {
    expect(((await handle("/combos?country=ar")) as CombosResponse).combos).toHaveLength(1);
    expect(((await handle("/combos/AR")) as CombosResponse).combos).toHaveLength(1);
    expect(((await handle("/combos?country=ZZ")) as CombosResponse).combos).toEqual([]);
    const zz = (await handle("/country/ZZ")) as CountryResponse;
    expect(zz.fares).toEqual([]);
  });
});
