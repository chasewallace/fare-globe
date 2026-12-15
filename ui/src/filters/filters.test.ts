// Shared filters (Dec 15): one set for every list, kept on this device, with a one-tap reset.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cheapestMatches, type DatesFile } from "../dates";
import { filteredShown } from "../selection";
import type { GlobeResponse } from "../types";
import { indexOrder } from "../views";
import {
  awayMiles,
  centsPerMile,
  changedParts,
  clearPart,
  defaultFilters,
  DEFAULT_FILTERS,
  filterCount,
  fitsPlace,
  formatCentsPerMile,
  regionOf,
  sortByValue,
  sortLineHtml,
  tripMiles,
  FILTERS_KEY,
  filterBarHtml,
  fitsCountries,
  fitsTrip,
  isDefault,
  loadFilters,
  loadStarred,
  nightsOf,
  nothingFitsHtml,
  saveFilters,
  setFilter,
  toggleStarred,
  wishCountries,
  type Filters,
} from "./index";

const mem = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const F = (o: Partial<Filters> = {}): Filters => ({ ...defaultFilters(), ...o });

describe("filter model", () => {
  it("defaults to up to 21 nights and any price", () => {
    expect(DEFAULT_FILTERS).toMatchObject({ minNights: null, maxNights: 21, maxPrice: null, countries: "any", hideUnpriced: false, where: "all", regions: [] });
    expect(DEFAULT_FILTERS.listSort).toEqual({ key: "price", desc: false });
    expect(DEFAULT_FILTERS.countrySort).toEqual({ key: "az", desc: false });
    expect(isDefault(loadFilters(null))).toBe(true);
  });

  it("counts nights and keeps a 59-night trip out by default", () => {
    expect(nightsOf("2027-03-01", "2027-03-08")).toBe(7);
    expect(nightsOf("2027-03-01", null)).toBeNull();
    expect(fitsTrip(F(), { depart: "2027-03-01", return: "2027-04-29", price: 953 })).toBe(false);
    expect(fitsTrip(F(), { depart: "2027-03-01", return: "2027-03-15", price: 953 })).toBe(true);
    expect(fitsTrip(F({ maxNights: null }), { depart: "2027-03-01", return: "2027-04-29", price: 953 })).toBe(true);
    // a trip with no return is never a complete trip, so a length filter leaves it out
    expect(fitsTrip(F(), { depart: "2027-03-01", return: null, price: 300 })).toBe(false);
  });

  it("applies price and countries per trip", () => {
    expect(fitsTrip(F({ maxPrice: 800 }), { depart: "2027-03-01", return: "2027-03-08", price: 801 })).toBe(false);
    expect(fitsCountries(F({ countries: 1 }), 1)).toBe(true);
    expect(fitsCountries(F({ countries: 2 }), 1)).toBe(false);
    expect(fitsCountries(F({ countries: 3 }), 4)).toBe(true);
    expect(fitsCountries(F(), 5)).toBe(true);
  });

  it("keeps min and max from crossing", () => {
    let f = setFilter(F(), "minNights", "14");
    expect(f).toMatchObject({ minNights: 14, maxNights: 21 });
    f = setFilter(F({ maxNights: 7 }), "minNights", "10");
    expect(f).toMatchObject({ minNights: 10, maxNights: 10 });
    f = setFilter(F({ minNights: 10 }), "maxNights", "4");
    expect(f).toMatchObject({ minNights: null, maxNights: 4 });
    expect(setFilter(F(), "maxNights", "any").maxNights).toBeNull();
    expect(setFilter(F(), "countries", "2").countries).toBe(2);
    expect(setFilter(F({ countries: 2 }), "countries", "any").countries).toBe("any");
    expect(setFilter(F(), "sort", "bogus")).toEqual(F());
    expect(setFilter(F(), "length", "2-4")).toMatchObject({ minNights: 2, maxNights: 4 });
    expect(setFilter(F(), "length", "any")).toMatchObject({ minNights: null, maxNights: null });
  });

  it("saves, reloads and survives junk", () => {
    const s = mem();
    const f = F({ maxNights: 10, maxPrice: 900, countrySort: { key: "price", desc: true }, hideUnpriced: true, where: "intl", regions: ["eu", "ap"], listSort: { key: "perMile", desc: false } });
    saveFilters(s, f);
    expect(loadFilters(s)).toEqual(f);
    // PR 65 saved the Countries tab order as `sort`
    s.setItem(FILTERS_KEY, JSON.stringify({ maxNights: 21, sort: "wishlist" }));
    expect(loadFilters(s).countrySort).toEqual({ key: "wishlist", desc: false });
    s.setItem(FILTERS_KEY, "{not json");
    expect(loadFilters(s)).toEqual(F());
    s.setItem(FILTERS_KEY, JSON.stringify({ maxNights: -3, maxPrice: "x", countries: 9, sort: 1, where: "mars", regions: ["xx", 3], listSort: { key: "nope" } }));
    expect(loadFilters(s)).toEqual(F());
    // the old budget dial's saved value carries over once
    expect(loadFilters(mem(), 1200).maxPrice).toBe(1200);
  });

  it("names what is changed, per screen, and never counts a default", () => {
    const text = (f: Filters, sc: Parameters<typeof changedParts>[1]) => changedParts(f, sc).map((p) => p.text);
    const f = F({ minNights: 7, maxNights: 14, maxPrice: 1000, countries: 2, hideUnpriced: true });
    expect(text(f, "anywhere")).toEqual(["7–14 nights", "Up to $1,000"]);
    expect(text(f, "board")).toContain("2 countries");
    expect(text(f, "country")).toContain("With fares only");
    expect(changedParts(F(), "anywhere")).toEqual([]);
    expect(filterCount(F(), "anywhere")).toBe(0);
    expect(text(F({ maxNights: null }), "anywhere")).toEqual(["Any length"]);
    // the Countries tab's sort is not news on Anywhere
    expect(changedParts(F({ countrySort: { key: "price", desc: false } }), "anywhere")).toEqual([]);
    expect(text(F({ where: "intl", regions: ["eu"] }), "anywhere")).toEqual(["International", "Europe"]);
    expect(text(F({ regions: ["eu", "ap", "af"] }), "dates")).toEqual(["3 regions"]);
    // the board ranks trips abroad only: Where isn't offered there
    expect(text(F({ where: "intl" }), "board")).toEqual([]);
    const sorted = F({ listSort: { key: "perMile", desc: false } });
    expect(text(sorted, "anywhere")).toEqual(["Price per mile, lowest first"]);
    expect(filterCount(sorted, "anywhere")).toBe(0);
  });

  it("clears one filter at a time", () => {
    const f = F({ where: "intl", regions: ["eu"], minNights: 2, maxNights: 4, maxPrice: 500, listSort: { key: "distance", desc: true } });
    expect(clearPart(f, "regions", "anywhere").regions).toEqual([]);
    expect(clearPart(f, "where", "anywhere").where).toBe("all");
    expect(clearPart(f, "length", "anywhere")).toMatchObject({ minNights: null, maxNights: 21 });
    expect(clearPart(f, "anyLength", "anywhere")).toMatchObject({ minNights: null, maxNights: null });
    expect(clearPart(f, "price", "anywhere").maxPrice).toBeNull();
    expect(clearPart(f, "sort", "anywhere").listSort).toEqual({ key: "price", desc: false });
    expect(clearPart(f, "sort", "country").listSort).toEqual({ key: "distance", desc: true });
  });

  it("flips a sort by tapping it again; A–Z doesn't flip", () => {
    let f = setFilter(F(), "sort", "list:perMile");
    expect(f.listSort).toEqual({ key: "perMile", desc: false });
    f = setFilter(f, "sort", "list:perMile");
    expect(f.listSort).toEqual({ key: "perMile", desc: true });
    f = setFilter(f, "sort", "list:distance");
    expect(f.listSort).toEqual({ key: "distance", desc: true }); // farthest first when first picked
    // Price is already the default, so one tap flips it to highest first
    expect(setFilter(F(), "sort", "list:price").listSort).toEqual({ key: "price", desc: true });
    expect(setFilter(F(), "sort", "country:az").countrySort).toEqual({ key: "az", desc: false });
  });

  it("where and regions", () => {
    let f = setFilter(F(), "where", "us");
    f = setFilter(f, "region", "eu");
    expect(f).toMatchObject({ where: "intl", regions: ["eu"] }); // a region can't be domestic
    f = setFilter(f, "region", "ap");
    f = setFilter(f, "region", "eu");
    expect(f.regions).toEqual(["ap"]);
    expect(setFilter(f, "region", "all").regions).toEqual([]);
    expect(setFilter(F({ regions: ["eu"] }), "where", "us").regions).toEqual([]);
    const state = { state: "CA", countries: [] };
    expect(fitsPlace(F(), state)).toBe(true);
    expect(fitsPlace(F({ where: "intl" }), state)).toBe(false);
    expect(fitsPlace(F({ where: "us" }), { countries: ["PT"] })).toBe(false);
    expect(fitsPlace(F({ regions: ["na"] }), state)).toBe(true);
    expect(fitsPlace(F({ regions: ["eu"] }), { countries: ["MA", "PT"] })).toBe(true); // any stop counts
    expect(fitsPlace(F({ regions: ["af"] }), { countries: ["PT"] })).toBe(false);
  });

  it("maps awkward countries to the regions people expect", () => {
    expect(["TR", "CY", "GE", "AM", "AZ", "RU", "PT"].map(regionOf)).toEqual(Array(7).fill("eu"));
    expect(["MX", "CR", "PA", "CA"].map(regionOf)).toEqual(Array(4).fill("na"));
    expect(["JM", "DO", "BS"].map(regionOf)).toEqual(Array(3).fill("carib"));
    expect(["BR", "CO", "PE"].map(regionOf)).toEqual(Array(3).fill("sa"));
    expect(["AE", "IL", "IR", "JO"].map(regionOf)).toEqual(Array(4).fill("me"));
    expect(["EG", "MA", "KE"].map(regionOf)).toEqual(Array(3).fill("af"));
    expect(["TW", "JP", "UZ", "AU", "FJ"].map(regionOf)).toEqual(Array(5).fill("ap"));
  });
});

