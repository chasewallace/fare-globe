import { describe, expect, it } from "vitest";
import { buildProgress, completeTrips, historyCandidates, loadRecord, saveRecord, tripKm } from "../src/antipode-progress";
import { apiFare } from "../src/export";
import { createGeo } from "../src/geo";
import type { Fare } from "../src/types";
import { sqliteD1 } from "../scripts/lib/sqlite-d1";

const NOW = Date.parse("2026-12-13T09:00:00Z");
const geo = createGeo();

const fare = (o: Partial<Fare> & Pick<Fare, "destCity" | "priceUsd">): Fare => ({
  originCity: "WAS",
  originAirport: "IAD",
  destAirport: o.destCity,
  departDate: "2027-03-04",
  returnDate: "2027-03-18",
  airline: "QF",
  stops: 1,
  market: "us",
  foundAt: "2026-12-10T00:00:00.000Z",
  pulledAt: "2026-12-13T02:00:00.000Z",
  source: "out_seed",
  ...o,
});

const build = (fares: Fare[], prev = null as Parameters<typeof buildProgress>[0]["prev"], history?: Map<string, { day: string; price: number }[]>) =>
  buildProgress({ fares, geo, now: NOW, history, prev, toApi: (f) => apiFare(f, geo, NOW) });

describe("antipode progress (export)", () => {
  it("counts only complete trips from DC: round trips and 2 tickets, never a bare one-way", () => {
    const xs = completeTrips([
      fare({ destCity: "MEL", priceUsd: 1144 }),
      fare({ destCity: "MEL", priceUsd: 600, returnDate: null }), // one-way with no way home
      fare({ destCity: "MEL", priceUsd: 700, originCity: "NYC", originAirport: "JFK" }), // not DC
      fare({ destCity: "SYD", priceUsd: 1424, originCity: "BWI", originAirport: "BWI" }),
    ], geo, NOW);
    expect(xs.map((c) => `${c.kind}:${c.fares[0].destCity}`).sort()).toEqual(["round-trip:MEL", "round-trip:SYD"]);
  });

  it("a 2-ticket trip (real one-way out + real one-way home) counts, priced as the sum", () => {
    const out = fare({ destCity: "PER", priceUsd: 700, returnDate: null, departDate: "2027-03-04" });
    const home = fare({ originCity: "PER", originAirport: "PER", destCity: "WAS", destAirport: "IAD", priceUsd: 650, returnDate: null, departDate: "2027-03-14", foundAt: "2026-12-11T00:00:00.000Z" });
    const { doc, record } = build([out, home, fare({ destCity: "MEL", priceUsd: 1144 })]);
    expect(doc.closest).toMatchObject({ destAirport: "PER", price: 1350, depart: "2027-03-04", return: "2027-03-14", oneWay: false });
    expect(doc.closest?.trip?.kind).toBe("two-one-ways");
    expect(doc.closest?.trip?.pieces).toHaveLength(2);
    expect(record).toMatchObject({ destCity: "PER", price: 1350, reachedOn: "2026-12-11" });
    // the one-way out alone is not a trip
    expect(build([out]).doc.closest).toBeNull();
  });

  it("measures a trip by its closest destination airport", () => {
    const t = tripKm([{ airport: "SYD", city: "SYD" }, { airport: "PER", city: "PER" }], geo)!;
    expect(t.stop.city).toBe("PER");
    expect(Math.abs(t.km - 1408)).toBeLessThanOrEqual(10);
  });

  it("picks the closest trip; a pricier trip that is closer still wins, and is priced", () => {
    const { doc } = build([fare({ destCity: "SYD", priceUsd: 900 }), fare({ destCity: "MEL", priceUsd: 1144 }), fare({ destCity: "PER", priceUsd: 2400 })]);
    expect(doc.closest).toMatchObject({ destAirport: "PER", price: 2400, oneWay: false });
    expect(Math.abs(doc.closest!.km - 1408)).toBeLessThanOrEqual(10);
    expect(doc.trips).toBe(3);
    expect(doc.halfEarthKm).toBe(20015);
  });

  it("within the tie distance the cheapest wins, then the earliest departure", () => {
    const a = fare({ destCity: "PER", priceUsd: 1900, departDate: "2027-04-01", returnDate: "2027-04-12" });
    const b = fare({ destCity: "PER", priceUsd: 1700, departDate: "2027-05-01", returnDate: "2027-05-12" });
    const c = fare({ destCity: "PER", priceUsd: 1700, departDate: "2027-02-01", returnDate: "2027-02-12" });
    expect(build([a, b, c]).doc.closest).toMatchObject({ price: 1700, depart: "2027-02-01" });
  });

  it("drops rejected fares (past departure)", () => {
    const { doc } = build([fare({ destCity: "PER", priceUsd: 1500, departDate: "2026-12-01", returnDate: "2026-12-20" }), fare({ destCity: "MEL", priceUsd: 1144 })]);
    expect(doc.closest?.destAirport).toBe("MEL");
  });

  it("starts the record on the day the trip was first seen and keeps it until something gets > tieKm closer", () => {
    const first = build([fare({ destCity: "MEL", priceUsd: 1144, foundAt: "2026-12-10T00:00:00.000Z" })]);
    expect(first.record).toMatchObject({ destCity: "MEL", price: 1144, reachedOn: "2026-12-10" });
    expect(first.doc.record?.destCityName).toBe("Melbourne");
    // same city, cheaper, later: no new record
    const same = build([fare({ destCity: "MEL", priceUsd: 900, foundAt: "2026-12-12T00:00:00.000Z" })], first.record);
    expect(same.record).toBe(first.record);
    // the MEL fare is gone, a farther trip remains: the record stays
    const farther = build([fare({ destCity: "SYD", priceUsd: 900 })], first.record);
    expect(farther.record).toBe(first.record);
    expect(farther.doc.closest?.destAirport).toBe("SYD");
    // Perth beats it
    const closer = build([fare({ destCity: "PER", priceUsd: 2100, foundAt: "2026-12-13T01:00:00.000Z" })], first.record);
    expect(closer.record).toMatchObject({ destCity: "PER", price: 2100, reachedOn: "2026-12-13" });
  });

  it("seeds the record from price history (DC round trips only), earliest day first", () => {
    const history = new Map([
      ["WAS-PER-rt", [{ day: "2026-11-20", price: 2300 }, { day: "2026-11-25", price: 2000 }]],
      ["NYC-PER-rt", [{ day: "2026-10-01", price: 1500 }]], // not DC
      ["WAS-PER-ow", [{ day: "2026-10-01", price: 800 }]], // one-way
    ]);
    expect(historyCandidates(history, geo)).toHaveLength(1);
    const { record } = build([fare({ destCity: "MEL", priceUsd: 1144 })], null, history);
    expect(record).toMatchObject({ destCity: "PER", price: 2300, reachedOn: "2026-11-20", origin: "WAS" });
    expect(record?.destAirport).toBeUndefined();
  });

  it("persists the record in antipode_record", () => {
    const d = sqliteD1(":memory:");
    expect(loadRecord(d.raw)).toBeNull();
    const { record } = build([fare({ destCity: "PER", priceUsd: 2100 })]);
    saveRecord(d.raw, record, new Date(NOW).toISOString());
    expect(loadRecord(d.raw)).toEqual(record);
    const next = build([fare({ destCity: "MEL", priceUsd: 900 })], loadRecord(d.raw));
    expect(next.record?.destCity).toBe("PER");
    d.raw.close();
  });
});
