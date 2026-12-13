import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALERT_CONFIG, alertGroupKey, candidatesFromFares, evaluateGates, isAlertable, observationId, planAlerts, pingSchedule, pushMessage, robustZ,
  type AlertFind, type Candidate, type Observation,
} from "../src/alerts";
import { upsertFares } from "../src/db";
import { createGeo } from "../src/geo";
import { cancelPing, ntfyTarget, sendPing } from "../src/ntfy";
import type { Fare } from "../src/types";
import { backtest, historyFromFares } from "../scripts/backtest-alerts";
import { alertsEnabled, ensureAlertTable, loadOpenFinds, runAlerts } from "../scripts/alerts";
import { sqliteD1 } from "../scripts/lib/sqlite-d1";

const NOW = Date.parse("2026-12-13T09:05:00Z");
const DAY = 86_400_000;
const RK = "WAS-LIS-rt-2027-02";
const geo = createGeo();
const day = (n: number) => new Date(NOW - n * DAY).toISOString().slice(0, 10);

/** n daily observations ending yesterday, prices cycling through `prices`. */
function hist(n: number, prices = [800, 820, 780, 850, 790, 810, 830, 770], stepDays = 3): Observation[] {
  return Array.from({ length: n }, (_, i) => ({ day: day(1 + i * stepDays), price: prices[i % prices.length] }));
}

const cand = (over: Partial<Candidate> = {}): Candidate => ({
  routeKey: RK, price: 300, seenAt: new Date(NOW - 6 * 3600_000).toISOString(), real: true,
  originCity: "WAS", destCity: "LIS", departDate: "2027-02-02", returnDate: "2027-02-12", link: "/search/WAS0202LIS12021", ...over,
});

const fare = (over: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: "LIS", departDate: "2027-02-02", returnDate: "2027-02-12", airline: "TP", stops: 0, market: "us",
  priceUsd: 300, foundAt: new Date(NOW - 6 * 3600_000).toISOString(), pulledAt: new Date(NOW).toISOString(), source: "route",
  originAirport: "IAD", destAirport: "LIS", link: "/search/WAS0202LIS12021", ...over,
});

