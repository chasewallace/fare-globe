// Multi-country trips (src/multi.ts) and the hop pulls behind them (src/hops.ts, the edge "hops" phase).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { HOPS, MULTI } from "../src/config";
import { jobPhase, type EdgeJob } from "../src/edge/jobs";
import { planEdgeQueue } from "../src/edge/plan";
import { buildSnapshot, apiFare } from "../src/export";
import { createGeo } from "../src/geo";
import { anchorPrice, dcAnchors, hopPairs, rankHopPairs } from "../src/hops";
import { buildMultiTrips, multiDoc } from "../src/multi";
import { nonDcKey } from "../src/nondc";
import { rejectReason } from "../src/rejects";
import type { Fare } from "../src/types";
import { sqliteD1 } from "./helpers/sqlite-d1";

const geo = createGeo();
const NOW = Date.parse("2026-12-15T03:00:00Z");
const tmp = mkdtempSync(join(tmpdir(), "multi-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const fare = (from: string, to: string, depart: string, price: number, ret: string | null = null, extra: Partial<Fare> = {}): Fare => ({
  originCity: from, destCity: to, departDate: depart, returnDate: ret, airline: "XX", stops: 0, market: "us", priceUsd: price,
  foundAt: "2026-12-14T00:00:00Z", pulledAt: "2026-12-14T00:00:00Z", source: from === "WAS" || to === "WAS" ? "route" : "nondc", ...extra,
});

describe("hop pairs", () => {
  it("pairs cities of a cluster in different countries, both ways, within the distance cap", () => {
    const pairs = hopPairs([{ label: "t", cities: ["PAR", "MAD", "BCN", "BKK"] }], geo);
    expect(pairs).toContainEqual({ from: "PAR", to: "MAD" });
    expect(pairs).toContainEqual({ from: "MAD", to: "PAR" });
    expect(pairs).toContainEqual({ from: "BCN", to: "PAR" });
    expect(pairs).not.toContainEqual({ from: "MAD", to: "BCN" }); // same country adds no country
    expect(pairs.some((p) => p.from === "BKK" || p.to === "BKK")).toBe(false); // > HOPS.maxKm from Europe
  });

  it("the shipped clusters fit the daily cap on a 3-day rotation", () => {
    const { clusters } = JSON.parse(readFileSync(join(__dirname, "../data/hop-clusters.json"), "utf8"));
    const pairs = hopPairs(clusters, geo);
    expect(pairs.length).toBeGreaterThan(150);
    expect(pairs.length / 3).toBeLessThanOrEqual(HOPS.dailyMax);
  });

  it("pulls pairs DC already reaches cheaply first", () => {
    const anchors = dcAnchors([fare("WAS", "PAR", "2027-03-01", 300), fare("MAD", "WAS", "2027-03-09", 350), fare("WAS", "ROM", "2027-04-01", 500, "2027-04-12")], geo, NOW);
    expect(anchorPrice({ from: "PAR", to: "MAD" }, anchors)).toBe(650);
    expect(anchorPrice({ from: "ROM", to: "VIE" }, anchors)).toBe(500);
    expect(anchorPrice({ from: "AMS", to: "BER" }, anchors)).toBeNull();
    const ranked = rankHopPairs([{ from: "AMS", to: "BER" }, { from: "PAR", to: "MAD" }, { from: "ROM", to: "VIE" }], anchors);
    expect(ranked.map((p) => p.from)).toEqual(["ROM", "PAR", "AMS"]);
  });
});

