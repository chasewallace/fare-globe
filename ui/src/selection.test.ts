// "No Argentina deals" (Chase, Dec 13): every country with a price in globe.json must be on the globe AND in
// the home list under the default filters (round trip, no dates). Runs the real snapshot through the same
// selection code main.ts uses (selection.ts -> homeHtml).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOT_A_DESTINATION } from "./countries";
import { defaultSelection, homeList } from "./selection";
import { shownMap } from "./triptype";
import type { Fare, GlobeResponse } from "./types";
import { homeHtml } from "./views";

const ROOT = join(import.meta.dirname, "..", "..");
const GLOBE = join(ROOT, "public", "api", "globe.json");
const SHAPES = join(ROOT, "ui", "public", "generated", "countries-50m.json");

const priced = (g: GlobeResponse) =>
  Object.entries(g.countries)
    .filter(([cc, e]) => !NOT_A_DESTINATION.has(cc) && (e.cheapest || e.cheapestRoundTrip || e.cheapestOneWay))
    .map(([cc]) => cc)
    .sort();

function render(g: GlobeResponse, trip: "rt" | "ow") {
  const { shown, list } = defaultSelection(g, trip);
  return homeHtml({ view: "anywhere", trip, shown, dates: null, flex: 3, globe: g, fares: list.ranked, otherFares: list.otherType, loading: false, error: null, cached: false, fixtures: false });
}

describe.skipIf(!existsSync(GLOBE))("real public/api/globe.json under the default filters", () => {
  const g = JSON.parse(readFileSync(GLOBE, "utf8")) as GlobeResponse;
  const countries = priced(g);

  it("has Argentina with a fare", () => {
    expect(countries).toContain("AR");
    expect(countries.length).toBeGreaterThan(100);
  });

  for (const trip of ["rt", "ow"] as const) {
    it(`${trip}: every country with a fare is painted on the globe and listed exactly once`, () => {
      const { shown, list } = defaultSelection(g, trip);
      const listed = [...list.ranked, ...list.otherType].map((f) => f.countryCode);
      for (const cc of countries) {
        expect(shown.get(cc)?.fare, `globe ${cc}`).toBeTruthy();
        expect(listed.filter((x) => x === cc), `list ${cc}`).toHaveLength(1);
      }
      expect(listed.length).toBe(countries.length);
      // ranked = the selected type only, cheapest first; the rest carry the other type
      expect(list.ranked.every((f) => f.oneWay === (trip === "ow"))).toBe(true);
      expect(list.otherType.every((f) => f.oneWay === (trip === "rt"))).toBe(true);
      const prices = list.ranked.map((f) => f.price);
      expect(prices).toEqual([...prices].sort((a, b) => a - b));
    });

    it(`${trip}: the rendered home list has a row for every country with a fare (Argentina included)`, () => {
      const html = render(g, trip);
      for (const cc of countries) expect(html, cc).toContain(`data-cc="${cc}"`);
      expect(html).toContain('data-cc="AR"');
    });
  }

  it.skipIf(!existsSync(SHAPES))("every country with a fare has a globe shape to paint", () => {
    const topo = JSON.parse(readFileSync(SHAPES, "utf8"));
    const ids = new Set(topo.objects.countries.geometries.map((x: { id: string }) => x.id));
    for (const cc of countries) expect(ids.has(cc), cc).toBe(true);
  });
});

const fare = (cc: string, price: number, oneWay: boolean): Fare => ({
  price, depart: "2026-12-29", return: oneWay ? null : "2027-01-10", oneWay, originAirport: "IAD", destAirport: "EZE", destCity: "BUE",
  destCityName: "Buenos Aires", countryCode: cc, airline: "", stops: 1, market: "us", seenDaysAgo: 0, stale: false, estimate: false,
});

describe("regression: the Dec 13 nightly snapshot (old format, Argentina one-way only)", () => {
  // The bot snapshot Chase's phone loaded had only `cheapest` per country; Argentina's was a $287 one-way.
  // The round-trip default ranked round trips only, so Argentina was painted but missing from the list.
  const g: GlobeResponse = { asOf: "2026-12-13T02:34:25Z", countries: { AR: { cheapest: fare("AR", 287, true) }, CL: { cheapest: fare("CL", 718, false) }, BO: { cheapest: null } } };

  it("Argentina shows on the globe with its one-way fare and in the list with the one-way label", () => {
    const shown = shownMap(g, "rt");
    expect(shown.get("AR")).toMatchObject({ fare: { price: 287 }, otherType: true });
    const list = homeList(shown);
    expect(list.ranked.map((f) => f.countryCode)).toEqual(["CL"]);
    expect(list.otherType.map((f) => f.countryCode)).toEqual(["AR"]);
    const html = render(g, "rt");
    expect(html).toContain('data-cc="AR"');
    expect(html).toContain("Only one-way fares seen");
    expect(html).toMatch(/data-cc="AR"[\s\S]*tag-other">one-way/);
    expect(html).not.toContain('data-cc="BO"'); // no fare: not listed (grey on the globe)
  });

  it("the list has no row cap (the old cap of 50 hid ranks 51+)", () => {
    const many: GlobeResponse = { asOf: "", countries: {} };
    const ccs = ["AR", "BR", "CL", "PE", "CO", "EC", "UY", "PY", "BO", "VE"];
    for (let i = 0; i < 120; i++) many.countries[`${ccs[i % 10]}${i}`] = { cheapest: fare(`${ccs[i % 10]}${i}`, 300 + i, false) };
    expect(homeList(shownMap(many, "rt")).ranked).toHaveLength(120);
  });
});
