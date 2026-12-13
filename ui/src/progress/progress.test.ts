import { describe, expect, it } from "vitest";
import { AIRPORT_COORDS } from "../antipode";
import type { Fare } from "../types";
import { PROGRESS, nextRecord, pickClosest, type AntipodeRecord, type ProgressDoc } from "./rule";
import { closestLoaded, isRecordTrip, meterPct, progressHtml, progressView } from "./view";

const place = (code: string) => AIRPORT_COORDS[code] ?? null;

const rt = (origin: string, dest: string, price: number, depart = "2027-03-04", ret: string | null = "2027-03-18"): Fare => ({
  price, depart, return: ret, oneWay: ret === null, originAirport: origin, destAirport: dest, destCity: dest, destCityName: dest,
  countryCode: "AU", airline: "QF", stops: 1, market: "us", seenDaysAgo: 1, stale: false,
});

const rec = (km: number, reachedOn: string, price = 1000, destCity = "MEL"): AntipodeRecord => ({ km, price, origin: "IAD", destCity, reachedOn });

describe("pickClosest (tie rule)", () => {
  const c = (km: number, price: number, depart = "2027-03-01") => ({ item: `${km}/${price}/${depart}`, km, price, depart });
  it("closest wins even when it costs more", () => {
    expect(pickClosest([c(3600, 1100), c(1400, 2400)])?.item).toBe("1400/2400/2027-03-01");
  });
  it("within tieKm the cheapest wins, then the earliest departure", () => {
    expect(pickClosest([c(1400, 2400), c(1400 + PROGRESS.tieKm, 1900), c(1400 + PROGRESS.tieKm + 1, 900)])?.item).toBe(`${1400 + PROGRESS.tieKm}/1900/2027-03-01`);
    expect(pickClosest([c(1400, 1900, "2027-05-01"), c(1410, 1900, "2027-02-01")])?.item).toBe("1410/1900/2027-02-01");
  });
  it("none for no candidates", () => expect(pickClosest([])).toBeNull());
});

describe("nextRecord", () => {
  it("keeps the old record unless something is more than tieKm closer", () => {
    const prev = rec(3625, "2026-12-10");
    expect(nextRecord(prev, [rec(3610, "2026-12-13")])).toBe(prev);
    expect(nextRecord(prev, [rec(4000, "2026-12-13")])).toBe(prev);
    expect(nextRecord(prev, [rec(1408, "2026-12-13", 2100, "PER")])).toMatchObject({ destCity: "PER" });
  });
  it("a new record keeps the first day the distance was reached", () => {
    expect(nextRecord(null, [rec(1408, "2026-12-13", 1800, "PER"), rec(1410, "2026-12-11", 2100, "PER")])).toMatchObject({ reachedOn: "2026-12-11", price: 2100 });
  });
});

describe("meter", () => {
  it("is the share of the way from DC to the antipode", () => {
    expect(meterPct(PROGRESS.halfEarthKm)).toBe(0);
    expect(meterPct(0)).toBe(100);
    expect(meterPct(1408)).toBeCloseTo(92.97, 1);
    expect(meterPct(-5)).toBe(100);
    expect(meterPct(NaN)).toBe(0);
  });
  it("half the Earth is about 20,015 km", () => expect(Math.round(PROGRESS.halfEarthKm)).toBe(20015));
});

describe("closestLoaded (fallback when antipode.json is missing)", () => {
  it("counts a 2-ticket trip only when every piece has a real price", () => {
    const out = rt("IAD", "PER", 700, "2027-03-04", null);
    const home = { ...rt("PER", "IAD", 650, "2027-03-14", null), destCity: "WAS" };
    const two = { ...rt("IAD", "PER", 1350, "2027-03-04", "2027-03-14"), trip: { kind: "two-one-ways" as const, pieces: [out, home], googleFlightsUrl: "" } };
    expect(closestLoaded([two, rt("IAD", "MEL", 1144)], place)).toMatchObject({ destAirport: "PER", price: 1350 });
    const unpriced = { ...two, trip: { ...two.trip, pieces: [out, { ...home, price: NaN }] } };
    expect(closestLoaded([unpriced, rt("IAD", "MEL", 1144)], place)).toMatchObject({ destAirport: "MEL" });
    const doc = { closest: { ...unpriced, km: 1408 }, record: null, halfEarthKm: 20015, asOf: "" } as unknown as ProgressDoc;
    expect(progressView(doc, [], place).closest).toBeNull();
  });
  it("uses only complete round trips from DC", () => {
    const got = closestLoaded([rt("IAD", "PER", 600, "2027-03-04", null), rt("JFK", "PER", 700), rt("IAD", "MEL", 1144), rt("BWI", "SYD", 900)], place);
    expect(got).toMatchObject({ destAirport: "MEL", price: 1144 });
    expect(Math.abs(got!.km - 3625)).toBeLessThanOrEqual(10);
  });
});

describe("progressHtml", () => {
  const closest = { ...rt("IAD", "MEL", 1144, "2026-12-24", "2027-01-14"), destCityName: "Melbourne", km: 3625 };
  const doc: ProgressDoc = {
    generatedAt: "2026-12-13T09:00:00.000Z", asOf: "2026-12-13T02:00:00.000Z", antipode: { lat: -38.907, lng: 102.963 },
    halfEarthKm: 20015, tieKm: 25, rule: "", closest, trips: 40,
    record: { km: 3625, price: 1144, origin: "IAD", destCity: "MEL", destAirport: "MEL", reachedOn: "2026-12-10", destCityName: "Melbourne" },
  };
  it("shows the meter, the trip and the record", () => {
    const v = progressView(doc, [], place);
    expect(isRecordTrip(v)).toBe(true);
    const html = progressHtml(v);
    expect(html).toContain('role="meter"');
    expect(html).toContain("<b>3,625 km</b> to go");
    expect(html).toContain("$1,144");
    expect(html).toContain("IAD ⇄ MEL");
    expect(html).toContain("Best so far");
    expect(html).toContain("first seen Dec 10");
    expect(html).toContain("Today's trip");
    expect(html).toMatch(/width:81\.\d\d%/);
    expect(html).not.toMatch(/estimate/i);
  });
  it("without the file, picks from loaded fares and says the record starts later", () => {
    const html = progressHtml(progressView(null, [rt("IAD", "MEL", 1144)], place));
    expect(html).toContain("$1,144");
    expect(html).toContain("starts with the next nightly update");
  });
  it("with nothing priced, says so", () => {
    expect(progressHtml(progressView(null, [], place))).toContain("No round trip from DC priced yet");
  });
});