describe("edge plan: the hops phase", () => {
  const clusters = () => {
    const p = join(tmp, `hops-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(p, JSON.stringify({ clusters: [{ label: "t", cities: ["PAR", "MAD", "BCN"] }] }));
    return p;
  };
  const base = { trips: { enabled: false }, extraPairsPath: "", nondc: false };

  it("queues the hop pairs after the non-DC pull and before return legs and fill, as phase hops", async () => {
    const d = sqliteD1();
    const plan = await planEdgeQueue(d, geo, NOW, new Set(), { ...base, hopClustersPath: clusters() });
    expect(plan.byType.hops).toBe(4);
    const jobs = plan.rows.map((r) => JSON.parse(r.job_json) as EdgeJob);
    const phases = jobs.map(jobPhase);
    const first = phases.indexOf("hops");
    expect(phases.slice(0, first).every((p) => p === "routes")).toBe(true);
    expect(phases.slice(first + 4).every((p) => p === "returns" || p === "fill")).toBe(true);
    const keys = plan.rows.filter((_, i) => phases[i] === "hops").map((r) => r.job_key);
    expect(keys).toContain(nonDcKey("route", "PAR", "MAD"));
    expect(keys).not.toContain(nonDcKey("route", "MAD", "BCN"));
    const u = new URL(plan.rows[first].url);
    expect(u.pathname).toContain("prices_for_dates");
    expect(u.searchParams.get("one_way")).toBe("true");
  });

  it("stops at the day's cap and is off with hops: false", async () => {
    const d = sqliteD1();
    const full = await planEdgeQueue(d, geo, NOW, new Set(), { ...base, hopClustersPath: clusters(), spent: { hops: HOPS.dailyMax } });
    expect(full.byType.hops).toBe(0);
    const some = await planEdgeQueue(d, geo, NOW, new Set(), { ...base, hopClustersPath: clusters(), spent: { hops: HOPS.dailyMax - 1 } });
    expect(some.byType.hops).toBe(1);
    const off = await planEdgeQueue(d, geo, NOW, new Set(), { ...base, hopClustersPath: clusters(), hops: false });
    expect(off.byType.hops).toBe(0);
  });
});

describe("short hops between non-DC cities", () => {
  it("keep budget-airline fares, while DC fares and long hops keep the $50 floor", () => {
    expect(rejectReason(fare("MAD", "LIS", "2027-03-01", 25), geo, NOW)).toBeNull();
    expect(rejectReason(fare("MAD", "LIS", "2027-03-01", 5), geo, NOW)).toBe("under-min-price");
    expect(rejectReason(fare("WAS", "PAR", "2027-03-01", 25), geo, NOW)).toBe("under-min-price");
    expect(rejectReason(fare("MAD", "BKK", "2027-03-01", 25), geo, NOW)).toBe("under-min-price");
  });
});

// DC -> Paris (lands Mar 2), Paris -> Madrid, Madrid -> Lisbon, home; plus a Rome round trip with a Vienna side trip.
const FARES: Fare[] = [
  fare("WAS", "PAR", "2027-03-01", 300, null, { originAirport: "IAD", destAirport: "CDG", departAt: "2027-03-01T18:00:00-05:00", durationToMin: 480 }),
  fare("PAR", "MAD", "2027-03-05", 40),
  fare("MAD", "WAS", "2027-03-07", 100), // 1 night after landing in Madrid: too short
  fare("MAD", "WAS", "2027-03-09", 350),
  fare("MAD", "BCN", "2027-03-07", 20), // same country: never a hop
  fare("MAD", "LIS", "2027-03-08", 30),
  fare("LIS", "WAS", "2027-03-12", 320),
  // a longer, cheaper Paris + Madrid trip: 22 nights
  fare("WAS", "PAR", "2027-03-20", 200),
  fare("PAR", "MAD", "2027-03-31", 40),
  fare("MAD", "WAS", "2027-04-11", 100),
  // Rome round trip, Vienna side trip
  fare("WAS", "ROM", "2027-04-01", 500, "2027-04-12"),
  fare("ROM", "VIE", "2027-04-04", 60),
  fare("VIE", "ROM", "2027-04-08", 70),
  // departed hop: ignored
  fare("PAR", "MAD", "2026-12-01", 10),
];

describe("multi-country trips", () => {
  const { trips, stats } = buildMultiTrips(FARES.filter((f) => !rejectReason(f, geo, NOW)), geo, NOW);
  const find = (cities: string[], nights?: number) => trips.find((t) => t.cities.join() === cities.join() && (nights === undefined || t.nights === nights));

  it("prices an open jaw from three real one-ways, with sensible gaps", () => {
    const t = find(["PAR", "MAD"], 8)!;
    expect(t).toBeDefined();
    expect(t.shape).toBe("open-jaw");
    expect(t.countries).toEqual(["FR", "ES"]);
    expect(t.total).toBe(690); // not the $100 home 1 night after landing
    expect(t.fares.map((f) => f.departDate)).toEqual(["2027-03-01", "2027-03-05", "2027-03-09"]);
    expect(t.total).toBe(t.fares.reduce((s, f) => s + f.priceUsd, 0));
  });

  it("keeps the cheapest trip per band of nights, so a short version survives next to a cheaper long one", () => {
    const long = find(["PAR", "MAD"], 22)!;
    expect(long.total).toBe(340);
    expect(find(["PAR", "MAD"], 8)).toBeDefined();
    expect(trips.every((t) => t.nights <= MULTI.maxTotalNights)).toBe(true);
  });

  it("chains three countries", () => {
    const t = find(["PAR", "MAD", "LIS"])!;
    expect(t.countries).toEqual(["FR", "ES", "PT"]);
    expect(t.total).toBe(300 + 40 + 30 + 320);
    expect(stats.threePlus).toBeGreaterThanOrEqual(1);
  });

  it("builds a side trip inside a round trip", () => {
    const t = find(["ROM", "VIE"])!;
    expect(t.shape).toBe("side-trip");
    expect(t.total).toBe(630);
    expect(t.depart).toBe("2027-04-01");
    expect(t.ret).toBe("2027-04-12");
    const doc = multiDoc(t, (f) => apiFare(f, geo, NOW));
    expect(doc.label).toBe("round trip + 2 tickets");
    expect(doc.price).toBe(630);
    expect(doc.legs).toHaveLength(3);
  });

  it("never uses a same-country hop or a departed fare", () => {
    expect(trips.some((t) => t.fares.some((f) => f.destCity === "BCN" || f.departDate < "2026-12-15"))).toBe(false);
  });

  it("lands in multi.json in the snapshot", () => {
    const snap = buildSnapshot({ fares: FARES, geo, now: NOW });
    const doc = snap.files.get("multi.json") as { trips: { price: number; legs: { price: number }[] }[] };
    expect(doc.trips.length).toBe(trips.length);
    for (const t of doc.trips) expect(t.price).toBe(t.legs.reduce((s, l) => s + l.price, 0));
    expect(snap.stats.multi.trips).toBe(trips.length);
  });
});
