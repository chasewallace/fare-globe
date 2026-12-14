// Trip builder watches (docs/trip-builder-spec.md §6, §8 "watches"): alert thresholds, ratchet, one alert a
// day, expiry, budget caps, no NTFY_TOPIC -> skip, and the no-estimates guard. The engine is stubbed (tb-engine
// lands separately); every itinerary here is built from explicit cached fares.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runExport } from "../scripts/export-snapshot";
import { loadTripSpecs } from "../scripts/lib/trip-files";
import { runTripWatch } from "../scripts/trip-watch";
import { BUDGET, NONDC, TRIPS } from "../src/config";
import { sendNtfy } from "../src/notify";
import { tripNeedsToNonDc, type TripModules } from "../src/tripbuilder/plan";
import { desiredNonDcCells } from "../src/nondc";
import type { CachedLeg, Itinerary, RouteNeed, TripResult, TripSpec, TripWatchState } from "../src/tripbuilder/types";
import {
  alertDrop, dateRange, defaultAlertBelow, etDay, evaluateNight, expiresOn, incompleteReason, pullsTonight, validateSpec, withPoint,
} from "../src/tripbuilder/watch";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { syntheticApi, pfd } from "./helpers/synthetic-api";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-13T14:00:00Z"); // 9 AM ET
const TOKEN = "FAKE_test_token_not_real_zzz";
const TOPIC = "fake_topic_for_tests_123";

// ---- fixtures -------------------------------------------------------------------------------------

const hawaiiAsia: TripSpec = {
  version: 1, id: "0123456789abcdef", label: "Hawaii + Osaka", sentence: "Hawaii ~Jun 14 ±2 for a week, then a week exploring Japan or nearby, home",
  travelers: 1,
  segments: [
    { kind: "anchor", place: { kind: "group", id: "hawaii" }, arrive: { date: "2027-06-14", flexDays: 2 }, stay: { min: 6, max: 8 } },
    { kind: "explore", place: { kind: "region", id: "japan-or-nearby" }, stay: { min: 6, max: 8 } },
  ],
  watch: true, createdOn: "2026-12-13",
};
const vegas: TripSpec = {
  version: 1, id: "fedcba9876543210", label: "Vegas wedding", sentence: "Vegas wedding May 15", travelers: 1,
  segments: [{ kind: "event", place: { kind: "group", id: "las" }, eventDate: "2027-05-15", arriveDaysBefore: 1, leaveDaysAfter: 1, flexDays: 3 }],
  watch: true, createdOn: "2026-12-13",
};

const leg = (from: string, to: string, depart: string, ret: string | null, price: number): CachedLeg => ({
  from, to, depart, return: ret, priceUsd: price, airline: "AA", stops: 0, foundAt: "2026-12-13T09:00:00Z", seenDaysAgo: 0,
});

/** Two DC round trips (DC⇄HNL, DC⇄OSA) or a custom split: legs are real cached fares, totals add up. */
function twoRoundTrips(hnl: number, osa: number, travelers = 1): Itinerary {
  const a = leg("WAS", "HNL", "2027-06-12", "2027-06-19", hnl);
  const b = leg("WAS", "OSA", "2027-06-20", "2027-06-27", osa);
  const pl = (from: string, to: string, depart: string, f: CachedLeg, ticket: number) => ({ from, to, depart, priceUsd: f.priceUsd, ticket, fare: f, checkLiveUrl: "https://www.google.com/travel/flights" });
  return {
    key: `rt-${hnl}-${osa}`, legs: [pl("WAS", "HNL", "2027-06-12", a, 0), pl("HNL", "WAS", "2027-06-19", a, 0), pl("WAS", "OSA", "2027-06-20", b, 1), pl("OSA", "WAS", "2027-06-21", b, 1)],
    tickets: [{ kind: "round-trip", legs: [0, 1], priceUsd: hnl }, { kind: "round-trip", legs: [2, 3], priceUsd: osa }],
    totalUsd: (hnl + osa) * travelers, ticketCount: 2, selfTransfers: [], rankUsd: hnl + osa, why: "Two DC round trips", googleFlightsUrl: "https://www.google.com/travel/flights",
  };
}
/** Three one-way tickets WAS->HNL, HNL->OSA, OSA->WAS. */
function threeTickets(a: number, b: number, c: number): Itinerary {
  const f = [leg("WAS", "HNL", "2027-06-12", null, a), leg("HNL", "OSA", "2027-06-19", null, b), leg("OSA", "WAS", "2027-06-26", null, c)];
  return {
    key: `ow-${a}-${b}-${c}`, legs: f.map((x, i) => ({ from: x.from, to: x.to, depart: x.depart, priceUsd: x.priceUsd, ticket: i, fare: x, checkLiveUrl: "https://www.google.com/travel/flights" })),
    tickets: f.map((x, i) => ({ kind: "one-way" as const, legs: [i], priceUsd: x.priceUsd })), totalUsd: a + b + c, ticketCount: 3,
    selfTransfers: [{ at: "HNL", afterLeg: 0, overnight: true, note: "self-transfer, overnight at HNL, hotel not included" }], rankUsd: a + b + c, why: "3 tickets", googleFlightsUrl: "https://www.google.com/travel/flights",
  };
}
const vegasRt = (price: number): Itinerary => {
  const f = leg("WAS", "LAS", "2027-05-13", "2027-05-16", price);
  return {
    key: `las-${price}`, legs: [{ from: "WAS", to: "LAS", depart: "2027-05-13", priceUsd: price, ticket: 0, fare: f, checkLiveUrl: "x" }, { from: "LAS", to: "WAS", depart: "2027-05-16", priceUsd: price, ticket: 0, fare: f, checkLiveUrl: "x" }],
    tickets: [{ kind: "round-trip", legs: [0, 1], priceUsd: price }], totalUsd: price, ticketCount: 1, selfTransfers: [], rankUsd: price, why: "Cheapest complete trip", googleFlightsUrl: "x",
  };
};

