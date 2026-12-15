// Days-off planner: federal holidays, vacation-day counting, ranking, holiday picks, loading and markup.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FLAGS } from "../../../src/flags";
import type { GridFile } from "../date-grid";
import { createDaysOff, daysOffFor, federalHolidays, holidayPicks, holidaysBetween, loadGridFiles, pickTrips, tripsFromGrids } from "./index";
import { daysOffHtml, listTitle, tripRowHtml, type OffModel } from "./view";
import { perDayOff, type OffTrip } from "./model";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const noWork = { leaveAfterWork: false };

describe("federal holidays", () => {
  it("2027 matches OPM's list", () => {
    expect(federalHolidays(2027).map((h) => `${h.day} ${h.name}`)).toEqual([
      "2027-01-01 New Year's Day",
      "2027-01-18 MLK Day",
      "2027-02-15 Presidents' Day",
      "2027-05-31 Memorial Day",
      "2027-06-18 Juneteenth", // Sat Jun 19 -> Fri
      "2027-07-05 Independence Day", // Sun Jul 4 -> Mon
      "2027-09-06 Labor Day",
      "2027-10-11 Columbus Day",
      "2027-11-11 Veterans Day",
      "2027-11-25 Thanksgiving",
      "2027-12-24 Christmas", // Sat Dec 25 -> Fri
      "2027-12-31 New Year's Day", // Sat Jan 1 2028 -> Fri Dec 31 2027
    ]);
  });

  it("2026 and 2028 edge cases", () => {
    const y26 = federalHolidays(2026).map((h) => h.day);
    expect(y26).toContain("2026-07-03"); // Sat Jul 4 -> Fri
    expect(y26).toContain("2026-11-26"); // Thanksgiving
    const y28 = federalHolidays(2028).map((h) => h.day);
    expect(y28).not.toContain("2027-12-31");
    expect(y28[0]).toBe("2028-01-17"); // no New Year's day off in 2028 itself
    expect(y28).toContain("2028-05-29");
  });

  it("holidaysBetween spans years", () => {
    const m = holidaysBetween("2026-12-20", "2027-01-20");
    expect([...m.keys()]).toEqual(["2026-12-25", "2027-01-01", "2027-01-18"]);
  });
});

describe("days off", () => {
  const h = holidaysBetween("2026-12-01", "2027-12-31");
  it("counts weekdays away, holidays and weekends free", () => {
    expect(daysOffFor("2027-01-08", "2027-01-10", h, noWork).off).toBe(1); // Fri–Sun
    expect(daysOffFor("2027-01-09", "2027-01-10", h, noWork).off).toBe(0); // Sat–Sun
    expect(daysOffFor("2027-02-13", "2027-02-15", h, noWork)).toEqual({ off: 0, names: ["Presidents' Day"] }); // Sat–Mon holiday
    expect(daysOffFor("2027-01-04", "2027-01-15", h, noWork).off).toBe(10);
    expect(daysOffFor("2026-12-23", "2027-01-03", h, noWork)).toEqual({ off: 6, names: ["Christmas", "New Year's Day"] });
  });
  it("leaving after work doesn't count the departure day", () => {
    expect(daysOffFor("2027-01-08", "2027-01-10", h, { leaveAfterWork: true }).off).toBe(0);
    expect(daysOffFor("2027-01-07", "2027-01-11", h, { leaveAfterWork: true }).off).toBe(2); // Thu eve – Mon
    expect(daysOffFor("2027-01-09", "2027-01-11", h, { leaveAfterWork: true }).off).toBe(1); // Sat – Mon
  });
});

const file = (cc: string, cells: GridFile["cells"], names: Record<string, string> = {}): GridFile => ({ generatedAt: "", country: cc, cells, names });
const FILES: GridFile[] = [
  file("PT", [
    ["2027-02-12", "2027-02-15", 520, "2026-12-10", "LIS", "IAD"], // Fri–Mon over Presidents' Day: 1 day off
    ["2027-02-12", "2027-02-15", 499, "2026-12-11", "LIS", "IAD"], // same pair cheaper
    ["2027-03-01", "2027-03-12", 380, "2026-12-10", "OPO", "IAD"], // 10 days off
    ["2026-12-01", "2026-12-04", 100, "2026-11-01", "LIS", "IAD"], // in the past
    ["2027-04-01", "2027-03-30", 100, "2026-12-10", "LIS", "IAD"], // return before depart
  ], { LIS: "Lisbon", OPO: "Porto" }),
  file("MX", [
    ["2027-01-15", "2027-01-18", 300, "2026-12-12", "CUN", "DCA", [["DCA", "CUN", "2027-01-15", 150], ["CUN", "DCA", "2027-01-18", 150]]], // MLK, 1 day
    ["2027-01-09", "2027-01-10", 240, "2026-12-12", "CUN", "DCA"], // Sat–Sun, 0
  ], { CUN: "Cancún" }),
];