describe("filter bar", () => {
  it("shows what is on, a count and Reset when not the defaults", () => {
    const closed = filterBarHtml(F({ maxPrice: 1000 }), "anywhere", false);
    expect(text(closed)).toMatch(/^Filters 1 Up to \$1,000 × Reset$/);
    expect(closed).toContain('data-action="fb-reset"');
    expect(closed).toContain('data-action="fb-clear" data-key="price"');
    const plain = filterBarHtml(F(), "anywhere", false);
    expect(plain).not.toContain('data-action="fb-reset"');
    expect(plain).not.toContain("fb-count");
    expect(text(plain)).toBe("Filters Everywhere · up to 3 wks · any price");
    // two chips at most, then "+N"
    const busy = filterBarHtml(F({ where: "intl", regions: ["eu"], maxPrice: 500, maxNights: null }), "anywhere", false);
    expect(text(busy)).toMatch(/^Filters 4 International × Europe × \+2 Reset$/);
  });

  it("never offers dates, and offers only what fits the screen", () => {
    for (const scope of ["anywhere", "dates", "country", "board", "daysoff"] as const) {
      const open = filterBarHtml(F(), scope, true);
      expect(open).not.toMatch(/data-key="(d|r|month|dates)"/);
      expect(open.includes('data-key="countries"')).toBe(scope === "board");
      expect(open.includes('data-key="sort"')).toBe(scope !== "daysoff");
      expect(open.includes('data-key="where"')).toBe(scope !== "board");
      expect(open).toContain('data-key="region"');
      expect(open).toContain("Reset all");
    }
  });

  it("has a way out when nothing fits", () => {
    expect(nothingFitsHtml()).toContain('data-action="fb-reset"');
    const h = nothingFitsHtml("Nothing fits: Europe, Up to $500", [{ key: "price", label: "Remove Up to $500 · 9 places" }]);
    expect(h).toContain('data-action="fb-clear" data-key="price"');
    expect(text(h)).toContain("Remove Up to $500 · 9 places");
  });

  it("says when the order isn't the default, and how price per mile works", () => {
    expect(sortLineHtml(F(), "anywhere")).toBe("");
    expect(text(sortLineHtml(F({ listSort: { key: "price", desc: true } }), "anywhere"))).toBe("Sorted by price, highest first");
    expect(text(sortLineHtml(F({ listSort: { key: "perMile", desc: false } }), "dates"))).toMatch(/^Sorted by price per mile, lowest first Whole-trip price ÷ straight-line miles/);
    const open = filterBarHtml(F({ listSort: { key: "price", desc: true } }), "anywhere", true);
    expect(text(open)).toContain("Price ↓");
    expect(text(open)).toContain("tap again to flip");
  });
});

