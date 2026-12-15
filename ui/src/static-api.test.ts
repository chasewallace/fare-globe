import { describe, expect, it } from "vitest";
import { createStaticApi, snapshotUrl } from "./static-api";
import type { CheapestResponse, CountryResponse, Fare, GlobeResponse } from "./types";

const fare = (price: number, depart: string, cc = "AR", oneWay = false): Fare => ({
  price, depart, return: oneWay ? null : "2027-03-01", oneWay, originAirport: "IAD", destAirport: "EZE", destCity: "BUE", destCityName: "Buenos Aires",
  countryCode: cc, airline: "AA", stops: 1, market: "us", seenDaysAgo: 0, stale: false,
});

const docs: Record<string, unknown> = {
  globe: { asOf: "2026-12-13T09:00:00Z", countries: { AR: { cheapestTrip: fare(500, "2027-01-10") }, MN: { cheapestTrip: null }, SX: { cheapestTrip: null, noWayHome: true } } },
  "globe-2027-01": { asOf: "2026-12-13T09:00:00Z", countries: { AR: { cheapestTrip: fare(600, "2027-01-10") }, CL: { cheapestTrip: fare(700, "2027-01-02", "CL") }, SX: { cheapestTrip: null, noWayHome: true } } },
  "globe-2027-02": { asOf: "2026-12-13T09:00:00Z", countries: { AR: { cheapestTrip: fare(450, "2027-02-10") }, SX: { cheapestTrip: fare(337, "2027-02-01", "SX") } } },
  cheapest: { asOf: "2026-12-13T09:00:00Z", fares: [fare(500, "2027-01-10")] },
  "country-AR": { asOf: "2026-12-13T09:00:00Z", country: { cc: "AR", name: "Argentina" }, fares: [fare(600, "2027-01-10"), fare(450, "2027-02-10")], facts: null },
  // an older snapshot: `cheapest` only, one-ways mixed in
  "globe-2026-12": { asOf: "2026-12-13T09:00:00Z", countries: { PT: { cheapest: fare(289, "2026-12-20", "PT", true) }, JP: { cheapest: fare(834, "2026-12-20", "JP") } } },
};
const handle = createStaticApi(async <T,>(name: string) => (docs[name] as T) ?? null, undefined, () => "2026-12-14");

describe("static snapshot api", () => {
  it("maps document names to snapshot files", () => {
    expect(snapshotUrl("globe")).toBe("/api/globe.json");
    expect(snapshotUrl("globe-2027-01")).toBe("/api/globe/2027-01.json");
    expect(snapshotUrl("country-AR")).toBe("/api/country/AR.json");
    expect(snapshotUrl("dates-2027-01")).toBe("/api/dates/2027-01.json");
    expect(snapshotUrl("cheapest")).toBe("/api/cheapest.json");
  });

  it("merges per-month globe files for a range, cheapest complete trip wins", async () => {
    const g = (await handle("/globe?from=2027-01&to=2027-02")) as GlobeResponse;
    expect(g.countries.AR.cheapestTrip!.price).toBe(450);
    expect(g.countries.CL.cheapestTrip!.price).toBe(700);
    expect(g.countries.SX).toMatchObject({ cheapestTrip: { price: 337 } });
    expect(g.countries.SX.noWayHome).toBe(false);
    const jan = (await handle("/globe?from=2027-01&to=2027-01")) as GlobeResponse;
    expect(jan.countries.SX).toEqual({ cheapestTrip: null, noWayHome: true });
    const all = (await handle("/globe")) as GlobeResponse;
    expect(all.countries.MN.cheapestTrip).toBeNull();
  });

  it("an older snapshot never yields a bare one-way as a price", async () => {
    const g = (await handle("/globe?from=2026-12&to=2026-12")) as GlobeResponse;
    expect(g.countries.PT).toEqual({ cheapestTrip: null, noWayHome: true });
    expect(g.countries.JP.cheapestTrip!.price).toBe(834);
    const c = (await handle("/cheapest?from=2026-12&to=2026-12")) as CheapestResponse;
    expect(c.fares.map((f) => f.countryCode)).toEqual(["JP"]);
  });

  it("cheapest in a range comes from the merged globe; country fares filter by month", async () => {
    const c = (await handle("/cheapest?from=2027-01&to=2027-01&limit=1")) as CheapestResponse;
    expect(c.fares.map((f) => f.price)).toEqual([600]);
    const ar = (await handle("/country/AR?from=2027-02&to=2027-02")) as CountryResponse;
    expect(ar.fares.map((f) => f.price)).toEqual([450]);
    expect(ar.cheapestTrip?.price).toBe(450);
  });

  it("an unknown country is empty, not an error; there is no combos endpoint", async () => {
    const zz = (await handle("/country/ZZ")) as CountryResponse;
    expect(zz.fares).toEqual([]);
    await expect(handle("/combos/AR")).rejects.toThrow();
  });
});

