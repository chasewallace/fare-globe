import { describe, it, expect } from "vitest";
import { joinPair, joinAll, indexLegs, arrivalDate, NO_FARE_LABEL, daysBetween } from "../src/join";
import { generatePairs } from "../src/pairs";
import { createGeo } from "../src/geo";
import { fromPricesForDates, fromLatest } from "../src/normalize";
import type { CityPair, Fare } from "../src/types";
import { hasSpikeFixtures, spikeRows, hasProbeFixtures, probeBody } from "./helpers/fixtures";

const NOW = Date.UTC(2026, 11, 13, 12);
const PAIR: CityPair = { a: "BUE", b: "SCL", km: 1140 };

let n = 0;
function f(o: string, d: string, date: string, price: number, over: Partial<Fare> = {}): Fare {
  return {
    originCity: o, destCity: d, departDate: date, returnDate: null, airline: `X${n++}`, stops: 0, market: "us", priceUsd: price,
    foundAt: "2026-12-11T00:00:00.000Z", pulledAt: "2026-12-13T00:00:00.000Z", source: "out_seed", ...over,
  };
}
const out = (date: string, price: number, over: Partial<Fare> = {}) => f("WAS", "BUE", date, price, over);
const inb = (date: string, price: number, over: Partial<Fare> = {}) => f("SCL", "WAS", date, price, { source: "in_seed", ...over });
const rt = (city: string, date: string, ret: string, price: number) => f("WAS", city, date, price, { returnDate: ret });
const join = (fares: Fare[], month = "2027-01") => joinPair(PAIR, month, indexLegs(fares, NOW), NOW);

describe("join: date order", () => {
  it("rejects an inbound that leaves before (or on) the outbound arrival date, even if cheaper", () => {
    const c = join([out("2027-01-10", 300), inb("2027-01-05", 100), inb("2027-01-11", 200), inb("2027-01-20", 250)]);
    expect(c.kind).toBe("real");
    expect(c.inb!.departDate).toBe("2027-01-20"); // 01-11 is the arrival day (unknown duration -> next day), not after it
    expect(c.totalUsd).toBe(550);
  });

  it("uses departAt + duration to compute arrival (overnight flight lands next day)", () => {
    const o = out("2027-01-10", 300, { departAt: "2027-01-10T22:00:00-05:00", durationToMin: 600 });
    expect(arrivalDate(o)).toBe("2027-01-11");
    const sameDay = out("2027-01-10", 300, { departAt: "2027-01-10T06:00:00-05:00", durationToMin: 120 });
    expect(arrivalDate(sameDay)).toBe("2027-01-10");
  });

  it("no date-compatible inbound -> falls through (not a real combo)", () => {
    const c = join([out("2027-01-25", 300), inb("2027-01-03", 100)]);
    expect(c.kind).toBe("none");
    expect(c.missing).toEqual([]);
  });
});

describe("join: stay window vs flexible dates", () => {
  const daily = { source: "route" as const };
  it("with per-day data on both legs, the stay must be 3-21 days", () => {
    const fares = [out("2027-01-10", 300, daily), inb("2027-01-12", 50, daily), inb("2027-02-20", 60, daily), inb("2027-01-20", 200, daily)];
    const c = join(fares);
    expect(c.flexibleDates).toBe(false);
    expect(c.inb!.departDate).toBe("2027-01-20"); // 1-day and 40-day stays rejected
    const stay = daysBetween(arrivalDate(c.out!), c.inb!.departDate);
    expect(stay).toBeGreaterThanOrEqual(3);
    expect(stay).toBeLessThanOrEqual(21);
  });

  it("monthly-only data -> date order enforced, labelled flexible dates", () => {
    const c = join([out("2027-01-10", 300), inb("2027-01-12", 50)]);
    expect(c.kind).toBe("real");
    expect(c.flexibleDates).toBe(true);
    expect(c.label).toContain("flexible dates");
  });

  it("only outbound months are joined; inbound may be in the next month", () => {
    const fares = [out("2027-01-28", 300), inb("2027-02-05", 100), out("2027-02-10", 999)];
    expect(join(fares, "2027-01").out!.departDate).toBe("2027-01-28");
    expect(join(fares, "2027-01").inb!.departDate).toBe("2027-02-05");
  });
});