describe("rare-find gates", () => {
  it("passes a fare that clears every gate", () => {
    const g = evaluateGates(hist(12), cand(), NOW);
    expect(g.pass).toEqual({ history: true, belowMedian: true, belowAllTimeMin: true, robustZ: true, fresh: true, realFare: true });
    expect(g.all).toBe(true);
    expect(g.observations).toBe(12);
  });

  it("needs 10 observations over 21+ days, before today", () => {
    expect(evaluateGates(hist(9), cand(), NOW).pass.history).toBe(false);
    expect(evaluateGates(hist(12, undefined, 1), cand(), NOW).pass.history).toBe(false); // 11-day span
    // today's own observation never counts toward the history it is judged against
    const withToday = [...hist(9), { day: day(0), price: 300 }];
    expect(evaluateGates(withToday, cand(), NOW).observations).toBe(9);
  });

  it("checks each price gate at its boundary", () => {
    const flat = hist(12, [1000]);
    expect(evaluateGates(flat, cand({ price: 450 }), NOW).pass.belowMedian).toBe(true);
    expect(evaluateGates(flat, cand({ price: 451 }), NOW).pass.belowMedian).toBe(false);
    expect(evaluateGates(flat, cand({ price: 850 }), NOW).pass.belowAllTimeMin).toBe(true);
    expect(evaluateGates(flat, cand({ price: 851 }), NOW).pass.belowAllTimeMin).toBe(false);
    // a single earlier low dominates the all-time minimum
    const withLow = [...hist(12), { day: day(50), price: 320 }];
    expect(evaluateGates(withLow, cand({ price: 300 }), NOW).pass.belowAllTimeMin).toBe(false);
  });

  it("uses only the 60-day window for the median", () => {
    const old = Array.from({ length: 12 }, (_, i) => ({ day: day(70 + i * 3), price: 2000 }));
    const recent = hist(3, [700]);
    const g = evaluateGates([...old, ...recent], cand({ price: 600 }), NOW);
    expect(g.median).toBe(700);
    expect(g.pass.belowMedian).toBe(false);
  });

  it("robust z of log price", () => {
    expect(robustZ(100, [100, 100, 100])).toBe(0);
    expect(robustZ(50, [100, 100, 100])).toBe(-Infinity); // MAD 0: any drop is extreme
    expect(robustZ(100, [])).toBeNaN();
    const z = robustZ(300, [800, 820, 780, 850, 790, 810, 830, 770]);
    expect(z).toBeLessThan(-4);
    // on a volatile route a 35%-of-median fare clears the median gate but not the z gate
    const volatile = evaluateGates(hist(12, [500, 1100, 700, 1300, 600, 900, 1000, 800]), cand({ price: 300 }), NOW);
    expect(volatile.pass.belowMedian).toBe(true);
    expect(volatile.pass.robustZ).toBe(false);
  });

  it("drops stale fares and anything not a real observed fare", () => {
    expect(evaluateGates(hist(12), cand({ seenAt: new Date(NOW - 4 * DAY).toISOString() }), NOW).pass.fresh).toBe(false);
    expect(evaluateGates(hist(12), cand({ seenAt: new Date(NOW - 3 * DAY).toISOString() }), NOW).pass.fresh).toBe(true);
    expect(evaluateGates(hist(12), cand({ real: false }), NOW).all).toBe(false);
  });

  it("all thresholds live in ALERT_CONFIG", () => {
    expect(ALERT_CONFIG).toMatchObject({
      minObservations: 10, minSpanDays: 21, medianWindowDays: 60, maxFractionOfMedian: 0.45, minBelowAllTimeMin: 0.15,
      maxRobustZ: -4, maxSeenDaysAgo: 3, pingOffsetsHours: [0, 3, 8], maxPingsPerDay: 3,
    });
    const strict = { ...ALERT_CONFIG, maxFractionOfMedian: 0.3 };
    expect(evaluateGates(hist(12), cand(), NOW, strict).pass.belowMedian).toBe(false);
  });
});

