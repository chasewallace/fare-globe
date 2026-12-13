import { describe, expect, it } from "vitest";
import combosAR from "../fixtures/combos-AR.json";
import { buildRoute, comboTitle, headlineOf, sortOptions, ticketCount } from "./trip";
import type { Combo, CombosResponse } from "./types";

const combos = (combosAR as unknown as CombosResponse).combos;
const buSc = combos.find((c) => c.cityA === "BUE" && c.cityB === "SCL") as Combo;

describe("combos", () => {
  it("fixture has the Buenos Aires in / Santiago home combo", () => {
    expect(buSc).toBeTruthy();
  });
  it("headline is the cheapest priced option", () => {
    const h = headlineOf({ ...buSc, headline: null })!;
    const totals = buSc.options.map((o) => o.total).filter((t): t is number => t != null);
    expect(h.total).toBe(Math.min(...totals));
  });
  it("sorts unpriced options last", () => {
    const sorted = sortOptions(buSc.options);
    const firstNull = sorted.findIndex((o) => o.total == null);
    if (firstNull >= 0) expect(sorted.slice(firstNull).every((o) => o.total == null)).toBe(true);
  });
  it("every option's route starts and ends at home", () => {
    for (const o of buSc.options) {
      const r = buildRoute(buSc, o);
      expect(r.places[0].home).toBe(true);
      expect(r.places[r.places.length - 1].home).toBe(true);
      expect(r.segments.length).toBe(r.places.length - 1);
    }
  });
  it("round trip to A visits B by ground and comes back to A to fly home", () => {
    const o = buSc.options.find((x) => x.structure === "rt-a-ground-back")!;
    const r = buildRoute(buSc, o);
    expect(r.segments.map((s) => s.kind)).toEqual(["flight", "ground", "ground", "flight"]);
    expect(ticketCount(o)).toBe(1);
  });
  it("titles a two-country combo by country", () => {
    expect(comboTitle(buSc, (cc) => ({ AR: "Argentina", CL: "Chile" })[cc] ?? cc)).toBe("Argentina + Chile");
  });
});