describe("join: estimate fallback and override", () => {
  it("no one-ways -> 0.5*RT(A) + 0.5*RT(B), flagged estimate", () => {
    const c = join([rt("BUE", "2027-01-05", "2027-01-15", 978), rt("SCL", "2027-01-09", "2027-01-20", 1074)]);
    expect(c.kind).toBe("estimate");
    expect(c.estimate).toBe(true);
    expect(c.totalUsd).toBe(0.5 * 978 + 0.5 * 1074);
  });

  it("estimate uses the cheapest RT in the month for each city", () => {
    const c = join([rt("BUE", "2027-01-05", "2027-01-15", 978), rt("BUE", "2027-01-07", "2027-01-15", 800), rt("SCL", "2027-01-09", "2027-01-20", 1000), rt("SCL", "2027-02-09", "2027-02-20", 10)]);
    expect(c.totalUsd).toBe(400 + 500);
  });

  it("real one-ways override an estimate even when the estimate is cheaper", () => {
    const c = join([rt("BUE", "2027-01-05", "2027-01-15", 200), rt("SCL", "2027-01-09", "2027-01-20", 200), out("2027-01-10", 600), inb("2027-01-20", 600)]);
    expect(c.kind).toBe("real");
    expect(c.estimate).toBe(false);
    expect(c.totalUsd).toBe(1200);
  });

  it("only one RT side -> no estimate; nothing at all -> 'no recent fare for this leg' with the missing legs", () => {
    const c = join([rt("BUE", "2027-01-05", "2027-01-15", 978), out("2027-01-10", 300)]);
    expect(c.kind).toBe("none");
    expect(c.label).toBe(NO_FARE_LABEL);
    expect(c.missing).toEqual(["in"]);
    expect(join([]).missing).toEqual(["out", "in"]);
  });
});

describe("join: price age", () => {
  it("age = older leg; >7 days is stale", () => {
    const fresh = join([out("2027-01-10", 300, { foundAt: "2026-12-12T00:00:00Z" }), inb("2027-01-20", 300, { foundAt: "2026-12-10T00:00:00Z" })]);
    expect(fresh.ageDays).toBe(3);
    expect(fresh.stale).toBe(false);
    expect(fresh.label).toMatch(/^seen 3 days ago/);
    const old = join([out("2027-01-10", 300, { foundAt: "2026-12-01T00:00:00Z" }), inb("2027-01-20", 300)]);
    expect(old.ageDays).toBe(12);
    expect(old.stale).toBe(true);
    expect(old.label).toContain("stale");
  });

  it("past departures are ignored", () => {
    expect(join([out("2026-12-01", 100), inb("2026-12-10", 100)], "2026-12").kind).toBe("none");
  });
});

describe.skipIf(!hasSpikeFixtures || !hasProbeFixtures)("join on spike + probe data (fixtures)", () => {
  it("produces real combos with valid date order, estimates, and the BUE-SCL estimate (~$1,026)", () => {
    const geo = createGeo();
    const ctx = { pulledAt: "2026-12-13T01:04:00Z", cityCode: geo.cityCode };
    const fares: Fare[] = [];
    for (const m of ["2026-12", "2027-01", "2027-02"]) {
      for (const o of ["WAS", "BWI"]) {
        fares.push(...fromPricesForDates(spikeRows(`outbound_${o}_${m}_ow`), { ...ctx, market: "us", source: "out_seed" }));
        fares.push(...fromPricesForDates(spikeRows(`outbound_${o}_${m}_rt`), { ...ctx, market: "us", source: "out_seed" }));
        fares.push(...fromPricesForDates(spikeRows(`inbound_${o}_${m}`), { ...ctx, market: "us", source: "in_seed" }));
      }
    }
    fares.push(...fromLatest(probeBody("a1").data, { ...ctx, market: "us", source: "in_catchall" }));
    fares.push(...fromPricesForDates(probeBody("d1").data, { ...ctx, market: "us", source: "route" }));
    const now = Date.parse("2026-12-13T02:00:00Z");
    const cities = [...new Set(fares.flatMap((x) => [x.originCity, x.destCity]))];
    const pairs = generatePairs([...cities, "BUE", "SCL"], geo);
    const combos = joinAll(pairs, fares, ["2026-12", "2027-01", "2027-02"], now);
    const real = combos.filter((c) => c.kind === "real");
    expect(real.length).toBeGreaterThan(20);
    for (const c of real) {
      expect(c.inb!.departDate > arrivalDate(c.out!)).toBe(true);
      expect(c.totalUsd).toBe(c.out!.priceUsd + c.inb!.priceUsd);
      expect(c.ageDays).not.toBeNull();
    }
    expect(combos.some((c) => c.kind === "estimate")).toBe(true);
    // Spike: no BUE-in / SCL-home one-ways, RT BUE $978 + RT SCL $1074 in the sample.
    const bueScl = combos.filter((c) => c.a === "BUE" && c.b === "SCL" && c.kind !== "none");
    expect(bueScl.length).toBeGreaterThan(0);
    expect(bueScl.every((c) => c.kind === "estimate")).toBe(true);
  });
});
