// True ages on the build (Audit 1, 2.3 d and e; Audit 4 C16 to C21, C26, C27).
import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/export";
import { createGeo } from "../src/geo";
import { fromLatest, fromPricesForDates } from "../src/normalize";
import type { Fare } from "../src/types";
import type { Fare as ApiFare, GlobeResponse } from "../ui/src/types";

const geo = createGeo();
const now = Date.parse("2026-12-20T12:00:00Z"), DAY = 86_400_000;
const ago = (d: number) => new Date(now - d * DAY).toISOString();
const fare = (dest: string, depart: string, ret: string | null, price: number, seen: number, o: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: dest, departDate: depart, returnDate: ret, airline: "TP", stops: 1, market: "us", priceUsd: price,
  foundAt: ago(seen), pulledAt: ago(0), originAirport: "IAD", destAirport: dest, source: "out_seed", ...o,
});

describe("the build", () => {
  const snap = buildSnapshot({ geo, now, fares: [
    fare("LIS", "2027-02-03", "2027-02-12", 640, 2),
    fare("MAD", "2027-02-03", "2027-02-12", 300, 9), // over 7 days: gone, however cheap
    fare("OPO", "2027-03-03", null, 200, 1),
    fare("WAS", "2027-03-12", null, 250, 5, { originCity: "OPO", destCity: "WAS", originAirport: "OPO", destAirport: "DCA", source: "in_seed" }),
  ] });
  const globe = snap.files.get("globe.json") as GlobeResponse;
  it("writes seenAt on every fare, and a trip takes its oldest ticket's", () => {
    const pt = globe.countries.PT.cheapestTrip as ApiFare;
    expect(pt.seenAt).toBeTruthy();
    for (const p of pt.trip!.pieces) expect(p.seenAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const two = (snap.files.get("country/PT.json") as { fares: ApiFare[] }).fares.find((f) => f.trip?.kind === "two-one-ways")!;
    expect([two.seenAt, two.seenDaysAgo, two.stale]).toEqual([ago(5), 5, true]);
  });
  it("drops anything over 7 days old, and counts it", () => {
    expect(globe.countries.ES.cheapestTrip).toBeNull();
    expect(snap.stats.rejected["too-old"]).toBe(1);
  });
  it("dashes start after 3 days: stale is 3 days or more, never STALE_DAYS", () => {
    const lis = (snap.files.get("country/PT.json") as { fares: ApiFare[] }).fares.find((f) => f.destCity === "LIS")!;
    expect([lis.seenDaysAgo, lis.stale]).toEqual([2, false]);
  });
});

it("an undated quote never becomes a fare (C26)", () => {
  const ctx = { market: "us", pulledAt: ago(0), source: "out_seed" as const, cityCode: (c: string) => c };
  const row = { origin: "WAS", destination: "LIS", price: 500, departure_at: "2027-02-03T10:00:00-05:00" };
  expect(fromPricesForDates([row, { ...row, link: "/search/X?t=XX&search_date=19122026" }], ctx).map((f) => f.foundAt)).toEqual(["2026-12-19T00:00:00.000Z"]);
  const l = { origin: "WAS", destination: "LIS", value: 500, depart_date: "2027-02-03" };
  expect(fromLatest([l, { ...l, found_at: "2026-12-19T08:00:00" }], ctx).map((f) => f.foundAt)).toEqual(["2026-12-19T08:00:00.000Z"]);
});

it("the planner's legs hide over 7 days too, and their ages are worked out on the phone", async () => {
  const { staticLegSource } = await import("../src/tripbuilder/legs");
  const leg = (price: number, seen: number) => ({ from: "WAS", to: "LIS", depart: "2027-02-03", return: null, priceUsd: price, airline: "TP", stops: 0, foundAt: ago(seen), seenDaysAgo: 0 });
  const src = await staticLegSource(async () => [leg(300, 9), leg(400, 4)], ["WAS"], () => now);
  expect(src.oneWay("WAS", "LIS", "2027-01-01", "2027-12-31").map((l) => [l.priceUsd, l.seenDaysAgo])).toEqual([[400, 4]]);
});
