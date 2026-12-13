import { describe, it, expect } from "vitest";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { upsertFares, loadFares, addToLedger, getLedger, saveRoutes, loadRoutes, setCursor, getCursor } from "../src/db";
import type { Fare, RouteState } from "../src/types";

const fare = (over: Partial<Fare> = {}): Fare => ({
  originCity: "WAS", destCity: "LON", departDate: "2027-01-10", returnDate: null, airline: "BA", stops: 0, market: "us",
  priceUsd: 400, foundAt: "2026-12-10T00:00:00Z", pulledAt: "2026-12-12T00:00:00Z", source: "out_seed", ...over,
});

describe("D1 schema + data access (node:sqlite)", () => {
  it("migration applies and the fare key includes market; one-way stored as '' and read back as null", async () => {
    const db = sqliteD1();
    await upsertFares(db, [fare(), fare({ market: "gb", priceUsd: 380 })]);
    const rows = await loadFares(db, "2026-12-01", "2026-01-01");
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.returnDate === null)).toBe(true);
    expect(new Set(rows.map((r) => r.market))).toEqual(new Set(["us", "gb"]));
    expect(db.raw.prepare("SELECT return_date FROM fares LIMIT 1").get()).toEqual({ return_date: "" });
  });

  it("upsert keeps the newer observation and ignores an older one", async () => {
    const db = sqliteD1();
    await upsertFares(db, [fare({ priceUsd: 400, foundAt: "2026-12-10T00:00:00Z" })]);
    await upsertFares(db, [fare({ priceUsd: 350, foundAt: "2026-12-11T00:00:00Z" })]);
    await upsertFares(db, [fare({ priceUsd: 999, foundAt: "2026-12-01T00:00:00Z" })]);
    const rows = await loadFares(db, "2026-12-01", "2026-01-01");
    expect(rows.map((r) => r.priceUsd)).toEqual([350]);
  });

  it("loadFares filters out past departures and old observations", async () => {
    const db = sqliteD1();
    await upsertFares(db, [fare({ departDate: "2026-11-01" }), fare({ destCity: "PAR", foundAt: "2026-10-01T00:00:00Z" }), fare({ destCity: "ROM" })]);
    const rows = await loadFares(db, "2026-12-12", "2026-11-12");
    expect(rows.map((r) => r.destCity)).toEqual(["ROM"]);
  });

  it("call ledger accumulates per day; route state and cursor round-trip", async () => {
    const db = sqliteD1();
    await addToLedger(db, "2026-12-12", 40, 0, "x");
    await addToLedger(db, "2026-12-12", 12, 3, "x");
    expect(await getLedger(db, "2026-12-12")).toEqual({ day: "2026-12-12", scheduled: 52, reserve: 3 });
    expect(await getLedger(db, "2026-12-13")).toEqual({ day: "2026-12-13", scheduled: 0, reserve: 0 });
    const r: RouteState = { key: "route:LON:WAS", kind: "in_route", origin: "LON", destination: "WAS", market: "us", value: 2, lastPulled: Date.UTC(2026, 11, 12), emptyStreak: 1, nextDue: Date.UTC(2026, 11, 19), volatility: 1.5, lastMinPrice: 389, pulls: 3 };
    await saveRoutes(db, [r]);
    expect(await loadRoutes(db)).toEqual([r]);
    await setCursor(db, "2026-12-12", ["a", "b"], 1);
    expect(await getCursor(db, "2026-12-12")).toEqual({ queue: ["a", "b"], cursor: 1 });
  });
});