describe("countries tab order", () => {
  const rows = [
    { code: "PT", name: "Portugal", price: 700 },
    { code: "MA", name: "Morocco", price: 900 },
    { code: "UZ", name: "Uzbekistan", price: null },
    { code: "AL", name: "Albania", price: 1400 },
  ];
  const o = { hideUnpriced: false, sort: { key: "az", desc: false }, wish: new Set<string>(), maxPrice: null };
  it("sorts A to Z, by price either way, or wishlist first", () => {
    expect(indexOrder(rows, o).map((r) => r.code)).toEqual(["AL", "MA", "PT", "UZ"]);
    expect(indexOrder(rows, { ...o, sort: { key: "price", desc: false } }).map((r) => r.code)).toEqual(["PT", "MA", "AL", "UZ"]);
    // highest first, and no fare still goes last
    expect(indexOrder(rows, { ...o, sort: { key: "price", desc: true } }).map((r) => r.code)).toEqual(["AL", "MA", "PT", "UZ"]);
    expect(indexOrder(rows, { ...o, sort: { key: "wishlist", desc: false }, wish: new Set(["UZ", "MA"]) }).map((r) => r.code)).toEqual(["MA", "UZ", "PT", "AL"]);
  });
  it("hides countries with no fare (and over the price filter)", () => {
    expect(indexOrder(rows, { ...o, hideUnpriced: true }).map((r) => r.code)).toEqual(["AL", "MA", "PT"]);
    expect(indexOrder(rows, { ...o, hideUnpriced: true, maxPrice: 1000 }).map((r) => r.code)).toEqual(["MA", "PT"]);
  });
});