/** Replays a list of nights through evaluateNight, storing state the way scripts/trip-watch.ts does on a delivered alert. */
function replay(spec: TripSpec, nights: (Itinerary | null)[], startDay = "2026-12-13") {
  let prev: TripWatchState | null = null;
  let history: { day: string; bestTotalUsd: number | null; key: string | null }[] = [];
  const alerts: { day: string; title: string; body: string }[] = [];
  nights.forEach((best, i) => {
    const today = new Date(Date.parse(`${startDay}T00:00:00Z`) + i * DAY).toISOString().slice(0, 10);
    const n = evaluateNight({ spec, best, prev, history, today });
    if (n.alert) alerts.push({ day: today, title: n.alert.title, body: n.alert.body });
    prev = n.sent;
    history = withPoint(history, n.point);
  });
  return { prev: prev as TripWatchState | null, history, alerts };
}

// ---- alert rule -----------------------------------------------------------------------------------

describe("alert threshold: min(10% of the baseline, $75)", () => {
  it.each([
    [300, 30, 270],
    [750, 75, 675],
    [3000, 75, 2925],
  ])("$%i baseline alerts at a $%i drop (line $%i)", (baseline, drop, line) => {
    expect(alertDrop(baseline)).toBeCloseTo(drop, 6);
    expect(defaultAlertBelow(baseline)).toBe(line);
  });

  it("a $300 Vegas trip alerts at $270 and not at $271", () => {
    expect(replay(vegas, [vegasRt(300), vegasRt(271)]).alerts).toHaveLength(0);
    const r = replay(vegas, [vegasRt(300), vegasRt(270)]);
    expect(r.alerts).toEqual([{ day: "2026-12-14", title: "Vegas wedding dropped $30", body: "Now $270 for May 13–16." }]);
  });
});

