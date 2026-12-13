import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { coverageReport } from "../scripts/coverage-report";
import type { CountryStatus } from "../src/coverage";
import { classifyGaps, gapMarkdown, inboundByCountry, OUTBOUND_GAPS, RETURN_GAPS, summarizeGaps } from "../src/gaps";
import { createGeo } from "../src/geo";
import { cellKey, type Cell } from "../src/search";
import type { Fare, RouteState } from "../src/types";

const geo = createGeo();
const NOW = Date.parse("2026-12-13T12:00:00Z");
const fare = (o: string, d: string, ret: string | null = null, over: Partial<Fare> = {}): Fare => ({
  originCity: o, destCity: d, departDate: "2027-02-01", returnDate: ret, airline: "", stops: 1, market: "us", priceUsd: 500,
  foundAt: "2026-12-12T00:00:00Z", pulledAt: "2026-12-12T00:00:00Z", source: "route", ...over,
});
const best = (f: Fare) => ({ fare: f, itineraries: 1, searchDays: 1, historyDays: 1, single: true, neighborMedian: null, weak: false });
const cell = (kind: Cell["kind"], origin: string, dest: string, trip: "rt" | "ow", cc: string, rows: number | null): Cell => ({
  key: cellKey(kind, origin, dest, "", trip), kind, origin, dest, country: cc, month: "", trip,
  lastChecked: rows === null ? null : NOW - 86_400_000, rows: rows ?? 0, bestPrice: null, bestDepart: null, bestReturn: null, checks: rows === null ? 0 : 1, emptyStreak: rows ? 0 : 1,
});
const both = (city: string, cc: string, rows: number | null) => [cell("fill", "WAS", city, "rt", cc, rows), cell("fill", "WAS", city, "ow", cc, rows)];
const inRoute = (origin: string, hadRows: boolean): RouteState => ({
  key: `in_route:${origin}:WAS`, kind: "in_route", origin, destination: "WAS", oneWay: true, market: "us", value: 1, lastPulled: NOW, emptyStreak: hadRows ? 0 : 1,
  nextDue: null, volatility: 1, lastMinPrice: hadRows ? 400 : null, pulls: 1,
});

describe("inboundByCountry", () => {
  it("keeps international fares into WAS/BWI departing today or later, by origin country", () => {
    const m = inboundByCountry(
      [fare("MVD", "WAS"), fare("BUE", "BWI", null, { originAirport: "EZE" }), fare("NYC", "WAS"), fare("LIS", "WAS", null, { departDate: "2026-12-01" }), fare("WAS", "LIS")],
      geo, "2026-12-13",
    );
    expect([...m.keys()].sort()).toEqual(["AR", "UY"]);
  });
});

describe("classifyGaps", () => {
  const cities: Record<string, string[]> = { PT: ["LIS"], UY: ["MVD", "PDP"], PY: ["ASU", "AGT"], LU: ["LUX"], NL: ["AMS"], MN: ["ULN"], AU: ["SYD"], CL: ["SCL"], KE: ["NBO"] };
  const status = new Map<string, CountryStatus>([
    ["AU", { rt: best(fare("WAS", "SYD", "2027-02-20")) }],
    ["CL", { ow: best(fare("WAS", "SCL")) }],
    ["KE", { rt: best(fare("WAS", "NBO", "2027-02-20")), ow: best(fare("WAS", "NBO")) }],
  ]);
  const gaps = classifyGaps({
    countries: Object.keys(cities),
    status,
    inbound: new Set(["NL", "KE"]),
    cells: [...both("LUX", "LU", 0), ...both("MVD", "UY", 0), ...both("ASU", "PY", 0), ...both("AGT", "PY", 0), ...both("LIS", "PT", 2), cell("fill", "WAS", "ULN", "rt", "MN", 0), cell("return", "SCL", "WAS", "ow", "CL", 0)],
    routes: [inRoute("SYD", false)],
    citiesFor: (cc) => cities[cc],
    geo,
  });
  const by = Object.fromEntries(gaps.map((g) => [g.cc, g]));

  it("sorts no-fare countries by cause", () => {
    expect(by.NL.outbound).toBe("inbound-only"); // fares into DC, none out
    expect(by.LU.outbound).toBe("source-empty"); // its one city asked both ways, empty
    expect(by.PY.outbound).toBe("source-empty"); // both cities asked, empty
    expect(by.UY.outbound).toBe("source-likely"); // hub empty, PDP not asked yet
    expect(by.UY).toMatchObject({ cities: 2, citiesAskedBothWays: 1 });
    expect(by.MN.outbound).toBe("pending"); // only the round trip asked so far
    expect(by.PT.outbound).toBe("dropped"); // rows came back, no valid fare left
  });

  it("sorts covered countries by return leg, and notes the missing trip type", () => {
    expect(by.KE).toMatchObject({ outbound: "covered", ret: "has-return" });
    expect(by.AU).toMatchObject({ outbound: "covered", ret: "return-empty", missingTrip: "ow" }); // combo leg SYD->WAS came back empty
    expect(by.CL).toMatchObject({ outbound: "covered", ret: "return-empty", missingTrip: "rt" }); // return cell SCL->WAS came back empty
    expect(by.NL.ret).toBeUndefined();
  });

  it("summarizes into buckets that add up, and renders markdown", () => {
    const s = summarizeGaps(gaps);
    expect(OUTBOUND_GAPS.reduce((n, k) => n + s.outbound[k].length, 0)).toBe(gaps.length);
    expect(RETURN_GAPS.reduce((n, k) => n + s.ret[k].length, 0)).toBe(s.outbound.covered.length);
    expect(s.missingOw).toEqual(["AU"]);
    const md = gapMarkdown(s, { UY: "Uruguay" });
    expect(md).toContain("UY Uruguay");
    expect(md).toContain("| Has an outbound fare | 3 |");
  });
});

describe("[snapshot] coverage report on the committed SQLite (no API calls)", () => {
  it("every country with a commercial airport lands in exactly one bucket", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-gaps-"));
    const db = join(dir, "a.sqlite");
    copyFileSync(new URL("../data/antipode.sqlite", import.meta.url), db);
    const { summary, markdown } = await coverageReport(db, NOW);
    expect(summary.countries).toBe(226);
    expect(OUTBOUND_GAPS.reduce((n, k) => n + summary.outbound[k].length, 0)).toBe(226);
    expect(RETURN_GAPS.reduce((n, k) => n + summary.ret[k].length, 0)).toBe(summary.outbound.covered.length);
    expect(markdown).toContain("Countries with a commercial airport: **226**");
  });
});
