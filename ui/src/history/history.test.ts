import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyFlagParam, FLAGS } from "../../../src/flags";
import { createGeo } from "../../../src/geo";
import {
  buildHistoryFiles,
  hasEnoughHistory,
  mergedKey,
  mergeHome,
  pricePercentile,
  routeObs,
  type HistoryFile,
  type Obs,
} from "../../../src/price-history";
import { fareRouteKey, historyModel, sparkline, toneFor } from "./model";
import { priceHistoryHtml } from "./view";

const days = (prices: number[], start = "2026-11-01", step = 1): Obs[] =>
  prices.map((price, i) => ({ day: new Date(Date.parse(`${start}T00:00:00Z`) + i * step * 86_400_000).toISOString().slice(0, 10), price }));

describe("price history export (src/price-history.ts)", () => {
  it("merges WAS and BWI into DC, keeping the cheaper price per day", () => {
    expect(mergedKey("WAS-LIS-rt")).toBe("DC-LIS-rt");
    expect(mergedKey("LIS-BWI-ow")).toBe("LIS-DC-ow");
    expect(mergedKey("BUE-SCL-ow")).toBe("BUE-SCL-ow");
    const m = mergeHome(
      new Map([
        ["WAS-LIS-rt", [{ day: "2026-12-01", price: 450 }, { day: "2026-12-02", price: 400 }]],
        ["BWI-LIS-rt", [{ day: "2026-12-01", price: 430 }, { day: "2026-12-03", price: 470 }]],
      ]),
    );
    expect(m.get("DC-LIS-rt")).toEqual([
      { day: "2026-12-01", price: 430 },
      { day: "2026-12-02", price: 400 },
      { day: "2026-12-03", price: 470 },
    ]);
  });

  it("writes one file per non-domestic country, day offsets round-trip, legs between two countries in both", () => {
    const geo = createGeo();
    const files = buildHistoryFiles(
      new Map([
        ["WAS-LIS-rt", [{ day: "2026-12-01", price: 450.4 }, { day: "2026-12-05", price: 400 }]],
        ["LIS-MAD-ow", [{ day: "2026-12-03", price: 60 }]],
        ["WAS-MIA-ow", [{ day: "2026-12-03", price: 90 }]], // domestic: no file
      ]),
      geo,
      Date.parse("2026-12-13T06:00:00Z"),
    );
    expect([...files.keys()].sort()).toEqual(["history/ES.json", "history/PT.json"]);
    const pt = files.get("history/PT.json")!;
    expect(pt.start).toBe("2026-12-01");
    expect(pt.routes["DC-LIS-rt"]).toEqual([[0, 450], [4, 400]]);
    expect(routeObs(pt, "DC-LIS-rt")).toEqual([{ day: "2026-12-01", price: 450 }, { day: "2026-12-05", price: 400 }]);
    expect(files.get("history/ES.json")!.routes["LIS-MAD-ow"]).toEqual([[0, 60]]);
  });

  it("percentile needs >= 5 days spanning >= 14 days", () => {
    expect(hasEnoughHistory(days([1, 2, 3, 4]))).toBe(false);
    expect(hasEnoughHistory(days([1, 2, 3, 4, 5]))).toBe(false); // 5 days but only 4 days apart
    expect(hasEnoughHistory(days([1, 2, 3, 4, 5], "2026-11-01", 4))).toBe(true); // 16 days
    expect(pricePercentile(400, days([500, 500, 500, 500]))).toBeUndefined();
  });

  it("percentile = share of days dearer than the price, ties count half", () => {
    const obs = days([500, 480, 460, 440, 420, 400, 380, 360, 340, 320], "2026-11-01", 2);
    expect(pricePercentile(300, obs)).toBe(100);
    expect(pricePercentile(600, obs)).toBe(0);
    expect(pricePercentile(400, obs)).toBe(55); // 5 dearer + half of 1 tie, of 10
  });
});