describe("candidates and plan", () => {
  it("alerts only on DC round trips to international destinations", () => {
    expect(isAlertable(fare(), geo)).toBe(true);
    expect(isAlertable(fare({ returnDate: null }), geo)).toBe(false); // a lone one-way
    expect(isAlertable(fare({ destCity: "LAX", destAirport: "LAX" }), geo)).toBe(false); // domestic
    expect(isAlertable(fare({ originCity: "NYC", originAirport: "JFK" }), geo)).toBe(false); // not from DC
  });

  it("groups by route and departure month, and identifies each fare by its row and price", () => {
    expect(alertGroupKey(fare())).toBe(RK);
    expect(alertGroupKey(fare({ departDate: "2027-06-02", returnDate: "2027-06-12" }))).toBe("WAS-LIS-rt-2027-06");
    expect(observationId(fare())).toBe(observationId(fare({ foundAt: "2026-12-01T00:00:00Z", pulledAt: "2026-12-01T00:00:00Z" })));
    expect(observationId(fare())).not.toBe(observationId(fare({ priceUsd: 301 })));
    expect(observationId(fare())).not.toBe(observationId(fare({ airline: "UA" })));
  });

  it("takes the cheapest fresh fare per route-month", () => {
    const c = candidatesFromFares([
      fare({ priceUsd: 400 }), fare({ priceUsd: 380, departDate: "2027-02-20", returnDate: "2027-02-27" }),
      fare({ priceUsd: 350, departDate: "2027-03-01", returnDate: "2027-03-10" }),
      fare({ priceUsd: 200, foundAt: new Date(NOW - 5 * DAY).toISOString() }), // stale
    ], NOW);
    expect(c.map((x) => [x.routeKey, x.price]).sort()).toEqual([[RK, 380], ["WAS-LIS-rt-2027-03", 350]]);
  });

  it("schedules detection, +3h, +8h with unique ntfy sequence ids", () => {
    const p = pingSchedule("WAS-LIS-rt-202612130905", "2026-12-13T09:05:00.000Z");
    expect(p.map((x) => x.at)).toEqual(["2026-12-13T09:05:00.000Z", "2026-12-13T12:05:00.000Z", "2026-12-13T17:05:00.000Z"]);
    expect(p.map((x) => x.delayHours)).toEqual([0, 3, 8]);
    expect(new Set(p.map((x) => x.seq)).size).toBe(3);
    for (const x of p) expect(x.seq).toMatch(/^[-_A-Za-z0-9]{1,64}$/);
    expect(pingSchedule("x", "2026-12-13T09:05:00.000Z", { ...ALERT_CONFIG, maxPingsPerDay: 2 })).toHaveLength(2);
  });

  it("opens a find once, stays quiet while it is still there, and re-alerts only on a further drop", () => {
    const history = new Map([[RK, hist(12)]]);
    const first = planAlerts({ candidates: [cand()], fares: [fare()], history, open: [], now: NOW });
    expect(first.newFinds).toHaveLength(1);
    const find = first.newFinds[0];
    expect(find.pings).toHaveLength(3);

    const later = NOW + DAY;
    const same = planAlerts({ candidates: [cand({ price: 290 })], fares: [fare({ priceUsd: 290 })], history, open: [find], now: later });
    expect(same.newFinds).toHaveLength(0);
    expect(same.close).toHaveLength(0);

    const cheaper = planAlerts({ candidates: [cand({ price: 250 })], fares: [fare({ priceUsd: 250 })], history, open: [find], now: later });
    expect(cheaper.newFinds).toHaveLength(1);
    expect(cheaper.close).toEqual([expect.objectContaining({ reason: "superseded" })]);
  });

  it("closes a find whose fare left the snapshot and cancels only its pending pings", () => {
    const history = new Map([[RK, hist(12)]]);
    const find = planAlerts({ candidates: [cand()], fares: [fare()], history, open: [], now: NOW }).newFinds[0];
    const at4h = NOW + 4 * 3600_000; // a re-run 4h later: ping 2 already went out, ping 3 is pending
    const gone = planAlerts({ candidates: [cand({ price: 700 })], fares: [fare({ priceUsd: 700 })], history, open: [find], now: at4h });
    expect(gone.close).toHaveLength(1);
    expect(gone.close[0].reason).toBe("gone");
    expect(gone.close[0].cancel.map((p) => p.delayHours)).toEqual([8]);
    // within presentTolerance it still counts as there
    const kept = planAlerts({ candidates: [cand({ price: 310 })], fares: [fare({ priceUsd: 310 })], history, open: [find], now: at4h });
    expect(kept.close).toHaveLength(0);
  });

  it("caps finds per run, strongest first", () => {
    const history = new Map<string, Observation[]>();
    const cands: Candidate[] = [];
    for (const [i, cc] of ["LIS", "MAD", "BCN", "ROM", "PAR", "LON", "AMS"].entries()) {
      history.set(`WAS-${cc}-rt-2027-02`, hist(12));
      cands.push(cand({ routeKey: `WAS-${cc}-rt-2027-02`, destCity: cc, price: 200 + i * 20 }));
    }
    const p = planAlerts({ candidates: cands, fares: [], history, open: [], now: NOW });
    expect(p.newFinds.map((f) => f.destCity)).toEqual(["LIS", "MAD", "BCN", "ROM", "PAR"]);
    expect(p.heldBack).toBe(2);
  });

  it("writes a push that says what and how much, and links to check it live", () => {
    const find = planAlerts({ candidates: [cand()], fares: [fare()], history: new Map([[RK, hist(12)]]), open: [], now: NOW }).newFinds[0];
    const m = pushMessage(find, 0, { origin: "Washington", dest: "Lisbon", country: "Portugal" });
    expect(m.title).toBe("Rare find: Lisbon, Portugal $300");
    expect(m.body).toContain("$300 round trip from Washington, 2027-02-02 to 2027-02-12.");
    expect(m.body).toMatch(/63% below the usual \$805; the lowest seen before was \$770\./);
    expect(m.click).toBe("https://www.aviasales.com/search/WAS0202LIS12021");
    expect(pushMessage(find, 2).body).toContain("Reminder 3 of 3");
  });
});

