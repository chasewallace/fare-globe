// One order everywhere (Audit 4 C22 to C25): fit first, then fresh first, then cheapest.
import { describe, expect, it } from "vitest";
import { upsertFares } from "../src/db";
import { buildSnapshot } from "../src/export";
import { createGeo } from "../src/geo";
import { prune } from "../scripts/export-snapshot";
import { sqliteD1 } from "../scripts/lib/sqlite-d1";
import type { Fare } from "../src/types";
import type { Fare as ApiFare, GlobeResponse, StatesResponse } from "../ui/src/types";

const geo = createGeo();
const now = Date.parse("2026-12-20T12:00:00Z"), DAY = 86_400_000;
const ago = (d: number) => new Date(now - d * DAY).toISOString();
const t = (dep: string, arr: string, min: number, airports: string) => `${Date.parse(dep + "Z") / 1000}${Date.parse(arr + "Z") / 1000}${String(min).padStart(6, "0")}${airports}`;
/** A round-trip Aviasales link: nonstop both ways, or with two stops out. */
const NONSTOP = `/search/X?t=TP${t("2027-02-03T18:00", "2027-02-04T07:00", 420, "IADLIS")}${t("2027-02-12T10:00", "2027-02-12T13:00", 480, "LISIAD")}_x&search_date=19122026`;
const TWO_STOPS = `/search/X?t=UA${t("2027-02-03T18:00", "2027-02-04T15:00", 900, "IADORDLHRLIS")}${t("2027-02-12T10:00", "2027-02-12T13:00", 480, "LISIAD")}_x&search_date=19122026`;
const rt = (dest: string, price: number, seen: number, link?: string, o: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: dest, departDate: "2027-02-03", returnDate: "2027-02-12", airline: "TP", stops: 0, market: "us", priceUsd: price,
  foundAt: ago(seen), pulledAt: ago(0), originAirport: "IAD", destAirport: dest, source: "out_seed", link, ...o,
});
const head = (fares: Fare[], file = "globe.json", cc = "PT") => ((buildSnapshot({ geo, now, fares }).files.get(file) as GlobeResponse).countries[cc].cheapestTrip as ApiFare);

describe("the build's order", () => {
  it("a trip you'd take beats a cheaper one with two stops, and every fare says its fit", () => {
    const f = head([rt("LIS", 400, 1, TWO_STOPS, { airline: "UA", stops: 2 }), rt("LIS", 600, 1, NONSTOP)]);
    expect([f.price, f.fit]).toEqual([600, 0]);
  });
  it("a fresh price beats an older cheaper one; the older one is a lead, not the headline", () => {
    expect(head([rt("LIS", 300, 5, NONSTOP), rt("LIS", 500, 1, NONSTOP, { airline: "S4" })]).price).toBe(500);
  });
  it("fit and age tie: the cheapest wins", () => expect(head([rt("LIS", 520, 1), rt("LIS", 480, 2, undefined, { airline: "S4" })]).price).toBe(480));
  it("the list (cheapest.json) and a country's rows follow it too", () => {
    const snap = buildSnapshot({ geo, now, fares: [rt("LIS", 300, 5), rt("MAD", 500, 1), rt("OPO", 650, 0)] });
    expect((snap.files.get("cheapest.json") as { fares: ApiFare[] }).fares.map((f) => f.price)).toEqual([500, 650]); // PT: Porto, seen today, beats Lisbon, 5 days old
    expect((snap.files.get("country/PT.json") as { fares: ApiFare[] }).fares.map((f) => f.destCity)).toEqual(["OPO", "LIS"]);
  });
  it("US states too", () => {
    const st = (dest: string, price: number, seen: number) => rt(dest, price, seen, undefined, { destAirport: dest });
    const doc = buildSnapshot({ geo, now, fares: [st("BOS", 99, 5), st("BOS", 140, 0)] }).files.get("states.json") as StatesResponse;
    expect(doc.states.MA.cheapestRoundTrip?.price).toBe(140);
  });
});

it("prune() keeps every row of a trip: the export chooses (C24)", () => {
  const d = sqliteD1(":memory:");
  return upsertFares(d, [rt("LIS", 300, 5), rt("LIS", 500, 1, undefined, { airline: "S4" })]).then(() => {
    prune(d.raw, now);
    expect((d.raw.prepare("SELECT count(*) n FROM fares").get() as { n: number }).n).toBe(2);
  });
});