describe("baseline, ratchet, one alert a day", () => {
  it("first complete total is the baseline with no alert; small drops add up; the baseline ratchets to the alerted total; a rise never raises it", () => {
    const r = replay(hawaiiAsia, [twoRoundTrips(600, 900), twoRoundTrips(590, 880), twoRoundTrips(560, 865), twoRoundTrips(560, 865), twoRoundTrips(700, 900), twoRoundTrips(560, 800)]);
    // 1500 baseline -> 1470 (no) -> 1425 (drop 75: alert) -> 1425 again (no) -> 1600 rise (no) -> 1360 (drop 65 < 75 from 1425: no)
    expect(r.alerts).toEqual([{ day: "2026-12-15", title: "Hawaii + Osaka dropped $75", body: "Now $1,425 for Jun 12–21." }]);
    expect(r.prev?.baselineUsd).toBe(1425);
    expect(r.prev?.alertBelowUsd).toBe(1350);
    expect(r.history.map((p) => p.bestTotalUsd)).toEqual([1500, 1470, 1425, 1425, 1600, 1360]);
  });

  it("the same drop never alerts twice, and a rerun the same ET day sends nothing more", () => {
    const spec = hawaiiAsia;
    const n1 = evaluateNight({ spec, best: twoRoundTrips(600, 900), prev: null, history: [], today: "2026-12-13" });
    const h1 = withPoint([], n1.point);
    const n2 = evaluateNight({ spec, best: twoRoundTrips(500, 900), prev: n1.sent, history: h1, today: "2026-12-14" });
    expect(n2.alert?.kind).toBe("drop");
    const h2 = withPoint(h1, n2.point);
    // manual rerun the same day, even cheaper: no second alert today
    const n3 = evaluateNight({ spec, best: twoRoundTrips(400, 900), prev: n2.sent, history: h2, today: "2026-12-14" });
    expect(n3.alert).toBeNull();
    expect(withPoint(h2, n3.point).filter((p) => p.day === "2026-12-14")).toHaveLength(1);
    // next day it can alert again from the ratcheted baseline (1400 -> 1300)
    const n4 = evaluateNight({ spec, best: twoRoundTrips(400, 900), prev: n3.sent, history: withPoint(h2, n3.point), today: "2026-12-15" });
    expect(n4.alert?.title).toBe("Hawaii + Osaka dropped $100");
  });

  it("an undelivered alert changes nothing, so it is tried again tomorrow", () => {
    const n1 = evaluateNight({ spec: hawaiiAsia, best: twoRoundTrips(600, 900), prev: null, history: [], today: "2026-12-13" });
    const n2 = evaluateNight({ spec: hawaiiAsia, best: twoRoundTrips(500, 900), prev: n1.sent, history: [n1.point], today: "2026-12-14" });
    expect(n2.unsent).toEqual(n1.sent);
    const n3 = evaluateNight({ spec: hawaiiAsia, best: twoRoundTrips(500, 900), prev: n2.unsent, history: [n1.point, n2.point], today: "2026-12-15" });
    expect(n3.alert?.title).toBe("Hawaii + Osaka dropped $100");
  });

  it("first real price: one alert, once, when a waiting trip first prices complete", () => {
    const r = replay(hawaiiAsia, [null, null, threeTickets(420, 690, 1158), threeTickets(420, 690, 1158)]);
    expect(r.alerts).toEqual([{ day: "2026-12-15", title: "First price for Hawaii + Osaka", body: "All 3 tickets priced: $2,268." }]);
    expect(r.prev?.baselineUsd).toBe(2268);
    expect(r.history.map((p) => p.bestTotalUsd)).toEqual([null, null, 2268, 2268]);
  });

  it("a price that goes missing keeps the baseline (the watch reads 'waiting') and never alerts", () => {
    const r = replay(hawaiiAsia, [twoRoundTrips(600, 900), null, null]);
    expect(r.alerts).toHaveLength(0);
    expect(r.prev?.baselineUsd).toBe(1500);
    expect(r.history.map((p) => p.bestTotalUsd)).toEqual([1500, null, null]);
  });

  it("Chase's own line: alerts when the total is at or under it, then needs a further drop", () => {
    const spec = { ...hawaiiAsia, alertBelowUsd: 1500 };
    const r = replay(spec, [twoRoundTrips(744, 900), twoRoundTrips(600, 900), twoRoundTrips(532, 900), twoRoundTrips(532, 900), twoRoundTrips(500, 900)]);
    expect(r.alerts).toEqual([{ day: "2026-12-15", title: "Hawaii + Osaka is under $1,500", body: "Now $1,432, $212 below when you saved it." }]);
    expect(r.prev?.alertBelowUsd).toBe(1500); // his line never ratchets
    expect(r.prev?.baselineUsd).toBe(1432);
  });

  it("paused trips track but never alert", () => {
    const r = replay({ ...hawaiiAsia, watch: false }, [twoRoundTrips(600, 900), twoRoundTrips(300, 300)]);
    expect(r.alerts).toHaveLength(0);
    expect(r.prev?.status).toBe("paused");
  });
});

describe("expiry: after the latest possible first departure (ET)", () => {
  it("anchor Jun 14 ±2 stops after Jun 16; event May 15 (arrive 1 day before, flex 3) stops after May 14", () => {
    expect(expiresOn(hawaiiAsia)).toBe("2027-06-16");
    expect(expiresOn(vegas)).toBe("2027-05-14");
    const prev: TripWatchState = { baselineUsd: 400, lastAlertDay: null, expiresOn: "2027-05-14", status: "active", alertBelowUsd: 360 };
    const on = evaluateNight({ spec: vegas, best: vegasRt(300), prev, history: [], today: "2027-05-14" });
    expect(on.alert).not.toBeNull();
    const after = evaluateNight({ spec: vegas, best: vegasRt(200), prev, history: [], today: "2027-05-15" });
    expect(after.alert).toBeNull();
    expect(after.sent.status).toBe("expired");
  });

  it("the ET day turns at midnight New York time, not UTC", () => {
    expect(etDay(Date.parse("2026-12-14T04:30:00Z"))).toBe("2026-12-13");
    expect(etDay(Date.parse("2026-12-14T05:30:00Z"))).toBe("2026-12-14");
  });

  it("dates read like Design's copy", () => {
    expect(dateRange(twoRoundTrips(1, 1))).toBe("Jun 12–21");
    expect(dateRange(vegasRt(1))).toBe("May 13–16");
  });
});