describe("ntfy", () => {
  const T = { server: "https://ntfy.sh", topic: "antipode_secret_topic_123" };

  it("reads the topic from NTFY_TOPIC and skips when unset", () => {
    expect(ntfyTarget({})).toBeNull();
    expect(ntfyTarget({ NTFY_TOPIC: "  " })).toBeNull();
    expect(ntfyTarget({ NTFY_TOPIC: "abc_123" })).toEqual({ server: "https://ntfy.sh", topic: "abc_123" });
    expect(ntfyTarget({ NTFY_TOPIC: "abc", NTFY_SERVER: "https://ntfy.example.org/" })?.server).toBe("https://ntfy.example.org");
    expect(() => ntfyTarget({ NTFY_TOPIC: "has space" })).toThrow(/NTFY_TOPIC/);
    expect(() => ntfyTarget({ NTFY_TOPIC: "abc", NTFY_SERVER: "http://x" })).toThrow(/https/);
  });

  it("posts each ping to its own sequence id, delayed ones with the Delay header, and cancels with DELETE", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response("{}"))) as unknown as typeof fetch;
    const [p0, p1] = pingSchedule("WAS-LIS-rt-1", "2026-12-13T09:05:00.000Z");
    const msg = { title: "Rare find: Lisbon $300", body: "b", click: "https://www.aviasales.com/x", tags: ["airplane"], priority: 4 };
    await sendPing(T, p0, msg, f);
    await sendPing(T, p1, { ...msg, title: "Rare find: Zürich $300" }, f);
    await cancelPing(T, p1, f);
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ["POST", `https://ntfy.sh/${T.topic}/${p0.seq}`], ["POST", `https://ntfy.sh/${T.topic}/${p1.seq}`], ["DELETE", `https://ntfy.sh/${T.topic}/${p1.seq}`],
    ]);
    const h0 = calls[0].init.headers as Record<string, string>;
    expect(h0).toMatchObject({ Title: "Rare find: Lisbon $300", Priority: "4", Tags: "airplane", Click: "https://www.aviasales.com/x" });
    expect(h0.Delay).toBeUndefined();
    const h1 = calls[1].init.headers as Record<string, string>;
    expect(h1.Delay).toBe("3h");
    expect(h1.Title).toMatch(/^=\?UTF-8\?B\?/); // non-Latin-1 title is RFC 2047 encoded
  });

  it("never puts the topic in an error", async () => {
    const f = (async () => new Response(`forbidden for ${T.topic}`, { status: 403 })) as unknown as typeof fetch;
    const err = await sendPing(T, pingSchedule("x", "2026-12-13T09:05:00.000Z")[0], { title: "t", body: "b", tags: [], priority: 3 }, f).catch((e: Error) => e) as Error;
    expect(err.message).toContain("403");
    expect(err.message).not.toContain(T.topic);
    const thrower = (async (url: string) => { throw new Error(`connect failed ${url}`); }) as unknown as typeof fetch;
    const err2 = await cancelPing(T, pingSchedule("x", "2026-12-13T09:05:00.000Z")[0], thrower).catch((e: Error) => e) as Error;
    expect(err2.message).not.toContain(T.topic);
  });
});

