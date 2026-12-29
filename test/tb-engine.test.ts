// Trip builder engine (docs/trip-builder-spec.md §5, §8 engine acceptance points). Real-data cases run on a
// frozen copy of the Dec 13 cache (test/fixtures/tb-fares-2026-12-13.json) so they don't drift with the nightly.
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TRIP_ENGINE, TRIPS } from "../src/config";
import { upsertFares } from "../src/db";
import { createGeo } from "../src/geo";
import type { Fare } from "../src/types";
import { arrivalOf, driveText, priceTrip, routeNeeds } from "../src/tripbuilder/engine";
import { buildLegFiles, LEG_FILE_MAX_BYTES } from "../src/tripbuilder/legs-export";
import { fareToLeg, memoryLegSource, sqliteLegSource, staticLegSource } from "../src/tripbuilder/legs";
import type { CachedLeg, Itinerary, LegSource, Segment, TripResult, TripSpec } from "../src/tripbuilder/types";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { stubPlaces } from "./helpers/tb-places-stub";

const TODAY = "2026-12-13";
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const FIXTURE: Fare[] = JSON.parse(readFileSync(new URL("./fixtures/tb-fares-2026-12-13.json", import.meta.url), "utf8")).fares;
const places = stubPlaces();

const spec = (label: string, segments: Segment[], extra: Partial<TripSpec> = {}): TripSpec => ({
  version: 1, id: "0123456789abcdef", label, sentence: label, travelers: 1, segments, watch: false, createdOn: TODAY, ...extra,
});
const HAWAII_THEN_ASIA: Segment[] = [
  { kind: "anchor", place: { kind: "group", id: "hawaii" }, arrive: { date: "2027-06-14", flexDays: 2 }, stay: { min: 6, max: 8 } },
  { kind: "explore", place: { kind: "region", id: "japan-or-nearby" }, stay: { min: 6, max: 8 } },
];
const vegas = (eventDate: string): Segment[] => [
  { kind: "event", place: { kind: "group", id: "las" }, eventDate, arriveDaysBefore: 1, leaveDaysAfter: 1, flexDays: 3 },
];
const texas = (eventDate: string): Segment[] => [
  { kind: "event", place: { kind: "group", id: "central-texas" }, eventDate, arriveDaysBefore: 1, leaveDaysAfter: 1, flexDays: 2 },
];

/** A leg source that remembers every leg it handed out, to prove no other fare reaches a result. */
function recording(src: LegSource) {
  const handed = new Set<CachedLeg>();
  const rec = (ls: CachedLeg[]) => (ls.forEach((l) => handed.add(l)), ls);
  const s: LegSource = {
    oneWay: (...a) => rec(src.oneWay(...a)),
    roundTrip: (...a) => rec(src.roundTrip(...a)),
    covers: (c) => src.covers(c),
  };
  return { s, handed };
}

const HOME = new Set(["WAS", "BWI"]);
function itineraries(r: TripResult): Itinerary[] {
  return [...(r.best ? [r.best] : []), ...r.alternatives];
}
/** Engine invariants that hold for every result (§4, §5.2, Chase's no-estimates rule). */
function checkInvariants(r: TripResult, handed: Set<CachedLeg>, travelers = 1) {
  for (const it of itineraries(r)) {
    expect(HOME.has(it.legs[0].from)).toBe(true); // starts in DC
    expect(HOME.has(it.legs[it.legs.length - 1].to)).toBe(true); // ends in DC: never a lone one-way
    for (let i = 1; i < it.legs.length; i++) expect(it.legs[i].from).toBe(it.legs[i - 1].to); // continuous
    for (const l of it.legs) {
      expect(handed.has(l.fare)).toBe(true); // a real cached fare the source returned, nothing made up
      expect(l.priceUsd).toBe(l.fare.priceUsd);
      expect(Object.keys(l).sort()).toEqual(["checkLiveUrl", "depart", "fare", "from", "priceUsd", "ticket", "to"]);
    }
    for (const t of it.tickets) {
      const fares = new Set(t.legs.map((li) => it.legs[li].fare));
      expect(fares.size).toBe(1); // one ticket = one observed fare
      expect(t.priceUsd).toBe([...fares][0].priceUsd);
      expect(t.kind).toBe([...fares][0].return === null ? "one-way" : "round-trip");
    }
    expect(it.totalUsd).toBe(Math.round(it.tickets.reduce((a, t) => a + t.priceUsd, 0) * travelers));
    expect(it.ticketCount).toBe(it.tickets.length);
    // Separate tickets never connect on the same calendar day with unknown times.
    for (let i = 1; i < it.legs.length; i++) {
      const a = it.legs[i - 1], b = it.legs[i];
      if (a.ticket !== b.ticket && !(a.fare.departAt && b.fare.departAt)) expect(b.depart > a.depart).toBe(true);
    }
  }
  for (const row of r.grid?.cells ?? []) for (const c of row) if (c.totalUsd === null) expect(c.key).toBeUndefined();
  if (r.grid) {
    expect(r.grid.nights).toHaveLength(5);
    expect(r.grid.cells.map((row) => row.map((c) => `${c.out} ${c.nights}`))).toEqual(
      r.grid.outDates.map((od) => r.grid!.nights.map((nt) => `${od} ${nt}`)));
    // A filled cell is a real complete trip that the result also lists.
    for (const c of r.grid.cells.flat()) if (c.totalUsd !== null) {
      const it = itineraries(r).find((x) => x.key === c.key);
      if (it) expect(it.totalUsd).toBe(c.totalUsd);
    }
  }
}

