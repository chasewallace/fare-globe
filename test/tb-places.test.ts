import { describe, it, expect } from "vitest";
import placesJson from "../data/trip-places.json";
import commercialJson from "../data/commercial-airports.json";
import { createGeo } from "../src/geo";
import { TRIPS } from "../src/config";
import {
  bestAlternateAirport,
  checkAlternateAirport,
  driveCostUsd,
  formatDrive,
  loadPlaces,
  matchPlaceText,
  resolvePlace,
  savingsCopy,
  validatePlaces,
  type TripPlacesData,
} from "../src/tripbuilder/places";
import type { PlaceIndex } from "../src/tripbuilder/types";

const geo = createGeo();
const idx = loadPlaces({ city: (c) => geo.city(c) });
const bare = loadPlaces(); // what the browser gets without a lookup

describe("trip-places.json", () => {
  it("is valid and uses only codes geo.json knows as cities, in the stated country", () => {
    const data = placesJson as unknown as TripPlacesData;
    expect(() => validatePlaces(data)).not.toThrow();
    for (const g of Object.values(data.groups))
      for (const c of g.cities) {
        expect(geo.city(c)?.code, c).toBe(c); // a city code, not an airport code
        expect(geo.city(c)?.country, c).toBe(g.country);
      }
    for (const r of Object.values(data.regions))
      for (const [cc, list] of Object.entries(r.cityOverrides ?? {}))
        for (const c of list) {
          expect(geo.city(c)?.code, c).toBe(c);
          expect(geo.city(c)?.country, c).toBe(cc);
        }
  });

  it("drive hours are Chase's numbers (SAT 1.3, DFW 3) and HOU is optional", () => {
    const tx = (placesJson as unknown as TripPlacesData).groups["central-texas"];
    expect(tx.drive?.SAT.extraDriveHours).toBe(1.3);
    expect(tx.drive?.DFW.extraDriveHours).toBe(3);
    expect(tx.optional).toEqual(["HOU"]);
  });

  it("rejects malformed edits", () => {
    const bad = (mut: (d: TripPlacesData) => void) => {
      const d = structuredClone(placesJson) as unknown as TripPlacesData;
      mut(d);
      return () => validatePlaces(d);
    };
    expect(bad((d) => (d.groups.hawaii.preferred = "LAX"))).toThrow(/preferred/);
    expect(bad((d) => (d.groups["central-texas"].optional = ["AUS"]))).toThrow(/optional/);
    expect(bad((d) => (d.groups["central-texas"].drive!.LAX = { extraDriveHours: 1 }))).toThrow(/non-member/);
    expect(bad((d) => (d.groups["central-texas"].drive!.SAT = { extraDriveHours: -1 }))).toThrow(/drive hours/);
    expect(bad((d) => (d.aliases.maui = "maui"))).toThrow(/unknown place/);
    expect(bad((d) => (d.regions["japan-or-nearby"].preferredCountries = ["CN"]))).toThrow(/not in countries/);
  });
});