describe("nightly alert step (SQLite, fake ntfy)", () => {
  /** 12 earlier observations of WAS-LIS February round trips, and tonight's $300 fare in the cache. */
  async function seededDb(): Promise<string> {
    const path = join(mkdtempSync(join(tmpdir(), "antipode-alerts-")), "antipode.sqlite");
    const d = sqliteD1(path);
    ensureAlertTable(d.raw);
    const ins = d.raw.prepare("INSERT INTO alert_observations (obs_id, group_key, price, first_seen) VALUES (?, ?, ?, ?)");
    for (const o of hist(12)) ins.run(observationId(fare({ priceUsd: o.price, airline: `X${o.day}` })), RK, o.price, o.day);
    await upsertFares(d, [fare()]);
    d.raw.close();
    return path;
  }
  const ON = { ALERTS_ENABLED: "true" };
  const countObs = (db: string) => {
    const d = sqliteD1(db);
    const n = (d.raw.prepare("SELECT count(*) n FROM alert_observations").get() as { n: number }).n;
    d.raw.close();
    return n;
  };
  const fakeNtfy = () => {
    const calls: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ method: String(init.method), url, headers: (init.headers ?? {}) as Record<string, string>, body: init.body as string | undefined });
      return new Response("{}");
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  };

  it("is off unless ALERTS_ENABLED is true: nothing evaluated or sent, but tonight's fares are kept as history", async () => {
    expect([undefined, "", "false", "1", "yes"].map((v) => alertsEnabled({ ALERTS_ENABLED: v }))).toEqual([false, false, false, false, false]);
    expect(alertsEnabled({ ALERTS_ENABLED: " TRUE " })).toBe(true);
    const db = await seededDb();
    const n = fakeNtfy();
    const lines: string[] = [];
    const r = await runAlerts({ dbPath: db, env: { NTFY_TOPIC: "antipode_test_topic" }, now: () => NOW, fetchImpl: n.fetchImpl, log: (l) => lines.push(l) });
    expect(r).toMatchObject({ delivery: "off", alertable: 1, newTonight: 1, candidates: 0, newFinds: 0, sent: 0 });
    expect(n.calls).toHaveLength(0);
    expect(lines.join("\n")).toMatch(/off/);
    expect(countObs(db)).toBe(13);
  });

  it("skips cleanly when NTFY_TOPIC is unset: nothing sent, no finds recorded", async () => {
    const db = await seededDb();
    const n = fakeNtfy();
    const lines: string[] = [];
    const r = await runAlerts({ dbPath: db, env: { ...ON }, now: () => NOW, fetchImpl: n.fetchImpl, log: (l) => lines.push(l) });
    expect(r.delivery).toBe("skipped-no-topic");
    expect(r.newFinds).toBe(1);
    expect(n.calls).toHaveLength(0);
    expect(lines.join("\n")).toMatch(/NTFY_TOPIC is not set/);
    const d = sqliteD1(db);
    ensureAlertTable(d.raw);
    expect(loadOpenFinds(d.raw)).toHaveLength(0);
    d.raw.close();
  });

  it("pings a find (now, +3h, +8h), records it, stays quiet the next run, closes it when the fare is gone", async () => {
    const db = await seededDb();
    const env = { ...ON, NTFY_TOPIC: "antipode_test_topic" };
    const n = fakeNtfy();
    const lines: string[] = [];
    const r = await runAlerts({ dbPath: db, env, now: () => NOW, fetchImpl: n.fetchImpl, log: (l) => lines.push(l) });
    expect(r).toMatchObject({ delivery: "sent", newFinds: 1, sent: 3, errors: 0 });
    expect(n.calls.map((c) => c.headers.Delay ?? "now")).toEqual(["now", "3h", "8h"]);
    expect(n.calls[0].headers.Title).toBe("Rare find: Lisbon, Portugal $300");
    expect(lines.join("\n")).not.toContain(env.NTFY_TOPIC);

    // the same cached fare the next night is not new, and is not counted again
    const again = await runAlerts({ dbPath: db, env, now: () => NOW + DAY, fetchImpl: n.fetchImpl, log: () => {} });
    expect(again).toMatchObject({ newTonight: 0, candidates: 0, newFinds: 0, sent: 0, closed: 0 });
    expect(countObs(db)).toBe(13);

    // the fare is repriced before the +8h ping: a re-run cancels it and closes the find
    const d = sqliteD1(db);
    await upsertFares(d, [fare({ priceUsd: 700, foundAt: new Date(NOW + 4 * 3600_000).toISOString() })]);
    d.raw.close();
    const n2 = fakeNtfy();
    const gone = await runAlerts({ dbPath: db, env, now: () => NOW + 4 * 3600_000, fetchImpl: n2.fetchImpl, log: () => {} });
    expect(gone).toMatchObject({ closed: 1, cancelled: 1 });
    expect(n2.calls).toEqual([expect.objectContaining({ method: "DELETE", url: expect.stringMatching(/-3$/) })]);
    const d2 = sqliteD1(db);
    expect(loadOpenFinds(d2.raw)).toHaveLength(0);
    d2.raw.close();
  });

  it("ignores one-ways and domestic trips, and compares each fare only with its own departure month", async () => {
    const db = await seededDb();
    const d = sqliteD1(db);
    await upsertFares(d, [
      fare({ returnDate: null, priceUsd: 100 }), // lone one-way
      fare({ destCity: "LAX", destAirport: "LAX", priceUsd: 50 }), // domestic
      fare({ departDate: "2027-06-02", returnDate: "2027-06-12", priceUsd: 250 }), // June has no history yet
    ]);
    d.raw.close();
    const n = fakeNtfy();
    const r = await runAlerts({ dbPath: db, env: { ...ON, NTFY_TOPIC: "antipode_test_topic" }, now: () => NOW, fetchImpl: n.fetchImpl, log: () => {} });
    expect(r).toMatchObject({ alertable: 2, newTonight: 2, candidates: 2, routesWithHistory: 1, newFinds: 1, sent: 3 });
    expect(n.calls[0].headers.Title).toBe("Rare find: Lisbon, Portugal $300");
  });

  it("records nothing when the first push fails, so the next night retries", async () => {
    const db = await seededDb();
    const failing = (async () => new Response("down", { status: 503 })) as unknown as typeof fetch;
    const r = await runAlerts({ dbPath: db, env: { ...ON, NTFY_TOPIC: "t1" }, now: () => NOW, fetchImpl: failing, log: () => {} });
    expect(r).toMatchObject({ sent: 0, errors: 1 });
    const d = sqliteD1(db);
    expect(loadOpenFinds(d.raw)).toHaveLength(0);
    d.raw.close();
  });
});