// ---- no estimates ---------------------------------------------------------------------------------

describe("no-estimates guard", () => {
  it("accepts complete trips built only from real fares", () => {
    expect(incompleteReason(twoRoundTrips(600, 900), 1)).toBeNull();
    expect(incompleteReason(twoRoundTrips(600, 900, 2), 2)).toBeNull();
    expect(incompleteReason(threeTickets(420, 690, 1158), 1)).toBeNull();
  });

  it("rejects an unpriced leg, a lone one-way, a total that is not the tickets, and a half round trip", () => {
    const missing = threeTickets(420, 690, 1158);
    (missing.legs[1] as any).fare = undefined;
    expect(incompleteReason(missing, 1)).toMatch(/unpriced/);

    const lone = threeTickets(420, 690, 1158);
    lone.legs = lone.legs.slice(0, 2);
    lone.tickets = lone.tickets.slice(0, 2);
    lone.totalUsd = 1110;
    expect(incompleteReason(lone, 1)).toMatch(/DC/);

    const padded = twoRoundTrips(600, 900);
    padded.totalUsd = 1400; // a "stitched" total that doesn't match the tickets
    expect(incompleteReason(padded, 1)).toMatch(/total/);

    const half = twoRoundTrips(600, 900);
    half.tickets[0] = { kind: "one-way", legs: [0], priceUsd: 300 }; // half a round-trip fare as a one-way
    half.tickets.push({ kind: "one-way", legs: [1], priceUsd: 300 });
    expect(incompleteReason(half, 1)).not.toBeNull();
  });
});

// ---- validation, cadence --------------------------------------------------------------------------

describe("trips/<id>.json", () => {
  it("validates and reports bad files", () => {
    expect("spec" in validateSpec(hawaiiAsia, "0123456789abcdef.json")).toBe(true);
    expect(validateSpec(hawaiiAsia, "other.json")).toEqual({ error: "file name must be 0123456789abcdef.json" });
    expect(validateSpec({ ...hawaiiAsia, id: "nope" }, "nope.json")).toHaveProperty("error");
    expect(validateSpec({ ...hawaiiAsia, segments: [{ kind: "explore", place: { kind: "region", id: "japan-or-nearby" }, stay: { min: 6, max: 8 } }] }, "0123456789abcdef.json"))
      .toEqual({ error: "a watched trip needs at least one dated (anchor or event) segment" });
    expect(validateSpec({ ...hawaiiAsia, alertBelowUsd: -5 }, "0123456789abcdef.json")).toHaveProperty("error");

    const dir = mkdtempSync(join(tmpdir(), "trips-"));
    writeFileSync(join(dir, "0123456789abcdef.json"), JSON.stringify(hawaiiAsia));
    writeFileSync(join(dir, "bad.json"), "{");
    writeFileSync(join(dir, "README.md"), "x");
    const t = loadTripSpecs(dir);
    expect(t.specs.map((s) => s.id)).toEqual(["0123456789abcdef"]);
    expect(t.bad.map((b) => b.file)).toEqual(["bad.json"]);
  });

  it("pulls every night within 60 days of the first departure, every 2nd night before that", () => {
    const soon = { ...vegas, segments: [{ ...vegas.segments[0], eventDate: "2027-01-20" }] } as TripSpec;
    const days = Array.from({ length: 6 }, (_, i) => new Date(NOW + i * DAY).toISOString().slice(0, 10));
    expect(days.map((d) => pullsTonight(soon, d))).toEqual([true, true, true, true, true, true]);
    const far = days.map((d) => pullsTonight(hawaiiAsia, d));
    expect(far.filter(Boolean)).toHaveLength(3);
    expect(far[0]).not.toBe(far[1]);
  });
});

// ---- budget: needs for the non-DC pull (PR #22) ----------------------------------------------------