describe("ranking", () => {
  const trips = tripsFromGrids(FILES, "2026-12-14", noWork);
  it("keeps future, valid, cheapest-per-pair trips with nights and days off", () => {
    expect(trips.length).toBe(4);
    const lis = trips.find((t) => t.dest === "LIS")!;
    expect(lis).toMatchObject({ price: 499, nights: 3, daysOff: 1, holidays: ["Presidents' Day"], destName: "Lisbon", twoTickets: false });
    expect(trips.find((t) => t.depart === "2027-01-15")).toMatchObject({ twoTickets: true, daysOff: 1, holidays: ["MLK Day"] });
  });
  it("best per country under the cap", () => {
    expect(pickTrips(trips, 0, "cheapest").map((t) => `${t.cc} ${t.price}`)).toEqual(["MX 240"]);
    expect(pickTrips(trips, 2, "cheapest").map((t) => `${t.cc} ${t.price}`)).toEqual(["MX 240", "PT 499"]);
    expect(pickTrips(trips, null, "cheapest").map((t) => `${t.cc} ${t.price}`)).toEqual(["MX 240", "PT 380"]);
    const v = pickTrips(trips, null, "value");
    for (let i = 1; i < v.length; i++) expect(perDayOff(v[i - 1])).toBeGreaterThanOrEqual(perDayOff(v[i]));
    expect(pickTrips(trips, null, "soonest").map((t) => t.depart)).toEqual(["2027-01-09", "2027-02-12"]);
  });
  it("holiday long weekends pick the cheapest 3+ night trip spanning each holiday", () => {
    expect(holidayPicks(trips, "2026-12-14", 2).map((p) => `${p.name} ${p.trip.cc} ${p.trip.price}`)).toEqual(["MLK Day MX 300", "Presidents' Day PT 499"]);
    expect(holidayPicks(trips, "2026-12-14", 0)).toEqual([]);
  });
});

describe("loading", () => {
  const fake = (status: Record<string, number>): typeof fetch =>
    (async (url: string) => {
      const cc = /grid\/(\w+)\.json/.exec(url)![1];
      const code = status[cc] ?? 200;
      return { ok: code === 200, status: code, json: async () => FILES.find((f) => f.country === cc) ?? { cells: [] } } as Response;
    }) as unknown as typeof fetch;

  it("skips missing files and reports progress", async () => {
    const seen: number[] = [];
    const got = await loadGridFiles(["PT", "MX", "ZZ"], fake({ ZZ: 404 }), (n) => seen.push(n));
    expect(got.map((f) => f.country).sort()).toEqual(["MX", "PT"]);
    expect(seen.sort()).toEqual([1, 2, 3]);
  });

  it("fails on a server error", async () => {
    await expect(loadGridFiles(["PT", "MX"], fake({ MX: 500 }), () => {})).rejects.toThrow();
  });

  it("planner loads, ranks, remembers choices and opens a trip", async () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const opened: string[] = [];
    let renders = 0;
    const p = createDaysOff({ countries: () => ["PT", "MX"], fixtures: () => false, storage, render: () => renders++, openTrip: (cc, d, r) => opened.push(`${cc} ${d} ${r}`), fetchImpl: fake({}), today: () => "2026-12-14" });
    p.show();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(p.model.status).toBe("ready");
    expect(p.model.cap).toBe(2);
    expect(p.model.list.map((t) => t.cc)).toEqual(["MX", "PT"]);
    const el = (data: Record<string, string>) => ({ dataset: data }) as unknown as HTMLElement;
    expect(p.onAction(el({ action: "do-cap", cap: "any" }))).toBe(true);
    expect(p.model.list.map((t) => t.price)).toEqual([240, 380]);
    p.onAction(el({ action: "do-sort", sort: "value" }));
    expect(JSON.parse(store.get("antipode.daysoff.v1")!)).toEqual({ cap: null, sort: "value", leaveAfterWork: false });
    p.onAction(el({ action: "do-trip", cc: "PT", d: "2027-03-01", r: "2027-03-12" }));
    expect(opened).toEqual(["PT 2027-03-01 2027-03-12"]);
    expect(p.open).toBe(true); // closing the country comes back to the planner
    expect(p.onAction(el({ action: "open" }))).toBe(false);
    expect(renders).toBeGreaterThan(2);
    const again = createDaysOff({ countries: () => [], fixtures: () => false, storage, render: () => {}, openTrip: () => {} });
    expect(again.model).toMatchObject({ cap: null, sort: "value" });
  });

  it("says so with sample data", () => {
    const p = createDaysOff({ countries: () => ["PT"], fixtures: () => true, storage: null, render: () => {}, openTrip: () => {} });
    p.show();
    expect(text(p.html())).toContain("Not available with sample data");
  });
});