describe("wishlist", () => {
  it("stars on this device and reads planner wishes", () => {
    const s = mem();
    expect(toggleStarred(s, "UZ").has("UZ")).toBe(true);
    expect(loadStarred(s)).toEqual(new Set(["UZ"]));
    expect(toggleStarred(s, "UZ").has("UZ")).toBe(false);
    const w = wishCountries(["Morocco between Mar 1 and May 31", "somewhere warm"]);
    expect(w.has("MA")).toBe(true);
    expect(w.size).toBe(1);
  });
});

describe("trip length across lists", () => {
  const row = (dest: string, depart: string, ret: string, price: number) => ({ origin: "IAD", dest, depart, return: ret, type: "rt", price, seenAt: "2026-12-14T00:00:00Z", deepLink: null });
  const file = { month: "2027-03", countries: { UZ: [row("TAS", "2027-03-01", "2027-04-29", 953), row("TAS", "2027-03-05", "2027-03-15", 1180)] }, names: {} } as unknown as DatesFile;
  const keep = (r: { depart: string | null | undefined; return: string | null | undefined; price: number }) => fitsTrip(F(), r);
  it("picks the cheapest trip that fits, not the cheapest overall", () => {
    expect(cheapestMatches([file], null, "2026-12-15").get("UZ")?.price).toBe(953);
    expect(cheapestMatches([file], null, "2026-12-15", keep).get("UZ")?.price).toBe(1180);
  });
});