describe("saved-trip needs -> the non-DC pull", () => {
  const EMPTY = { origins: [], routes: [], dueSlackHours: NONDC.dueSlackHours };
  const case1Needs: RouteNeed[] = [
    { from: "LAX", to: "SEL", oneWay: true, months: ["2027-06"], reason: "via-hub" },
    { from: "HNL", to: "TYO", oneWay: false, months: ["2027-06"], reason: "explore" }, // non-DC: pulled one-way
    { from: "HNL", to: null, oneWay: true, months: ["2027-06"], reason: "explore" },
    { from: "TYO", to: "WAS", oneWay: true, months: ["2027-06"], reason: "home" }, // touches DC: main pull
    { from: "WAS", to: "LAS", oneWay: false, months: ["2027-05"], reason: "anchor" }, // DC: main pull
  ];

  it("sends origin sweeps first, then routes, then via-hub; legs touching DC stay with the main pull", () => {
    const p = tripNeedsToNonDc([{ tripId: "a", needs: case1Needs }], EMPTY, NOW);
    expect(p.needs).toEqual([{ from: "HNL" }, { from: "HNL", to: "TYO" }, { from: "LAX", to: "SEL" }]);
    expect(p.dcLegs).toBe(2);
    expect(p.perTrip.a).toBe(1 + 12 + 1 + 1); // HNL catch-all + 12 month sweeps, two routes
  });

  it("cells PR #22 already pulls cost a trip nothing; a cell two trips want is one need", () => {
    const p = tripNeedsToNonDc([{ tripId: "a", needs: case1Needs }, { tripId: "b", needs: case1Needs }], NONDC, NOW);
    expect(p.needs).toEqual([{ from: "HNL" }, { from: "HNL", to: "TYO" }, { from: "LAX", to: "SEL" }]);
    expect(p.perTrip).toEqual({ a: 1, b: 0 }); // only LAX -> SEL is new: HNL sweeps and HNL -> TYO are in NONDC
  });

  it("a trip adds at most perTripMax new cells, and every trip gets its first need before any gets a second", () => {
    const many = (n: number): RouteNeed[] => Array.from({ length: n }, (_, i) => ({ from: "HNL", to: `X${String(i).padStart(2, "0")}`, oneWay: true, months: ["2027-06"], reason: "explore" as const }));
    const p = tripNeedsToNonDc([{ tripId: "a", needs: many(40) }, { tripId: "b", needs: [{ from: "SEA", to: null, oneWay: true, months: ["2027-06"], reason: "via-hub" }, ...many(3)] }], EMPTY, NOW);
    expect(p.perTrip.a).toBe(TRIPS.perTripMax);
    expect(p.perTrip.b).toBe(13); // SEA catch-all + 12 sweeps; its 3 routes were taken by trip a first
    expect(p.overCap).toBe(10);
    expect(p.needs.slice(0, 2)).toEqual([{ from: "HNL", to: "X00" }, { from: "HNL", to: "X01" }]); // a's sweep-free queue; b's routes come first, its via-hub last
  });

  it("case 1 (Hawaii, then Japan or nearby) adds 4 routes and 2 via-hub origins to PR #22's cells", () => {
    const needs: RouteNeed[] = [
      { from: "HNL", to: null, oneWay: true, months: ["2027-06", "2027-07"], reason: "explore" },
      ...["TYO", "OSA", "NGO", "SPK", "SEL", "PUS", "CJU", "TPE", "SGN", "HAN", "MNL"].map((to) => ({ from: "HNL", to, oneWay: true, months: ["2027-06"], reason: "explore" as const })),
      ...["TYO", "OSA", "SEL", "TPE"].map((from) => ({ from, to: "WAS", oneWay: true, months: ["2027-06"], reason: "home" as const })),
      ...["LAX", "SFO", "SEA"].flatMap((hub) => [{ from: hub, to: null, oneWay: true, months: ["2027-06"], reason: "via-hub" as const }, { from: "HNL", to: hub, oneWay: true, months: ["2027-06"], reason: "via-hub" as const }]),
    ];
    const p = tripNeedsToNonDc([{ tripId: hawaiiAsia.id, needs }], NONDC, NOW);
    expect(p.dcLegs).toBe(4);
    // new: HNL -> NGO, SPK, PUS, CJU; HNL -> LAX, SFO, SEA; LAX sweeps (12, its catch-all is in NONDC); SFO 12 + SEA's first 2 hit the cap
    expect(p.perTrip[hawaiiAsia.id]).toBeLessThanOrEqual(TRIPS.perTripMax);
    expect(p.overCap).toBeGreaterThan(0);
    const extraCells = desiredNonDcCells(NONDC, NOW, p.needs).length - desiredNonDcCells(NONDC, NOW).length;
    expect(extraCells).toBe(p.perTrip[hawaiiAsia.id]);
  });
});

// ---- export integration ---------------------------------------------------------------------------

function fakeModules(needs: RouteNeed[], price: (spec: TripSpec) => Itinerary | null): TripModules {
  return {
    places: { resolve: () => { throw new Error("unused"); }, label: () => "" },
    engine: {
      sqliteLegSource: async () => ({ oneWay: () => [], roundTrip: () => [], covers: () => true }),
      routeNeeds: () => needs,
      priceTrip: (spec, _l, _p, today): TripResult => {
        const best = price(spec);
        return { tripId: spec.id, pricedAt: today, dataAsOf: today, best, alternatives: [], needs: [], waitingFor: best ? [] : [{ from: "HNL", to: "OSA" }], notes: [] };
      },
    },
  };
}