describe("resolve groups", () => {
  it("Hawaii = HNL, OGG, KOA, LIH; HNL preferred; leave from the arrival island", () => {
    const h = idx.resolve({ kind: "group", id: "hawaii" });
    expect(h.label).toBe("Hawaii");
    expect(h.cities.map((c) => c.city)).toEqual(["HNL", "OGG", "KOA", "LIH"]);
    expect(h.cities.filter((c) => c.preferred).map((c) => c.city)).toEqual(["HNL"]);
    expect(h.cities.every((c) => c.country === "US" && c.extraDriveHours === 0)).toBe(true);
    expect(h.sameExitCity).toBe(true);
  });

  it("Central Texas = AUS, SAT, DFW (HOU off by default), AUS preferred, drive hours on the alternates", () => {
    const t = idx.resolve({ kind: "group", id: "central-texas" });
    expect(t.cities.map((c) => [c.city, c.preferred, c.extraDriveHours])).toEqual([
      ["AUS", true, 0],
      ["SAT", false, 1.3],
      ["DFW", false, 3],
    ]);
    expect(t.sameExitCity).toBe(true); // no drive between airports is invented as a leg
  });

  it("includeOptional switches HOU on, with its placeholder drive time", () => {
    const t = idx.resolve({ kind: "group", id: "central-texas" }, ["HOU"]);
    expect(t.cities.map((c) => c.city)).toEqual(["AUS", "SAT", "DFW", "HOU"]);
    expect(t.cities.find((c) => c.city === "HOU")?.extraDriveHours).toBe(2.7);
    expect(resolvePlace({ kind: "group", id: "central-texas" }, idx, ["hou"]).cities).toHaveLength(4);
    expect(resolvePlace({ kind: "group", id: "central-texas" }, idx).cities).toHaveLength(3);
  });

  it("IAH is not a city of its own: Travelpayouts' HOU covers it", () => {
    expect(idx.resolve({ kind: "cities", cities: ["IAH"] }).cities[0].city).toBe("HOU");
  });

  it("Las Vegas is one city", () => {
    const l = idx.resolve({ kind: "group", id: "las" });
    expect(l.cities).toEqual([{ city: "LAS", country: "US", preferred: true, extraDriveHours: 0 }]);
  });

  it("unknown ids throw rather than resolve to nothing", () => {
    expect(() => idx.resolve({ kind: "group", id: "maui" })).toThrow(/Unknown airport group/);
    expect(() => idx.resolve({ kind: "region", id: "europe" })).toThrow(/Unknown region/);
    expect(() => idx.resolve({ kind: "cities", cities: ["ZZZ"] })).toThrow(/Unknown city/);
    expect(() => idx.resolve({ kind: "cities", cities: [] })).toThrow();
  });
});

describe("resolve regions", () => {
  const r = idx.resolve({ kind: "region", id: "japan-or-nearby" });
  const byCountry = (cc: string) => r.cities.filter((c) => c.country === cc).map((c) => c.city);

  it("is an explicit country list, never a radius (no China, Russia or Guam)", () => {
    expect([...new Set(r.cities.map((c) => c.country))]).toEqual(["JP", "KR", "TW", "VN", "PH"]);
    expect(r.cities.some((c) => ["CN", "RU", "GU", "US"].includes(c.country))).toBe(false);
  });

  it("takes the first 4 ranked cities, with the hand overrides for JP, KR, VN and PH", () => {
    expect(byCountry("JP")).toEqual(["OSA", "NGO", "TYO", "SPK", "OKA"]); // override used whole: OKA has cached fares
    expect(byCountry("KR")).toEqual(["SEL", "PUS", "CJU"]);
    expect(byCountry("TW")).toEqual((commercialJson as { countries: Record<string, { cities: string[] }> }).countries.TW.cities.slice(0, 4));
    expect(byCountry("VN")).toEqual(["SGN", "HAN", "DAD", "NHA"]);
    expect(byCountry("PH")).toEqual(["MNL", "CEB", "CRK", "DVO"]);
  });

  it("marks Japan preferred with the $100 margin", () => {
    expect(r.preferredCountries).toEqual(["JP"]);
    expect(r.preferUsd).toBe(100);
    expect(r.cities.filter((c) => c.preferred).every((c) => c.country === "JP")).toBe(true);
    expect(r.sameExitCity).toBe(true);
  });

  it("resolves the same without the 513 KB geo lookup (browser path)", () => {
    expect(bare.resolve({ kind: "region", id: "japan-or-nearby" })).toEqual(r);
    expect(bare.resolve({ kind: "group", id: "hawaii" })).toEqual(idx.resolve({ kind: "group", id: "hawaii" }));
  });
});