const fixtureSource = () => recording(memoryLegSource(FIXTURE.map((f) => fareToLeg(f, NOW))));

// Hand-made fares for shapes today's cache can't show yet.
let n = 0;
const leg = (from: string, to: string, depart: string, ret: string | null, priceUsd: number, extra: Partial<CachedLeg> = {}): CachedLeg => ({
  from, to, depart, return: ret, priceUsd, airline: "XX", stops: 0, foundAt: `${TODAY}T0${n++ % 10}:00:00.000Z`, seenDaysAgo: 0, durationMin: 300, ...extra,
});

describe("case 1: Hawaii then Asia", () => {
  it("on today's cache, shows no trip and waits for HNL -> Tokyo (no fare is invented)", () => {
    const { s, handed } = fixtureSource();
    const r = priceTrip(spec("Hawaii then Asia", HAWAII_THEN_ASIA), s, places, TODAY);
    checkInvariants(r, handed);
    // The spec expected a "two DC round trips" itinerary from today's DB. It can't be built: the only DC-Hawaii
    // round trip in June is Jun 14-17 (3 nights, the anchor asks 6-8) and no DC-Asia round trip leaves in late June.
    expect(r.best).toBeNull();
    expect(r.alternatives).toEqual([]);
    expect(r.waitingFor).toContainEqual({ from: "HNL", to: "TYO" });
    expect(r.waitingFor.every((w) => w.from === "HNL")).toBe(true); // the preferred island, not all four
    expect(r.needs).toContainEqual(expect.objectContaining({ from: "HNL", to: null, oneWay: true, reason: "explore", months: ["2027-06"] }));
    expect(r.notes[0]).toBe("No complete trip from real fares yet.");
    expect(r.notes.join(" ")).not.toMatch(/\$/); // notes carry no prices
    expect(r.region?.map((x) => x.country)).toEqual(["JP", "KR", "TW", "VN", "PH"]);
    expect(r.region?.every((x) => x.bestTotalUsd === null)).toBe(true);
    expect(routeNeeds(spec("Hawaii then Asia", HAWAII_THEN_ASIA), places, s, TODAY)).toEqual(r.needs);
  });

  it("builds two DC round trips when they exist, and keeps Japan unless another country is > $100 cheaper", () => {
    const legs = [
      leg("WAS", "HNL", "2027-06-14", "2027-06-21", 600),
      leg("WAS", "TYO", "2027-06-23", "2027-06-30", 900),
      leg("WAS", "SEL", "2027-06-23", "2027-06-30", 850),
    ];
    const { s, handed } = recording(memoryLegSource(legs, ["WAS", "BWI"]));
    const r = priceTrip(spec("Hawaii then Asia", HAWAII_THEN_ASIA), s, places, TODAY);
    checkInvariants(r, handed);
    expect(r.best?.totalUsd).toBe(1500);
    expect(r.best?.ticketCount).toBe(2);
    expect(r.best?.tickets.map((t) => t.kind)).toEqual(["round-trip", "round-trip"]);
    expect(r.best?.legs.map((l) => `${l.from}-${l.to}`)).toEqual(["WAS-HNL", "HNL-WAS", "WAS-TYO", "TYO-WAS"]);
    expect(r.best?.why).toMatch(/^Two DC round trips/);
    expect(r.best?.why).toContain("Japan kept over South Korea, which was $50 cheaper");
    expect(r.alternatives.map((a) => a.totalUsd)).toEqual([1450]);
    expect(r.region?.slice(0, 2)).toEqual([
      { country: "JP", bestTotalUsd: 1500, rankUsd: 1500, key: r.best!.key },
      { country: "KR", bestTotalUsd: 1450, rankUsd: 1550, key: r.alternatives[0].key },
    ]);
    expect(r.waitingFor).toEqual([]); // a trip exists

    const cheaperKorea = recording(memoryLegSource([...legs.slice(0, 2), leg("WAS", "SEL", "2027-06-23", "2027-06-30", 750)], ["WAS", "BWI"]));
    const r2 = priceTrip(spec("Hawaii then Asia", HAWAII_THEN_ASIA), cheaperKorea.s, places, TODAY);
    expect(r2.best?.totalUsd).toBe(1350);
    expect(r2.best?.why).toContain("South Korea beat Japan by $150");
    expect(r2.best?.savingsNote).toBe("South Korea instead of Japan · save $150");
  });

  it("round trip + inner one-ways, and one-ways via a hub with an overnight self-transfer", () => {
    const rtLegs = [
      leg("WAS", "HNL", "2027-06-14", "2027-06-30", 700),
      leg("HNL", "TYO", "2027-06-21", null, 400, { durationMin: 540 }),
      leg("TYO", "HNL", "2027-06-28", null, 380, { durationMin: 480 }),
    ];
    const a = recording(memoryLegSource(rtLegs));
    const r = priceTrip(spec("Hawaii then Asia", HAWAII_THEN_ASIA), a.s, places, TODAY);
    checkInvariants(r, a.handed);
    expect(r.best?.totalUsd).toBe(1480);
    expect(r.best?.tickets.map((t) => t.kind)).toEqual(["round-trip", "one-way", "one-way"]);
    expect(r.best?.legs.map((l) => l.ticket)).toEqual([0, 1, 2, 0]);
    // TYO -> HNL Jun 28 lands Jun 29 and the round trip home leaves Jun 30: one night in HNL between tickets.
    expect(r.best?.selfTransfers).toEqual([{ at: "HNL", afterLeg: 2, overnight: true, note: "Self-transfer, overnight at HNL, hotel not included" }]);
    // pairing off still allows this shape (no DC one-way)
    expect(priceTrip(spec("x", HAWAII_THEN_ASIA), a.s, places, TODAY, { pairOneWays: false }).best?.totalUsd).toBe(1480);

    const hubLegs = [
      leg("WAS", "HNL", "2027-06-13", null, 400),
      leg("HNL", "LAX", "2027-06-21", null, 150),
      leg("LAX", "TYO", "2027-06-22", null, 500, { durationMin: 700 }),
      leg("TYO", "WAS", "2027-06-29", null, 600, { durationMin: 800 }),
    ];
    const b = recording(memoryLegSource(hubLegs));
    const r2 = priceTrip(spec("Hawaii then Asia", HAWAII_THEN_ASIA), b.s, places, TODAY);
    checkInvariants(r2, b.handed);
    expect(r2.best?.totalUsd).toBe(1650);
    expect(r2.best?.ticketCount).toBe(4);
    expect(r2.best?.selfTransfers).toEqual([{ at: "LAX", afterLeg: 1, overnight: true, note: "Self-transfer, overnight at LAX, hotel not included" }]);
    expect(r2.best?.rankUsd).toBe(1650 + TRIP_ENGINE.selfTransferUsd);
    expect(r2.best?.why).toContain("1 self-transfer, overnight at LAX");
    // Two separate one-ways out of and into DC are the only way here: pairing off = no trip.
    expect(priceTrip(spec("x", HAWAII_THEN_ASIA), b.s, places, TODAY, { pairOneWays: false }).best).toBeNull();

    // Same-day connection on separate tickets with unknown times is never built.
    const sameDay = recording(memoryLegSource([...hubLegs.slice(0, 2), leg("LAX", "TYO", "2027-06-21", null, 500, { durationMin: 700 }), hubLegs[3]]));
    expect(priceTrip(spec("x", HAWAII_THEN_ASIA), sameDay.s, places, TODAY).best).toBeNull();
  });
});