describe("nightly export with saved trips", () => {
  function exportSetup() {
    const dir = mkdtempSync(join(tmpdir(), "tb-export-"));
    const tripsDir = join(dir, "trips");
    mkdirSync(tripsDir);
    // first departure within 60 days of NOW, so the trip pulls every night (Hawaii in June pulls every 2nd night)
    const soon: TripSpec = { ...hawaiiAsia, id: "1111222233334444", segments: [{ ...hawaiiAsia.segments[0], arrive: { date: "2027-01-20", flexDays: 2 } } as TripSpec["segments"][number], hawaiiAsia.segments[1]] };
    writeFileSync(join(tripsDir, `${soon.id}.json`), JSON.stringify(soon));
    const api = syntheticApi();
    const away: URL[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      const o = u.searchParams.get("origin") ?? "";
      if (!["WAS", "BWI", "IAD", "DCA"].includes(o) && !["WAS", "BWI", "IAD", "DCA"].includes(u.searchParams.get("destination") ?? "")) {
        away.push(u);
        const data = o === "HNL" && u.searchParams.get("departure_at") === "2027-06"
          ? [pfd("HNL", "OSA", "2027-06-19", null, 690, { destination_airport: "KIX" }), pfd("HNL", "TYO", "2027-06-20", "2027-06-27", 900, { destination_airport: "NRT" })]
          : [];
        return new Response(JSON.stringify({ success: true, currency: "usd", data }), { headers: { "content-type": "application/json" } });
      }
      return api.fetchImpl(url, init);
    }) as typeof fetch;
    const base = { dbPath: join(dir, "db.sqlite"), outDir: join(dir, "api"), maxCalls: 850, pull: true, token: TOKEN, fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {}, extraPairsPath: null };
    return { dir, tripsDir, away, base };
  }
  const needs: RouteNeed[] = [
    { from: "HNL", to: null, oneWay: true, months: ["2027-06"], reason: "explore" },
    { from: "HNL", to: "SEL", oneWay: true, months: ["2027-06"], reason: "explore" },
    { from: "WAS", to: "HNL", oneWay: true, months: ["2027-06"], reason: "anchor" },
  ];

  it("with PR #22's own cells off, trips alone go through the non-DC pull; the fill gets what is left", async () => {
    const s = exportSetup();
    const r = await runExport({ ...s.base, nondc: false, trips: { enabled: true, modules: fakeModules(needs, () => null), tripsDir: s.tripsDir } });
    expect(r.trips).toMatchObject({ trips: 1, pulling: 1, dcLegs: 1, needs: [{ from: "HNL" }, { from: "HNL", to: "SEL" }] });
    expect(r.nondc).toMatchObject({ requests: 14, cells: 14, withRows: 1 }); // HNL catch-all + 12 months + HNL -> SEL
    expect(s.away.length).toBe(14);
    expect(s.away.every((u) => u.searchParams.get("one_way") === "true")).toBe(true);
    expect(r.calls).toBe(850);
    expect(r.callsByPhase.sweep + r.callsByPhase.legs + r.callsByPhase.returns + r.callsByPhase.fill + r.nondc!.requests).toBe(r.calls);
    const raw = sqliteD1(s.base.dbPath).raw;
    expect((raw.prepare("SELECT scheduled FROM call_ledger").get() as any).scheduled).toBe(850);
    // the HNL round trip was dropped (non-DC fares are one-ways); the one-way is kept and labelled nondc
    expect(raw.prepare("SELECT origin_city, dest_city, return_date, source FROM fares WHERE origin_city = 'HNL'").all()).toEqual([{ origin_city: "HNL", dest_city: "OSA", return_date: "", source: "nondc" }]);
    raw.close();
    expect(readFileSync(join(s.base.outDir, "cheapest.json"), "utf8")).not.toMatch(/"HNL"/);
  });

  it("with both on, one cap: TRIPS.nightlyMax instead of NONDC.nightlyMax + TRIPS.nightlyMax", async () => {
    const s = exportSetup();
    const r = await runExport({ ...s.base, nondc: true, trips: { enabled: true, modules: fakeModules(needs, () => null), tripsDir: s.tripsDir } });
    expect(r.nondc!.budget).toBe(TRIPS.nightlyMax);
    expect(r.nondc!.requests).toBe(desiredNonDcCells(NONDC, NOW, r.trips!.needs).length);
    expect(r.nondc!.requests).toBeLessThanOrEqual(TRIPS.nightlyMax);
    expect(r.calls).toBeLessThanOrEqual(BUDGET.dailyScheduled);
  });

  it("keepForLater leaves room for later phases; no trip needs means PR #22's own cap", async () => {
    const s = exportSetup();
    const r = await runExport({ ...s.base, nondc: true, trips: { enabled: true, modules: fakeModules([], () => null), tripsDir: s.tripsDir, keepForLater: 840 } });
    expect(r.nondc?.budget ?? 0).toBeLessThanOrEqual(Math.max(0, 850 - 840 - r.callsByPhase.sweep - r.callsByPhase.legs));
    const off = await runExport({ ...exportSetup().base, nondc: true, trips: { enabled: true, modules: fakeModules([], () => null), tripsDir: s.tripsDir } });
    expect(off.nondc!.budget).toBe(NONDC.nightlyMax);
  });

  it("does nothing while the trip builder backend is off", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tb-off-"));
    const r = await runTripWatch({ enabled: false, dbPath: join(dir, "db.sqlite"), outDir: join(dir, "api"), tripsDir: join(dir, "trips"), env: { NTFY_TOPIC: TOPIC } });
    expect(r.state).toBe("off");
    const s = exportSetup();
    const e = await runExport({ ...s.base, nondc: false, trips: { enabled: false } });
    expect(e.trips).toBeUndefined();
    expect(e.nondc).toBeUndefined();
  });
});