describe("markup", () => {
  const trips = tripsFromGrids(FILES, "2026-12-14", noWork);
  const model = (over: Partial<OffModel> = {}): OffModel => ({
    open: true,
    status: "ready",
    loaded: 2,
    total: 2,
    trips,
    list: pickTrips(trips, 2, "cheapest"),
    picks: holidayPicks(trips, "2026-12-14", 2),
    cap: 2,
    sort: "cheapest",
    leaveAfterWork: false,
    showAll: false,
    ...over,
  });

  it("rows show days off, dates, nights, 2 tickets and the price", () => {
    const t = trips.find((x) => x.twoTickets)!;
    const row = text(tripRowHtml(t));
    expect(row).toContain("1 day off");
    expect(row).toContain("Fri–Mon Jan 15–18 · 3 nights · 2 tickets · MLK Day");
    expect(row).toContain("Cancún, Mexico");
    expect(row).toContain("$300");
    expect(tripRowHtml(t)).toContain('data-action="do-trip" data-cc="MX" data-d="2027-01-15" data-r="2027-01-18"');
  });

  it("sheet has the chips, the holiday list and the per-country list", () => {
    const html = daysOffHtml(model());
    const t = text(html);
    expect(t).toContain("Fewest days off");
    expect(t).toContain("Holiday long weekends");
    expect(t).toContain("MLK Day Mon Jan 18");
    expect(t).toContain("Best trip per country, up to 2 days off");
    expect(html).toMatch(/class="do-chip on" data-action="do-cap" data-cap="2"/);
    expect(html).toMatch(/class="do-chip on" data-action="do-sort" data-sort="cheapest"/);
    expect(t).not.toMatch(/estimate|approx/i);
  });

  it("empty and loading states", () => {
    expect(text(daysOffHtml(model({ list: [], picks: [], cap: 0 })))).toContain("No stored trip fits in a weekend or holiday");
    expect(text(daysOffHtml(model({ status: "loading", loaded: 40, total: 101 })))).toContain("40 of 101 countries");
    expect(listTitle(null)).toBe("Best trip per country");
    expect(listTitle(1)).toBe("Best trip per country, up to 1 day off");
  });

  it("is on by default", () => {
    expect(FLAGS.daysOff).toBe(true);
  });
});

const gridDir = join(__dirname, "../../../public/api/grid");
describe.skipIf(!existsSync(gridDir))("[snapshot] days off on the real snapshot", () => {
  const files: GridFile[] = readdirSync(gridDir).map((f) => JSON.parse(readFileSync(join(gridDir, f), "utf8")));
  const trips: OffTrip[] = tripsFromGrids(files, "2026-12-14", noWork);
  it("every listed trip is a stored cell with a whole trip from DC", () => {
    expect(trips.length).toBeGreaterThan(100);
    for (const t of trips) {
      expect(t.price).toBeGreaterThan(0);
      expect(["IAD", "DCA", "BWI", "WAS"]).toContain(t.origin);
      expect(t.nights).toBeGreaterThan(0);
    }
    const list = pickTrips(trips, null, "cheapest");
    expect(list.length).toBeGreaterThan(50);
    console.log(`[days off] ${trips.length} trips; ≤2 days off: ${pickTrips(trips, 2, "cheapest").length} countries; ≤0: ${pickTrips(trips, 0, "cheapest").length}; holiday picks: ${holidayPicks(trips, "2026-12-14", 2).map((p) => `${p.name} ${p.trip.destName} $${p.trip.price} ${p.trip.depart}–${p.trip.return} (${p.trip.daysOff})`).join("; ")}`);
  });
});