describe("case 2: Vegas wedding in May", () => {
  it("4 departure rows x 5 night columns with exactly the cached cell filled, best round trip from today's cache", () => {
    const { s, handed } = fixtureSource();
    const r = priceTrip(spec("Vegas wedding", vegas("2027-05-02")), s, places, TODAY);
    checkInvariants(r, handed);
    expect(r.grid?.outDates).toEqual(["2027-04-28", "2027-04-29", "2027-04-30", "2027-05-01"]);
    expect(r.grid?.nights).toEqual([1, 2, 3, 4, 5]); // the pick's 3 nights, ±2
    expect(r.grid?.stayOf).toBe("in Las Vegas");
    expect(r.grid?.cells).toHaveLength(4);
    for (const row of r.grid!.cells) expect(row).toHaveLength(5);
    const filled = r.grid!.cells.flat().filter((c) => c.totalUsd !== null);
    // The cache has one May date for WAS-LAS: a May 1-4 round trip ($442 WAS, $559 BWI) and one-ways out only.
    expect(filled).toEqual([{ out: "2027-05-01", nights: 3, totalUsd: 442, key: r.best!.key }]);
    expect(r.best?.ticketCount).toBe(1);
    expect(r.best?.legs.map((l) => `${l.from}-${l.to} ${l.depart}`)).toEqual(["WAS-LAS 2027-05-01", "LAS-WAS 2027-05-04"]);
    expect(r.best?.why).toBe("Cheapest complete trip");
    expect(r.alternatives.map((a) => a.totalUsd)).toEqual([559]);
    // Blank cells ask the nightly for the route calendars both ways.
    expect(r.needs).toContainEqual(expect.objectContaining({ from: "LAS", to: "WAS", oneWay: true, reason: "home" }));
  });

  it("two real one-ways make a '2 tickets' trip when pairing is on, and none when it's off", () => {
    const legs = [leg("WAS", "LAS", "2027-05-01", null, 200), leg("LAS", "BWI", "2027-05-03", null, 150)];
    const a = recording(memoryLegSource(legs));
    const r = priceTrip(spec("Vegas", vegas("2027-05-02")), a.s, places, TODAY);
    checkInvariants(r, a.handed);
    expect(TRIP_ENGINE.pairOneWays).toBe(true); // default, per Chase (Dec 13)
    expect(r.best?.totalUsd).toBe(350);
    expect(r.best?.ticketCount).toBe(2);
    expect(r.best?.why).toBe("2 tickets: no round trip fits these dates");
    expect(r.grid?.cells.flat().filter((c) => c.totalUsd !== null)).toEqual([{ out: "2027-05-01", nights: 2, totalUsd: 350, key: r.best!.key }]);
    const off = priceTrip(spec("Vegas", vegas("2027-05-02")), a.s, places, TODAY, { pairOneWays: false });
    expect(off.best).toBeNull();
    expect(off.grid?.cells.flat().every((c) => c.totalUsd === null)).toBe(true);
  });

  it("uses arrival dates for the event rule: a flight landing the next day is too late", () => {
    expect(arrivalOf("2027-05-01", "2027-05-01T10:59:00-04:00", 437)).toBe("2027-05-01");
    expect(arrivalOf("2027-05-01", "2027-05-01T20:00:00-04:00", 300)).toBe("2027-05-02"); // lands after midnight
    expect(arrivalOf("2027-05-01", undefined, 300)).toBe("2027-05-01");
    expect(arrivalOf("2027-05-01", undefined, 600)).toBe("2027-05-02"); // 8 h or more
    expect(arrivalOf("2027-05-01")).toBe("2027-05-02"); // unknown: conservative
    const legs = [leg("WAS", "LAS", "2027-05-01", "2027-05-04", 300, { departAt: "2027-05-01T21:00:00-04:00", durationMin: 300 })];
    expect(priceTrip(spec("Vegas", vegas("2027-05-02")), memoryLegSource(legs), places, TODAY).best).toBeNull();
  });
});