// ---- the nightly trip step ------------------------------------------------------------------------

describe("scripts/trip-watch.ts", () => {
  function setup() {
    const dir = mkdtempSync(join(tmpdir(), "tb-watch-"));
    const tripsDir = join(dir, "trips");
    mkdirSync(tripsDir);
    writeFileSync(join(tripsDir, `${hawaiiAsia.id}.json`), JSON.stringify(hawaiiAsia));
    writeFileSync(join(tripsDir, "broken.json"), "{}");
    const posts: { url: string; headers: Record<string, string>; body: string }[] = [];
    let fail = false;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      if (fail) return new Response(`no access to ${url}`, { status: 500 });
      posts.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const logs: string[] = [];
    let price: Itinerary | null = null;
    const opts = (day: number, env: Record<string, string | undefined> = { NTFY_TOPIC: TOPIC }) => ({
      dbPath: join(dir, "db.sqlite"), outDir: join(dir, "api"), tripsDir, env, enabled: true, fetchImpl, now: () => NOW + day * DAY, log: (l: string) => logs.push(l),
      modules: fakeModules([], () => price),
    });
    return { dir, posts, logs, opts, setPrice: (p: Itinerary | null) => (price = p), setFail: (f: boolean) => (fail = f) };
  }

  it("waits, prices, alerts through ntfy once, writes the trip file, and keeps the topic out of files and logs", async () => {
    const s = setup();
    let r = await runTripWatch(s.opts(0));
    expect(r).toMatchObject({ state: "ran", trips: 1, bad: 1, waiting: 1, alerts: 0, files: 1 });
    s.setPrice(threeTickets(420, 690, 1158));
    r = await runTripWatch(s.opts(1));
    expect(r).toMatchObject({ priced: 1, alerts: 1, sent: 1 });
    expect(s.posts).toHaveLength(1);
    expect(s.posts[0].url).toBe(`https://ntfy.sh/${TOPIC}`);
    expect(s.posts[0].headers).toMatchObject({ Tags: "trip", Click: "https://fare-globe.vercel.app/?flags=+tripBuilder#trip=0123456789abcdef" });
    expect(s.posts[0].headers.Title).toBe("First price for Hawaii + Osaka");
    expect(s.posts[0].body).toBe("All 3 tickets priced: $2,268.");
    r = await runTripWatch(s.opts(1)); // manual rerun, same day
    expect(s.posts).toHaveLength(1);
    const file = JSON.parse(readFileSync(join(s.dir, "api", "trips", `${hawaiiAsia.id}.json`), "utf8"));
    expect(file.history).toEqual([{ day: "2026-12-13", bestTotalUsd: null, key: null }, { day: "2026-12-14", bestTotalUsd: 2268, key: "ow-420-690-1158" }]);
    expect(file.watch).toMatchObject({ baselineUsd: 2268, lastAlertDay: "2026-12-14", status: "active", alertBelowUsd: 2193, expiresOn: "2027-06-16" });
    expect(file.result.best.totalUsd).toBe(2268);
    expect(JSON.stringify(file) + s.logs.join("\n")).not.toContain(TOPIC);
  });

  it("no NTFY_TOPIC: logs 'ntfy not configured', sends nothing, keeps tracking", async () => {
    const s = setup();
    await runTripWatch(s.opts(0, {}));
    s.setPrice(twoRoundTrips(600, 900));
    await runTripWatch(s.opts(1, {}));
    s.setPrice(twoRoundTrips(500, 900));
    const r = await runTripWatch(s.opts(2, {}));
    expect(r).toMatchObject({ delivery: "no-topic", alerts: 1, sent: 0 });
    expect(s.posts).toHaveLength(0);
    expect(s.logs.some((l) => l.startsWith("ntfy not configured"))).toBe(true);
  });

  it("a failed delivery is retried the next night; the error never shows the topic", async () => {
    const s = setup();
    s.setPrice(twoRoundTrips(600, 900));
    await runTripWatch(s.opts(0));
    s.setPrice(twoRoundTrips(500, 900));
    s.setFail(true);
    let r = await runTripWatch(s.opts(1));
    expect(r).toMatchObject({ alerts: 1, sent: 0, failed: 1 });
    expect(s.logs.join("\n")).not.toContain(TOPIC);
    expect(s.logs.some((l) => l.includes("***"))).toBe(true);
    s.setFail(false);
    r = await runTripWatch(s.opts(2));
    expect(r).toMatchObject({ alerts: 1, sent: 1 });
    expect(s.posts[0].headers.Title).toBe("Hawaii + Osaka dropped $100");
  });

  it("an engine result that is not a complete real-fare trip is never shown or alerted", async () => {
    const s = setup();
    s.setPrice(twoRoundTrips(600, 900));
    await runTripWatch(s.opts(0));
    const bad = twoRoundTrips(100, 100);
    bad.totalUsd = 150; // tickets say 200
    s.setPrice(bad);
    const r = await runTripWatch(s.opts(1));
    expect(r).toMatchObject({ rejected: 1, alerts: 0, waiting: 1 });
    const file = JSON.parse(readFileSync(join(s.dir, "api", "trips", `${hawaiiAsia.id}.json`), "utf8"));
    expect(file.result.best).toBeNull();
    expect(file.history.at(-1)).toEqual({ day: "2026-12-14", bestTotalUsd: null, key: null });
  });

  it("an expired watch stops: no point, no alert; a deleted trips file drops its rows", async () => {
    const s = setup();
    s.setPrice(twoRoundTrips(600, 900));
    await runTripWatch(s.opts(0));
    const daysToExpiry = Math.round((Date.parse("2027-06-17T14:00:00Z") - NOW) / DAY);
    s.setPrice(twoRoundTrips(100, 100));
    const r = await runTripWatch(s.opts(daysToExpiry));
    expect(r).toMatchObject({ expired: 1, alerts: 0 });
    const file = JSON.parse(readFileSync(join(s.dir, "api", "trips", `${hawaiiAsia.id}.json`), "utf8"));
    expect(file.watch.status).toBe("expired");
    expect(file.history).toHaveLength(1);

    const { rmSync } = await import("node:fs");
    rmSync(join(s.dir, "trips", `${hawaiiAsia.id}.json`));
    await runTripWatch(s.opts(daysToExpiry + 1));
    const raw = sqliteD1(join(s.dir, "db.sqlite")).raw;
    expect((raw.prepare("SELECT count(*) n FROM trip_history").get() as any).n).toBe(0);
    expect((raw.prepare("SELECT count(*) n FROM trip_watch").get() as any).n).toBe(0);
    raw.close();
    expect(existsSync(join(s.dir, "api", "trips"))).toBe(true);
  });
});

