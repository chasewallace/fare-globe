// "Every country with a complete trip is shown" (Chase, Dec 13): every country with a cheapestTrip in
// globe.json must be on the globe AND in the home list under the default filters (no dates). Runs the real
// snapshot through the same selection code main.ts uses (selection.ts -> homeHtml).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOT_A_DESTINATION } from "./countries";
import { defaultSelection, homeList } from "./selection";
import { shownMap } from "./shown";
import type { Fare, GlobeResponse } from "./types";
import { homeHtml } from "./views";

const ROOT = join(import.meta.dirname, "..", "..");
const GLOBE = join(ROOT, "public", "api", "globe.json");
const SHAPES = join(ROOT, "ui", "public", "generated", "countries-50m.json");

const withTrip = (g: GlobeResponse) =>
  Object.entries(g.countries)
    .filter(([cc, e]) => !NOT_A_DESTINATION.has(cc) && e.cheapestTrip)
    .map(([cc]) => cc)
    .sort();

function render(g: GlobeResponse) {
  const { shown, list } = defaultSelection(g);
  return homeHtml({ view: "anywhere", shown, dates: null, flex: 3, globe: g, fares: list, loading: false, error: null, cached: false, fixtures: false });
}

describe.skipIf(!existsSync(GLOBE))("[snapshot] real public/api/globe.json under the default filters", () => {
  const g = (existsSync(GLOBE) ? JSON.parse(readFileSync(GLOBE, "utf8")) : { countries: {} }) as GlobeResponse;
  const countries = withTrip(g);

  it("has Argentina with a complete trip", () => {
    expect(countries).toContain("AR");
    expect(countries.length).toBeGreaterThan(80);
  });

  it("every country with a complete trip is painted on the globe and listed exactly once, cheapest first", () => {
    const { shown, list } = defaultSelection(g);
    const listed = list.map((f) => f.countryCode);
    for (const cc of countries) {
      expect(shown.get(cc)?.fare, `globe ${cc}`).toBeTruthy();
      expect(listed.filter((x) => x === cc), `list ${cc}`).toHaveLength(1);
    }
    expect(listed.length).toBe(countries.length);
    const prices = list.map((f) => f.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it("countries with no way home are grey and not listed", () => {
    const { shown, list } = defaultSelection(g);
    const grey = Object.entries(g.countries).filter(([, e]) => e.noWayHome).map(([cc]) => cc);
    for (const cc of grey) {
      expect(shown.get(cc), cc).toEqual({ fare: null, noWayHome: true });
      expect(list.some((f) => f.countryCode === cc), cc).toBe(false);
    }
  });

  it("the rendered home list has a row for every country with a complete trip (Argentina included)", () => {
    const html = render(g);
    for (const cc of countries) expect(html, cc).toContain(`data-cc="${cc}"`);
    expect(html).toContain('data-cc="AR"');
    expect(html).not.toContain("One way");
    expect(html).not.toContain("~$");
  });

  it.skipIf(!existsSync(SHAPES))("every country with a complete trip has a globe shape to paint", () => {
    const topo = JSON.parse(readFileSync(SHAPES, "utf8"));
    const ids = new Set(topo.objects.countries.geometries.map((x: { id: string }) => x.id));
    for (const cc of countries) expect(ids.has(cc), cc).toBe(true);
  });
});

const fare = (cc: string, price: number, oneWay: boolean): Fare => ({
  price, depart: "2026-12-29", return: oneWay ? null : "2027-01-10", oneWay, originAirport: "IAD", destAirport: "EZE", destCity: "BUE",
  destCityName: "Buenos Aires", countryCode: cc, airline: "", stops: 1, market: "us", seenDaysAgo: 0, stale: false,
});

describe("older snapshots (no cheapestTrip): round trips only, never a bare one-way", () => {
  // The Dec 13 bot snapshot had only `cheapest` per country; Argentina's was a $287 one-way.
  const g: GlobeResponse = { asOf: "2026-12-13T02:34:25Z", countries: { AR: { cheapest: fare("AR", 287, true) }, CL: { cheapest: fare("CL", 718, false) }, BO: { cheapest: null } } };

  it("a one-way-only country is grey with no way home, and is not listed", () => {
    const shown = shownMap(g);
    expect(shown.get("AR")).toEqual({ fare: null, noWayHome: true });
    expect(homeList(shown).map((f) => f.countryCode)).toEqual(["CL"]);
    const html = render(g);
    expect(html).not.toContain('data-cc="AR"');
    expect(html).not.toContain("$287");
    expect(html).not.toContain('data-cc="BO"');
  });

  it("the list has no row cap (the old cap of 50 hid ranks 51+)", () => {
    const many: GlobeResponse = { asOf: "", countries: {} };
    const ccs = ["AR", "BR", "CL", "PE", "CO", "EC", "UY", "PY", "BO", "VE"];
    for (let i = 0; i < 120; i++) many.countries[`${ccs[i % 10]}${i}`] = { cheapestTrip: fare(`${ccs[i % 10]}${i}`, 300 + i, false) };
    expect(homeList(shownMap(many))).toHaveLength(120);
  });
});