describe("flex grid and switched-off codes", () => {
  it("with no trip yet, the grid is all blank and its nights start at the shortest stay that covers the wedding", () => {
    const r = priceTrip(spec("Vegas", vegas("2027-05-02")), memoryLegSource([]), places, TODAY);
    expect(r.best).toBeNull();
    expect(r.grid?.outDates).toHaveLength(4);
    expect(r.grid?.nights).toEqual([2, 3, 4, 5, 6]);
    expect(r.grid?.cells.flat().every((c) => c.totalUsd === null && c.key === undefined)).toBe(true);
  });

  it("drops fares at switched-off codes; a WAS fare with no airport needs both DCA and IAD on", () => {
    const legs = [
      leg("WAS", "LAS", "2027-05-01", "2027-05-04", 300, { fromAirport: "IAD" }),
      leg("WAS", "LAS", "2027-05-01", "2027-05-04", 320),
      leg("BWI", "LAS", "2027-05-01", "2027-05-04", 400),
    ];
    const src = memoryLegSource(legs);
    const run = (excludeCodes?: string[]) => priceTrip(spec("Vegas", vegas("2027-05-02"), { excludeCodes }), src, places, TODAY);
    expect(run().best?.totalUsd).toBe(300);
    expect(run(["IAD"]).best?.totalUsd).toBe(400); // IAD fare and the unknown-airport WAS fare both go
    expect(run(["DCA"]).best?.totalUsd).toBe(300); // IAD fare stays, unknown-airport one goes
    expect(run(["IAD", "BWI"]).best).toBeNull();
    expect(run(["LAS"]).best).toBeNull(); // the place's only city switched off
  });
});