describe("trips that have already left", () => {
  const snap: Record<string, unknown> = {
    globe: { asOf: "2026-12-13T09:00:00Z", countries: { MX: { cheapestTrip: fare(227, "2026-12-15", "MX") }, AR: { cheapestTrip: fare(500, "2027-01-10") } } },
    "globe-2026-12": { asOf: "2026-12-13T09:00:00Z", countries: { MX: { cheapestTrip: fare(227, "2026-12-15", "MX") } } },
    "globe-2027-01": { asOf: "2026-12-13T09:00:00Z", countries: { MX: { cheapestTrip: fare(238, "2027-01-08", "MX") }, AR: { cheapestTrip: fare(600, "2027-01-10") } } },
    cheapest: { asOf: "2026-12-13T09:00:00Z", fares: [fare(227, "2026-12-15", "MX"), fare(500, "2027-01-10")] },
    "country-MX": { asOf: "2026-12-13T09:00:00Z", country: { cc: "MX", name: "Mexico" }, fares: [fare(227, "2026-12-15", "MX"), fare(238, "2027-01-08", "MX")], facts: null },
  };
  const at = (today: string) => createStaticApi(async <T,>(name: string) => (snap[name] as T) ?? null, undefined, () => today);

  it("shows the snapshot as is while every trip is still ahead", async () => {
    const g = (await at("2026-12-14")("/globe")) as GlobeResponse;
    expect(g.countries.MX.cheapestTrip!.price).toBe(227);
  });

  it("swaps a departed cheapest trip for the cheapest upcoming one from the month files", async () => {
    const api = at("2026-12-15"); // the MX trip leaves today
    const g = (await api("/globe")) as GlobeResponse;
    expect(g.countries.MX.cheapestTrip).toMatchObject({ price: 238, depart: "2027-01-08" });
    expect(g.countries.AR.cheapestTrip!.price).toBe(500);
    const dec = (await api("/globe?from=2026-12&to=2026-12")) as GlobeResponse;
    expect(dec.countries.MX.cheapestTrip).toBeNull();
    const c = (await api("/cheapest")) as CheapestResponse;
    expect(c.fares.map((f) => f.price)).toEqual([500]);
    const mx = (await api("/country/MX")) as CountryResponse;
    expect(mx.fares.map((f) => f.price)).toEqual([238]);
    expect(mx.cheapestTrip!.price).toBe(238);
  });

  it("drops a city row's other ticket options that have already left", async () => {
    const row = fare(508, "2027-09-04", "MD");
    const rt = { structure: "round-trip", label: "round trip", total: 508, legs: [row], googleFlightsUrl: "" };
    const gone = { structure: "two-one-ways", label: "2 tickets", total: 1300, legs: [{ ...fare(583, "2026-12-13", "MD"), oneWay: true }, { ...fare(717, "2026-12-29", "MD"), oneWay: true }], googleFlightsUrl: "" };
    const files: Record<string, unknown> = {
      globe: { asOf: "2026-12-13T09:00:00Z", countries: { MD: { cheapestTrip: row } } },
      "country-MD": { asOf: "2026-12-13T09:00:00Z", country: { cc: "MD", name: "Moldova" }, fares: [{ ...row, options: [rt, gone] }], facts: null },
    };
    const api = createStaticApi(async <T,>(name: string) => (files[name] as T) ?? null, undefined, () => "2026-12-14");
    const md = (await api("/country/MD")) as CountryResponse;
    expect(md.fares[0].options!.map((o) => o.total)).toEqual([508]);
    const before = createStaticApi(async <T,>(name: string) => (files[name] as T) ?? null, undefined, () => "2026-12-12");
    expect(((await before("/country/MD")) as CountryResponse).fares[0].options).toHaveLength(2);
  });

  it("greys a country when nothing upcoming is stored", async () => {
    const g = (await at("2027-02-01")("/globe")) as GlobeResponse;
    expect(g.countries.MX.cheapestTrip).toBeNull();
    expect(g.countries.AR.cheapestTrip).toBeNull();
  });
});
