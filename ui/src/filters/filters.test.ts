// Shared filters (Dec 15): one set for every list, kept on this device, with a one-tap reset.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cheapestMatches, type DatesFile } from "../dates";
import { filteredShown } from "../selection";
import type { GlobeResponse } from "../types";
import { indexOrder } from "../views";
import {
  activeParts,
  DEFAULT_FILTERS,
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
const F = (o: Partial<Filters> = {}): Filters => ({ ...DEFAULT_FILTERS, ...o });

describe("filter model", () => {
  it("defaults to up to 21 nights and any price", () => {
    expect(DEFAULT_FILTERS).toMatchObject({ minNights: null, maxNights: 21, maxPrice: null, countries: "any", hideUnpriced: false, sort: "az" });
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
    expect(setFilter(F(), "sort", "bogus").sort).toBe("az");
  });

  it("saves, reloads and survives junk", () => {
    const s = mem();
    saveFilters(s, F({ maxNights: 10, maxPrice: 900, sort: "price", hideUnpriced: true }));
    expect(loadFilters(s)).toEqual(F({ maxNights: 10, maxPrice: 900, sort: "price", hideUnpriced: true }));
    s.setItem(FILTERS_KEY, "{not json");
    expect(loadFilters(s)).toEqual(F());
    s.setItem(FILTERS_KEY, JSON.stringify({ maxNights: -3, maxPrice: "x", countries: 9, sort: 1 }));
    expect(loadFilters(s)).toEqual(F());
    // the old budget dial's saved value carries over once
    expect(loadFilters(mem(), 1200).maxPrice).toBe(1200);
  });

  it("names what is on, per screen", () => {
    const f = F({ minNights: 7, maxNights: 14, maxPrice: 1000, countries: 2, hideUnpriced: true });
    expect(activeParts(f, "anywhere")).toEqual(["7–14 nights", "Up to $1,000"]);
    expect(activeParts(f, "board")).toContain("2 countries");
    expect(activeParts(f, "country")).toContain("With fares only");
    expect(activeParts(F({ maxNights: null }), "anywhere")).toEqual([]);
  });
});

describe("filter bar", () => {
  it("shows what is on, a count and Reset when not the defaults", () => {
    const closed = filterBarHtml(F({ maxPrice: 1000 }), "anywhere", false);
    expect(text(closed)).toMatch(/Filters 2 Up to 21 nights · Up to \$1,000 Reset/);
    expect(closed).toContain('data-action="fb-reset"');
    expect(filterBarHtml(F(), "anywhere", false)).not.toContain('data-action="fb-reset"');
    expect(text(filterBarHtml(F({ maxNights: null }), "anywhere", false))).toContain("Any length, any price");
  });

  it("never offers dates, and offers only what fits the screen", () => {
    for (const scope of ["anywhere", "dates", "country", "board", "daysoff"] as const) {
      const open = filterBarHtml(F(), scope, true);
      expect(open).not.toMatch(/data-key="(d|r|month|dates)"/);
      expect(open.includes('data-key="countries"')).toBe(scope === "board");
      expect(open.includes('data-key="sort"')).toBe(scope === "country");
      expect(open).toContain("Reset all");
    }
  });

  it("has a way out when nothing fits", () => {
    expect(nothingFitsHtml()).toContain('data-action="fb-reset"');
  });
});

describe("countries tab order", () => {
  const rows = [
    { code: "PT", name: "Portugal", price: 700 },
    { code: "MA", name: "Morocco", price: 900 },
    { code: "UZ", name: "Uzbekistan", price: null },
    { code: "AL", name: "Albania", price: 1400 },
  ];
  const o = { hideUnpriced: false, sort: "az" as const, wish: new Set<string>(), maxPrice: null };
  it("sorts A to Z, by price, or wishlist first", () => {
    expect(indexOrder(rows, o).map((r) => r.code)).toEqual(["AL", "MA", "PT", "UZ"]);
    expect(indexOrder(rows, { ...o, sort: "price" }).map((r) => r.code)).toEqual(["PT", "MA", "AL", "UZ"]);
    expect(indexOrder(rows, { ...o, sort: "wishlist", wish: new Set(["UZ", "MA"]) }).map((r) => r.code)).toEqual(["MA", "UZ", "PT", "AL"]);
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