describe("labels and text matching", () => {
  it("labels", () => {
    expect(idx.label({ kind: "group", id: "central-texas" })).toBe("Central Texas");
    expect(idx.label({ kind: "region", id: "japan-or-nearby" })).toBe("Japan or nearby");
    expect(idx.label({ kind: "cities", cities: ["TYO", "SEL"] })).toBe("Tokyo, Seoul");
  });

  it("matches aliases, labels and ids, case and punctuation aside", () => {
    expect(matchPlaceText("Hawaii", idx)).toEqual({ kind: "group", id: "hawaii" });
    expect(matchPlaceText("vegas", idx)).toEqual({ kind: "group", id: "las" });
    expect(matchPlaceText("Las Vegas!", idx)).toEqual({ kind: "group", id: "las" });
    expect(matchPlaceText("Austin", idx)).toEqual({ kind: "group", id: "central-texas" });
    expect(matchPlaceText("central-texas", idx)).toEqual({ kind: "group", id: "central-texas" });
    expect(matchPlaceText("Japan or nearby", idx)).toEqual({ kind: "region", id: "japan-or-nearby" });
  });

  it("finds a place inside a longer phrase, longest alias first", () => {
    expect(matchPlaceText("wedding in Las Vegas", idx)).toEqual({ kind: "group", id: "las" });
    expect(matchPlaceText("6-8 days exploring Japan or nearby", idx)).toEqual({ kind: "region", id: "japan-or-nearby" });
    expect(matchPlaceText("wedding in SAT", idx)).toEqual({ kind: "cities", cities: ["SAT"] });
  });

  it("bare city or airport codes resolve to city codes", () => {
    expect(matchPlaceText("TYO", idx)).toEqual({ kind: "cities", cities: ["TYO"] });
    expect(matchPlaceText("iah", idx)).toEqual({ kind: "cities", cities: ["HOU"] });
  });

  it("never guesses: unknown places and partial words stay unmatched", () => {
    expect(matchPlaceText("Maui", idx)).toBeNull();
    expect(matchPlaceText("atlas mountains", idx)).toBeNull(); // contains "las", not the word
    expect(matchPlaceText("for a week", idx)).toBeNull(); // lower-case "for" is not FOR (Fortaleza)
    expect(matchPlaceText("ZZZ", idx)).toBeNull();
    expect(matchPlaceText("   ", idx)).toBeNull();
  });

  it("works with a PlaceIndex stub that has no aliases", () => {
    const stub: PlaceIndex = { resolve: (p) => idx.resolve(p), label: (p) => idx.label(p) };
    expect(matchPlaceText("vegas", stub)).toEqual({ kind: "group", id: "las" });
  });
});