describe("price per mile and distance", () => {
  // Rough real coordinates: Dulles, Lisbon, Toronto (city code), Washington (city code).
  const P: Record<string, [number, number]> = { IAD: [38.95, -77.45], LIS: [38.77, -9.13], YTO: [43.65, -79.38], WAS: [38.9, -77.04], YYZ: [43.68, -79.63] };
  const place = (c: string) => P[c] ?? null;
  const rt = { originAirport: "IAD", destAirport: "LIS", destCity: "LIS", oneWay: false, return: "2027-03-08" };
  it("counts a round trip there and back from the real departure airport", () => {
    const mi = tripMiles(rt, place)!;
    expect(mi).toBeGreaterThan(2 * 3_500);
    expect(mi).toBeLessThan(2 * 3_600);
    expect(awayMiles(rt, place)!).toBeCloseTo(mi / 2, 5);
    expect(formatCentsPerMile(centsPerMile(500, mi)!)).toBe("7.0¢/mi");
    expect(formatCentsPerMile(197)).toBe("$1.97/mi");
    expect(formatCentsPerMile(14.2)).toBe("14¢/mi");
  });
  it("sums two one-way tickets, each from where it leaves", () => {
    const out = { originAirport: "IAD", destAirport: "YYZ", destCity: "YTO", oneWay: true, return: null };
    const back = { originAirport: "YTO", destAirport: "WAS", destCity: "WAS", oneWay: true, return: null };
    const two = { ...out, trip: { kind: "two-one-ways" as const, pieces: [out, back] as never, googleFlightsUrl: "" } };
    expect(tripMiles(two, place)).toBeCloseTo(tripMiles(out, place)! + tripMiles(back, place)!, 5);
  });
  it("has no number (and sorts last) when an airport is unknown", () => {
    expect(tripMiles({ ...rt, destAirport: "ZZZ", destCity: "ZZZ" }, place)).toBeNull();
    expect(centsPerMile(500, null)).toBeNull();
    const rows = [{ n: "a", v: 3 }, { n: "b", v: null }, { n: "c", v: 1 }];
    expect(sortByValue(rows, (r) => r.v, false).map((r) => r.n)).toEqual(["c", "a", "b"]);
    expect(sortByValue(rows, (r) => r.v, true).map((r) => r.n)).toEqual(["a", "c", "b"]);
  });
});

const API = join(import.meta.dirname, "..", "..", "..", "public", "api");
const has = existsSync(join(API, "globe.json")) && existsSync(join(API, "dates"));
describe.skipIf(!has)("[snapshot] default filters on the real data", () => {
  const globe = JSON.parse(readFileSync(join(API, "globe.json"), "utf8")) as GlobeResponse;
  const files = readdirSync(join(API, "dates"))
    .filter((f) => /^\d{4}-\d{2}\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(API, "dates", f), "utf8")) as DatesFile);
  const keep = (r: { depart: string | null | undefined; return: string | null | undefined; price: number }) => fitsTrip({ ...DEFAULT_FILTERS, maxPrice: null }, r);
  const shown = filteredShown(globe, files, keep, "2026-12-15");
  it("every fare shown is a real stored round trip of 21 nights or fewer", () => {
    const fares = [...shown.values()].flatMap((s) => (s.fare ? [s.fare] : []));
    expect(fares.length).toBeGreaterThan(20);
    for (const f of fares) {
      expect(f.oneWay).toBe(false);
      expect(nightsOf(f.depart, f.return)!).toBeLessThanOrEqual(21);
    }
    console.info(`[filters] ${fares.length} countries with a trip of 21 nights or fewer`);
  });
});