describe("src/notify.ts", () => {
  it("skips without a topic and never calls fetch", async () => {
    const logs: string[] = [];
    let called = 0;
    const ok = await sendNtfy({ title: "t", body: "b", tags: ["trip"] }, { env: {}, fetchImpl: (async () => (called++, new Response())) as unknown as typeof fetch, log: (l) => logs.push(l) });
    expect(ok).toBe(false);
    expect(called).toBe(0);
    expect(logs).toEqual(["ntfy not configured"]);
  });

  it("encodes non-ASCII titles and sends tags, click and priority", async () => {
    let seen: any;
    const ok = await sendNtfy({ title: "Hawaii + Ōsaka dropped $84", body: "Now $2,184 for Jun 12–21.", tags: ["trip"], click: "https://fare-globe.vercel.app/", priority: 3 }, {
      env: { NTFY_TOPIC: TOPIC }, fetchImpl: (async (url: string, init: RequestInit) => ((seen = { url, ...init }), new Response("{}"))) as unknown as typeof fetch, log: () => {},
    });
    expect(ok).toBe(true);
    expect(seen.method).toBe("POST");
    expect(seen.headers.Title).toBe(`=?UTF-8?B?${Buffer.from("Hawaii + Ōsaka dropped $84").toString("base64")}?=`);
    expect(seen.headers).toMatchObject({ Tags: "trip", Click: "https://fare-globe.vercel.app/", Priority: "3" });
    expect(seen.body).toBe("Now $2,184 for Jun 12–21.");
  });
});