describe("alternate-airport rule (§5.4)", () => {
  it("uses Chase's rate from config: $25/h, $100 bar", () => {
    expect(TRIPS.driveUsdPerHour).toBe(25);
    expect(TRIPS.altMinNetSavingsUsd).toBe(100);
    expect(driveCostUsd(1.3)).toBe(65); // 2 x 1.3 h x $25
    expect(driveCostUsd(3)).toBe(150);
    expect(driveCostUsd(3, 30)).toBe(180); // configurable
  });

  it("canonical copy: SAT saves $212 net after the drive", () => {
    // fares: AUS $611, SAT $334 (both real totals); 277 - 65 = 212
    const r = checkAlternateAirport({ city: "AUS", totalUsd: 611 }, { city: "SAT", totalUsd: 334 }, 1.3, { direction: "from" })!;
    expect(r.fareSavingsUsd).toBe(277);
    expect(r.driveCostUsd).toBe(65);
    expect(r.netSavingsUsd).toBe(212);
    expect(r.show).toBe(true);
    expect(r.copy).toBe("Fly from SAT instead of AUS · save $212 after 1h 20m drive");
    expect(r.detail).toBe("$277 less on fares; 2 × 1h 20m drive at $25/h = $65");
    expect(r.nearMiss).toBeNull();
  });

  it("the verb follows the direction: into where the trip lands (the default), from where it starts", () => {
    const into = checkAlternateAirport({ city: "AUS", totalUsd: 611 }, { city: "SAT", totalUsd: 334 }, 1.3)!;
    expect(into.copy).toBe("Fly into SAT instead of AUS · save $212 after 1h 20m drive");
    expect(savingsCopy("SAT", "AUS", 212, 1.3, "from")).toBe("Fly from SAT instead of AUS · save $212 after 1h 20m drive");
  });

  it("spec example: 2 travellers, AUS $330 each vs DFW $255 each -> $0 net, not shown", () => {
    const r = checkAlternateAirport({ city: "AUS", totalUsd: 660 }, { city: "DFW", totalUsd: 510 }, 3)!;
    expect(r.fareSavingsUsd).toBe(150);
    expect(r.driveCostUsd).toBe(150); // once per party, not per traveller
    expect(r.netSavingsUsd).toBe(0);
    expect(r.show).toBe(false);
    expect(r.copy).toBeNull();
    expect(r.nearMiss).toBe("AUS: DFW was $150 cheaper on fares, $0 after 6h of driving");
  });

  it("the $100 bar is inclusive and configurable", () => {
    expect(checkAlternateAirport({ city: "AUS", totalUsd: 400 }, { city: "SAT", totalUsd: 235 }, 1.3)!.show).toBe(true); // net 100
    expect(checkAlternateAirport({ city: "AUS", totalUsd: 400 }, { city: "SAT", totalUsd: 236 }, 1.3)!.show).toBe(false); // net 99
    expect(checkAlternateAirport({ city: "AUS", totalUsd: 400 }, { city: "SAT", totalUsd: 236 }, 1.3, { minNetSavingsUsd: 50 })!.show).toBe(true);
  });

  it("never compares an unpriced trip", () => {
    for (const bad of [0, -1, NaN, Infinity, null as unknown as number, undefined as unknown as number]) {
      expect(checkAlternateAirport({ city: "AUS", totalUsd: bad }, { city: "SAT", totalUsd: 200 }, 1.3)).toBeNull();
      expect(checkAlternateAirport({ city: "AUS", totalUsd: 500 }, { city: "SAT", totalUsd: bad }, 1.3)).toBeNull();
    }
  });

  it("a dearer alternate is neither shown nor a near miss", () => {
    const r = checkAlternateAirport({ city: "AUS", totalUsd: 300 }, { city: "SAT", totalUsd: 350 }, 1.3)!;
    expect(r.show).toBe(false);
    expect(r.nearMiss).toBeNull();
  });

  it("bestAlternateAirport picks the biggest net saving among priced cities only", () => {
    const tx = idx.resolve({ kind: "group", id: "central-texas" }, ["HOU"]);
    const totals = new Map([["AUS", 700], ["SAT", 450], ["DFW", 380]]); // HOU has no complete trip
    const best = bestAlternateAirport(tx, totals)!;
    // SAT: 250 - 65 = 185; DFW: 320 - 150 = 170
    expect(best.alternate).toBe("SAT");
    expect(best.netSavingsUsd).toBe(185);
    expect(bestAlternateAirport(tx, new Map([["SAT", 100]]))).toBeNull(); // preferred unpriced
    expect(bestAlternateAirport(tx, new Map([["AUS", 300], ["DFW", 200]]))).toBeNull(); // net -50
  });

  it("formats drive time to the nearest 5 minutes", () => {
    expect(formatDrive(1.3)).toBe("1h 20m");
    expect(formatDrive(3)).toBe("3h");
    expect(formatDrive(2.7)).toBe("2h 40m");
    expect(formatDrive(0.5)).toBe("30m");
    expect(formatDrive(6)).toBe("6h");
    expect(savingsCopy("DFW", "AUS", 1234, 3)).toBe("Fly into DFW instead of AUS · save $1,234 after 3h drive");
  });
});