describe("case 3: Central Texas wedding", () => {
  const rt = (city: string, price: number) => leg("WAS", city, "2027-03-19", "2027-03-22", price);

  it("rejects DFW at $0 net savings (2 travellers, AUS $330, DFW $255, 3 h drive)", () => {
    const a = recording(memoryLegSource([rt("AUS", 330), rt("DFW", 255)]));
    const r = priceTrip(spec("Texas wedding", texas("2027-03-20"), { travelers: 2 }), a.s, places, TODAY);
    checkInvariants(r, a.handed, 2);
    expect(r.best?.totalUsd).toBe(660);
    expect(r.best?.legs[0].to).toBe("AUS");
    expect(r.best?.why).toBe("Cheapest complete trip; AUS: DFW was $150 cheaper on fares, $0 after 6h of driving");
    expect(r.best?.savingsNote).toBeUndefined();
    expect(itineraries(r).some((it) => it.legs.some((l) => l.to === "DFW" || l.from === "DFW"))).toBe(false);
    expect(r.grid?.cells.flat().filter((c) => c.totalUsd !== null).map((c) => c.totalUsd)).toEqual([660]);
  });

  it("suggests SAT when it nets >= $100 after the drive, with the canonical copy", () => {
    expect(TRIPS.altMinNetSavingsUsd).toBe(100);
    const near = priceTrip(spec("Texas", texas("2027-03-20")), memoryLegSource([rt("AUS", 500), rt("SAT", 350)]), places, TODAY);
    expect(near.best?.legs[0].to).toBe("AUS"); // saves $150, $85 after 2 x 1.3 h x $25
    const a = recording(memoryLegSource([rt("AUS", 500), rt("SAT", 300)]));
    const r = priceTrip(spec("Texas", texas("2027-03-20")), a.s, places, TODAY);
    checkInvariants(r, a.handed);
    expect(r.best?.legs[0].to).toBe("SAT");
    expect(r.best?.totalUsd).toBe(300);
    expect(r.best?.rankUsd).toBe(300 + 65);
    expect(r.best?.savingsNote).toBe("Fly from SAT instead of AUS · save $135 after 1h 20m drive");
    expect(r.alternatives[0].legs[0].to).toBe("AUS");
  });

  it("on today's cache (Dec 17 wedding), only DFW has a real fare and says so", () => {
    const { s, handed } = fixtureSource();
    const r = priceTrip(spec("Texas", texas("2026-12-17")), s, places, TODAY);
    checkInvariants(r, handed);
    expect(r.best?.totalUsd).toBe(221);
    expect(r.best?.legs.map((l) => `${l.from}-${l.to} ${l.depart}`)).toEqual(["WAS-DFW 2026-12-15", "DFW-WAS 2026-12-18"]);
    expect(r.best?.savingsNote).toBe("Fly from DFW instead of AUS · no real fare from AUS for these dates · 3h drive");
    expect(r.grid?.cells.flat().filter((c) => c.totalUsd !== null)).toEqual([{ out: "2026-12-15", nights: 3, totalUsd: 221, key: r.best!.key }]);
  });
});