describe("backtest", () => {
  it("replays each route-month day by day against earlier days only", () => {
    const series: Observation[] = [...hist(12).reverse(), { day: day(0), price: 300 }];
    const r = backtest(new Map([[RK, series]]), "test");
    expect(r.evaluated).toBe(12);
    expect(r.wouldFire).toBe(1);
    expect(r.pass.history).toBe(3); // the 10th earlier day lands 27 days in
    expect(r.maxObservations).toBe(12);
  });

  it("finds nothing to evaluate with a single day of history", () => {
    const r = backtest(new Map([["A", [{ day: "2026-12-13", price: 1 }]]]), "one day");
    expect(r).toMatchObject({ days: 1, evaluated: 0, wouldFire: 0 });
  });

  it("rebuilds route-month observations from the cached DC round trips, on their found_at day", () => {
    const h = historyFromFares([
      fare({ priceUsd: 400, foundAt: "2026-12-10T05:00:00Z" }),
      fare({ priceUsd: 380, airline: "UA", foundAt: "2026-12-10T07:00:00Z" }),
      fare({ priceUsd: 700, departDate: "2027-03-02", returnDate: "2027-03-09", foundAt: "2026-12-11T00:00:00Z" }),
      fare({ priceUsd: 100, returnDate: null, foundAt: "2026-12-10T00:00:00Z" }), // one-way: left out
      fare({ priceUsd: 90, destCity: "LAX", destAirport: "LAX", foundAt: "2026-12-10T00:00:00Z" }), // domestic: left out
    ], geo);
    expect([...h.keys()].sort()).toEqual([RK, "WAS-LIS-rt-2027-03"]);
    expect(h.get(RK)).toEqual([{ day: "2026-12-10", price: 400 }, { day: "2026-12-10", price: 380 }]);
  });
});