describe("price history on the card (ui/src/history)", () => {
  const file: HistoryFile = { generatedAt: "x", start: "2026-11-01", routes: { "DC-LIS-rt": days([500, 480, 460, 440, 420, 400, 380, 360], "2026-11-01", 2).map((o, i) => [i * 2, o.price]) } };
  const fare = { originAirport: "IAD", destCity: "LIS", oneWay: false, price: 350 };

  it("keys a fare from any DC airport to the merged DC route", () => {
    expect(fareRouteKey(fare)).toBe("DC-LIS-rt");
    expect(fareRouteKey({ ...fare, originAirport: "BWI", oneWay: true })).toBe("DC-LIS-ow");
  });

  it("rates the price when there is enough history, not under a date filter", () => {
    const m = historyModel(file, fare)!;
    expect(m.percentile).toBe(100);
    expect(m.tone).toBe("low");
    expect(priceHistoryHtml(m)).toContain("Cheaper than 100% of 8 days seen since Nov 1");
    expect(priceHistoryHtml(m)).toContain("<svg");
    const dated = historyModel(file, fare, true)!;
    expect(dated.percentile).toBeUndefined();
    expect(dated.reason).toBe("dated");
    expect(priceHistoryHtml(dated)).toContain("Clear the dates");
  });

  it("shows no rating with too little history, and nothing for an unknown route", () => {
    const short: HistoryFile = { generatedAt: "x", start: "2026-12-13", routes: { "DC-LIS-rt": [[0, 427]] } };
    const m = historyModel(short, fare)!;
    expect(m.percentile).toBeUndefined();
    expect(m.reason).toBe("too-little");
    const html = priceHistoryHtml(m);
    expect(html).not.toContain("<svg"); // one day: no line to draw
    expect(html).toContain("1 day seen since Dec 13");
    expect(html).toContain("A rating needs 5 days of prices over 14+ days");
    expect(historyModel(short, { ...fare, destCity: "OPO" })).toBeNull();
    expect(historyModel(null, fare)).toBeNull();
    expect(priceHistoryHtml(null)).toBe("");
  });

  it("shows nothing next to an estimated price", () => {
    expect(historyModel(file, { ...fare, estimate: true })).toBeNull();
  });

  it("tones and sparkline geometry", () => {
    expect([toneFor(80), toneFor(79), toneFor(40), toneFor(39)]).toEqual(["low", "usual", "usual", "high"]);
    const s = sparkline(days([400, 500]), 450, 100, 20, 0)!;
    expect(s.d).toBe("M0 20L100 0");
    expect(s.priceY).toBe(10);
    expect(sparkline(days([400]), 400, 100, 20)).toBeNull();
    // a missing day breaks the line rather than drawing a guessed price across it
    const gap = sparkline([{ day: "2026-11-01", price: 400 }, { day: "2026-11-02", price: 500 }, { day: "2026-11-05", price: 400 }], 450, 40, 20, 0)!;
    expect(gap.d).toBe("M0 20L10 0M40 20");
  });

  it("rates only single round-trip tickets: no history next to 2 tickets or a one-way", () => {
    const file = { start: "2026-11-01", routes: { "DC-LIS-rt": [[0, 400]], "DC-LIS-ow": [[0, 200]] } } as unknown as HistoryFile;
    const base = { originAirport: "IAD", destCity: "LIS", oneWay: false, price: 350 };
    expect(historyModel(file, base)).not.toBeNull();
    expect(historyModel(file, { ...base, oneWay: true })).toBeNull();
    expect(historyModel(file, { ...base, trip: { kind: "two-one-ways", pieces: [], googleFlightsUrl: "" } })).toBeNull();
  });

  it("the flag is off by default and ?flags=+priceHistory turns it on", () => {
    expect(FLAGS.priceHistory).toBe(false);
    const f = { priceHistory: false, other: true };
    applyFlagParam("+priceHistory,-other,nope", f);
    expect(f).toEqual({ priceHistory: true, other: false });
  });
});

const HISTORY_DIR = new URL("../../../public/api/history/", import.meta.url);
describe.skipIf(!existsSync(HISTORY_DIR))("[snapshot] price history on the committed snapshot (public/api/history)", () => {
  const dir = HISTORY_DIR;
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
  it("every file parses, has DC routes keyed like the card expects, and stays small", () => {
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const text = readFileSync(new URL(f, dir), "utf8");
      expect(text.length).toBeLessThan(64 * 1024);
      const doc = JSON.parse(text) as HistoryFile;
      expect(doc.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const [k, rows] of Object.entries(doc.routes)) {
        expect(k).toMatch(/^[A-Z]{2,3}-[A-Z]{2,3}-(rt|ow)$/);
        expect(rows.length).toBeGreaterThan(0);
      }
    }
    const pt = JSON.parse(readFileSync(new URL("PT.json", dir), "utf8")) as HistoryFile;
    expect(pt.routes["DC-LIS-rt"]).toBeTruthy();
  });
});