describe("ranking", () => {
  it("adds $5 a day for fares older than 3 days (capped at 30 days; staleAfterDays is 3, Audit 4 C21)", () => {
    const old = (days: number) => leg("WAS", "LAS", "2027-05-01", "2027-05-04", 300, { foundAt: new Date(NOW - days * 86_400_000).toISOString() });
    expect(priceTrip(spec("v", vegas("2027-05-02")), memoryLegSource([old(10)]), places, TODAY).best?.rankUsd).toBe(300 + 5 * 7);
    expect(priceTrip(spec("v", vegas("2027-05-02")), memoryLegSource([old(90)]), places, TODAY).best?.rankUsd).toBe(300 + 5 * 30);
  });

  it("returns up to 3 alternatives, all complete, cheapest first", () => {
    const legs = [300, 320, 340, 360, 380].map((p, i) => leg(i % 2 ? "BWI" : "WAS", "LAS", "2027-05-01", `2027-05-0${3 + (i % 3)}`, p));
    const a = recording(memoryLegSource(legs));
    const r = priceTrip(spec("v", vegas("2027-05-02")), a.s, places, TODAY);
    checkInvariants(r, a.handed);
    expect([r.best!.totalUsd, ...r.alternatives.map((x) => x.totalUsd)]).toEqual([300, 320, 340, 360]);
    expect(driveText(1.3)).toBe("1h 20m");
  });
});

describe("leg sources and the legs export", () => {
  const geo = createGeo();

  it("exports every origin's legs, domestic included, departures today or later", () => {
    const files = buildLegFiles(FIXTURE, geo, NOW);
    const was = files.get("legs/WAS.json") as CachedLeg[];
    expect(was.some((l) => l.to === "LAS")).toBe(true); // domestic reaches the browser now
    expect(was.every((l) => l.from === "WAS" && l.depart >= TODAY)).toBe(true);
    for (const doc of files.values()) expect(JSON.stringify(doc).length).toBeLessThanOrEqual(LEG_FILE_MAX_BYTES);
    expect(files.has("legs/HNL.json")).toBe(false); // never pulled
  });

  it("staticLegSource prices the same trip as memory, and reports never-pulled origins", async () => {
    const files = buildLegFiles(FIXTURE, geo, NOW);
    const fetchJson = async (p: string) => {
      if (!files.has(p)) throw new Error(`404 ${p}`);
      return JSON.parse(JSON.stringify(files.get(p)));
    };
    const s = await staticLegSource(fetchJson, ["WAS", "BWI", "LAS", "HNL"]);
    expect(s.covers("HNL")).toBe(false);
    expect(s.covers("LAS")).toBe(true);
    expect(priceTrip(spec("v", vegas("2027-05-02")), s, places, TODAY).best?.totalUsd).toBe(442);
  });

  it("sqliteLegSource reads fares from SQLite with rejects applied", async () => {
    const d = sqliteD1(":memory:");
    await upsertFares(d, [...FIXTURE, { ...FIXTURE.find((f) => f.destCity === "LAS")!, departDate: "2026-12-01", returnDate: null }]);
    const s = await sqliteLegSource(d, TODAY);
    expect(s.oneWay("WAS", "LAS", "2026-01-01", "2026-12-12")).toEqual([]); // past departures dropped
    const r = priceTrip(spec("v", vegas("2027-05-02")), s, places, TODAY);
    expect(r.best?.totalUsd).toBe(442);
  });
});

describe("[snapshot] live committed DB (smoke: invariants only, data changes nightly)", () => {
  const dir = mkdtempSync(join(tmpdir(), "tb-engine-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("prices all three cases without inventing a fare", async () => {
    const path = join(dir, "antipode.sqlite");
    copyFileSync(new URL("../data/antipode.sqlite", import.meta.url), path); // migrations write; never touch the real file
    const d = sqliteD1(path);
    const today = new Date().toISOString().slice(0, 10);
    const { s, handed } = recording(await sqliteLegSource(d, today));
    for (const segs of [HAWAII_THEN_ASIA, vegas("2027-05-02"), texas("2027-05-22")]) {
      const r = priceTrip(spec("smoke", segs), s, places, today);
      checkInvariants(r, handed);
      if (!r.best) expect(r.notes[0]).toBe("No complete trip from real fares yet.");
    }
    d.raw.close();
  });
});
