// Live answers become fares in the next build (Audit 4 C36, C56).
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildEdge } from "../scripts/build-edge";
import { fakeD1 } from "../scripts/lib/fake-d1";
import { createGeo } from "../src/geo";
import { buildLeft, reserveForBuild, settleForBuild } from "../scripts/lib/build-budget";
import { bwiProof, liveFares, type LiveAnswerRow } from "../src/live-fares";

const geo = createGeo();
const now = Date.parse("2026-12-14T12:00:00Z");
const leg = (from: string, to: string, departs: string, airline = "TP") => ({ from, to, departs, arrives: departs, minutes: 425, airline, number: `${airline} 1`, layover: null });
const req = { op: "list", from: ["BWI", "DCA", "IAD"], to: ["LIS"], out: "2027-05-08", back: "2027-05-16", adults: 1 };
const row = (op: string, body: unknown, checkedAt = "2026-12-14T10:00:00.000Z"): LiveAnswerRow => ({ op, checked_at: checkedAt, body: JSON.stringify(body) });
const answer = (r: object = req) => ({ status: "live", checkedAt: "2026-12-14T10:00:00.000Z", flights: [
  { price: 824, next: "x", legs: [leg("IAD", "LIS", "2027-05-08T22:15")] },
  { price: 701, next: "y", legs: [leg("BWI", "EWR", "2027-05-08T07:00", "UA"), leg("EWR", "LIS", "2027-05-08T19:00", "UA")] },
], req: r });

describe("liveFares", () => {
  it("files every flight of a list answer as a whole trip, seen when SerpApi checked it", () => {
    const f = liveFares([row("list", answer())], geo, now);
    expect(f.map((x) => [x.originAirport, x.destAirport, x.originCity, x.destCity, x.departDate, x.returnDate, x.priceUsd, x.stops, x.airline, x.source, x.foundAt])).toEqual([
      ["IAD", "LIS", "WAS", "LIS", "2027-05-08", "2027-05-16", 824, 0, "TP", "live", "2026-12-14T10:00:00.000Z"],
      ["BWI", "LIS", "BWI", "LIS", "2027-05-08", "2027-05-16", 701, 1, "UA", "live", "2026-12-14T10:00:00.000Z"],
    ]);
  });
  it("never calendar or rail, never an answer for two, a sweep only with both dates, nothing over 7 days", () => {
    expect(liveFares([row("calendar", answer()), row("rail", answer())], geo, now)).toEqual([]);
    expect(liveFares([row("list", answer({ ...req, adults: 2 }))], geo, now)).toEqual([]);
    expect(liveFares([row("sweep", answer({ ...req, back: undefined }))], geo, now)).toEqual([]);
    expect(liveFares([row("sweep", answer())], geo, now)).toHaveLength(2);
    expect(liveFares([row("list", answer(), "2026-12-01T00:00:00.000Z")], geo, now)).toEqual([]);
  });
  it("a flight that doesn't leave on the day asked, or from an airport asked, is not filed", () => {
    const a = answer();
    a.flights[0].legs[0].departs = "2027-05-09T01:00";
    a.flights[1].legs[0].from = "PHL";
    expect(liveFares([row("list", a), { op: "list", checked_at: "2026-12-14T10:00:00.000Z", body: "{" }], geo, now)).toEqual([]);
  });
});

describe.skipIf(!existsSync(new URL("../data/antipode.sqlite", import.meta.url)))("the build", () => {
  it("asks D1 for the live answers, files list answers as fares, and never copies the live tables", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "live-fares-"));
    const seed = join(tmp, "seed.sqlite");
    copyFileSync(new URL("../data/antipode.sqlite", import.meta.url), seed);
    const cf = fakeD1(join(tmp, "remote.sqlite"));
    cf.db.exec(readFileSync("migrations/0008_live.sql", "utf8"));
    cf.db.prepare("INSERT INTO live_answers VALUES (?, 'list', ?, ?, ?)").run("k", "2026-12-14T10:00:00.000Z", "2026-12-14T11:00:00.000Z", JSON.stringify(answer()));
    const calendar = { req: { op: "calendar", from: ["/m/0rh6k"], adults: 1 }, days: [{ out: "2027-05-08", back: "2027-05-16", price: 701, from: null }] };
    cf.db.prepare("INSERT INTO live_answers VALUES (?, 'calendar', ?, ?, ?)").run("c", "2026-12-14T09:00:00.000Z", "2026-12-15T09:00:00.000Z", JSON.stringify(calendar));
    const logs: string[] = [];
    await buildEdge({ rest: cf.rest, outDir: join(tmp, "api"), workDir: join(tmp, "work"), seedPath: seed, now: () => now, log: (l) => logs.push(l) });
    expect(logs).toContain("live answers: 2 kept, 2 fares filed, metro_has_bwi yes"); // BWI's $701 is the metro calendar's price
    expect((cf.db.prepare("SELECT value FROM edge_state WHERE key = 'metro_has_bwi'").get() as { value: string }).value).toBe("yes");
    expect((cf.db.prepare("SELECT COUNT(*) n FROM fares WHERE source = 'live'").get() as { n: number }).n).toBe(2);
    expect((cf.db.prepare("SELECT COUNT(*) n FROM live_answers").get() as { n: number }).n).toBe(2);
  }, 120_000);
});

describe("the BWI proof (Audit 4, 3.4)", () => {
  const cal = (price: number, from = "/m/0rh6k") => row("calendar", { req: { op: "calendar", from: [from], adults: 1 }, days: [{ out: "2027-05-08", back: "2027-05-16", price, from: null }] });
  const list = (bwi: number, iad: number, checkedAt = "2026-12-14T10:00:00.000Z") => row("list", { req, flights: [
    { price: bwi, legs: [leg("BWI", "LIS", "2027-05-08T07:00")] }, { price: iad, legs: [leg("IAD", "LIS", "2027-05-08T22:15")] },
  ] }, checkedAt);
  it("yes when the metro calendar shows BWI's price, no when it shows the cheapest DCA or IAD one, else nothing", () => {
    expect(bwiProof([cal(450), list(450, 500)])).toBe("yes");
    expect(bwiProof([cal(500), list(450, 500)])).toBe("no");
    expect(bwiProof([cal(480), list(450, 500)])).toBeNull();
    expect(bwiProof([cal(500), list(520, 500)])).toBeNull(); // BWI isn't cheapest: proves nothing
    expect(bwiProof([cal(450, "BWI"), list(450, 500)])).toBeNull(); // a one-airport calendar says nothing about the metro
    expect(bwiProof([list(450, 500)])).toBeNull();
  });
});

describe("the build's own budget (C38)", () => {
  it("takes its slots on D1 as 'build': 5 in any 24 hours, and taps still go", async () => {
    const cf = fakeD1(join(mkdtempSync(join(tmpdir(), "build-budget-")), "d1.sqlite"));
    cf.db.exec(readFileSync("migrations/0008_live.sql", "utf8"));
    const got = await Promise.all(Array.from({ length: 8 }, (_, i) => reserveForBuild(cf.rest, `sweep${i}`, 1, now)));
    expect([got.filter(Boolean).length, await buildLeft(cf.rest, now)]).toEqual([5, 0]);
    await settleForBuild(cf.rest, got.find(Boolean)!, 0);
    expect(await buildLeft(cf.rest, now)).toBe(1);
    expect((cf.db.prepare("SELECT DISTINCT who FROM live_spend").all() as { who: string }[]).map((r) => r.who)).toEqual(["build"]);
  });
});
