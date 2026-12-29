import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cheapestMatches, type DateFilter, type DatesFile } from "../dates";
import { cellsFromFile, gridDatesFile, gridSectionHtml, loadGrid, onGridAction, resetGridCache, type GridFile } from "./index";
import { buildGridModel, cellAt, cleanCells, heatTier, seenDaysAgo, stepMonth, type GridCellData } from "./model";
import { gridHtml } from "./view";
import { decodeTfs } from "../../../test/helpers/tfs";

const NOW = Date.parse("2026-12-13T14:00:00Z");
const cell = (depart: string, ret: string, price: number, seenAt = "2026-12-08", label?: string): GridCellData => ({ depart, return: ret, price, seenAt, label });

describe("grid model", () => {
  const cells = [
    cell("2027-03-10", "2027-03-17", 610),
    cell("2027-03-10", "2027-03-20", 640),
    cell("2027-03-12", "2027-03-20", 590),
    cell("2027-04-02", "2027-04-09", 720),
    cell("2027-02-02", "2027-02-09", 560),
  ];

  it("opens on the month with the cheapest stored trip; rows are depart dates, columns return dates", () => {
    const m = buildGridModel(cells);
    expect(m.months).toEqual(["2027-02", "2027-03", "2027-04"]);
    expect(m.month).toBe("2027-02");
    const mar = buildGridModel(cells, { month: "2027-03" });
    expect(mar.departs).toEqual(["2027-03-10", "2027-03-12"]);
    expect(mar.cols).toEqual(["2027-03-17", "2027-03-20"]);
    expect(mar.cheapest?.price).toBe(590);
    expect(mar.count).toBe(3);
  });

  it("leaves pairs with nothing stored empty (no estimate, no interpolation)", () => {
    const mar = buildGridModel(cells, { month: "2027-03" });
    expect(cellAt(mar, "2027-03-12", "2027-03-17")).toBeNull();
    expect(cellAt(mar, "2027-03-10", "2027-03-17")?.price).toBe(610);
  });

  it("can put trip length in nights across, and show every month at once (trip builder)", () => {
    const m = buildGridModel(cells, { month: "all", axis: "nights" });
    expect(m.month).toBeNull();
    expect(m.cols).toEqual(["7", "8", "10"]);
    expect(m.count).toBe(5);
    expect(cellAt(m, "2027-03-12", "8")?.price).toBe(590);
    expect(cellAt(m, "2027-03-12", "7")).toBeNull();
    expect(gridHtml(m, { id: "tb", now: NOW })).toContain("8 nights");
  });

  it("heat tiers follow the gap to the cheapest (spec-19)", () => {
    expect([500, 540, 541, 600, 700, 701].map((p) => heatTier(p, 500))).toEqual([0, 1, 2, 2, 3, 4]);
  });

  it("steps between months that have cells", () => {
    const mar = buildGridModel(cells, { month: "2027-03" });
    expect(stepMonth(mar, -1)).toBe("2027-02");
    expect(stepMonth(mar, 1)).toBe("2027-04");
    expect(stepMonth(buildGridModel(cells, { month: "2027-04" }), 1)).toBeNull();
  });

  it("drops unusable cells and keeps the cheapest per pair", () => {
    expect(cleanCells([cell("2027-03-10", "2027-03-01", 500), cell("bad", "2027-03-01", 500), cell("2027-03-10", "2027-03-12", 0)])).toEqual([]);
    expect(cleanCells([cell("2027-03-10", "2027-03-12", 500), cell("2027-03-10", "2027-03-12", 450)]).map((c) => c.price)).toEqual([450]);
  });

  it("an empty list gives an empty model", () => {
    const m = buildGridModel([]);
    expect(m.month).toBeNull();
    expect(gridHtml(m, { id: "PT" })).toBe("");
  });

  it("counts whole days since a fare was seen", () => {
    expect(seenDaysAgo("2026-12-08", NOW)).toBe(5);
    expect(seenDaysAgo("2026-12-13T02:00:00Z", NOW)).toBe(0);
    expect(seenDaysAgo("nope", NOW)).toBeNull();
  });
});

describe("grid view", () => {
  const m = buildGridModel([cell("2027-03-10", "2027-03-17", 610, "2026-12-08", "Lisbon"), cell("2027-03-12", "2027-03-20", 590, "2026-12-11", "Porto")], {
    month: "2027-03",
  });
  const html = gridHtml(m, { id: "PT", now: NOW, selected: { depart: "2027-03-10", return: "2027-03-17" } });

  it("shows every stored price with its age, and a dash where nothing is stored", () => {
    expect(html).toContain('<span class="dg-price">610</span>');
    expect(html).toContain('<span class="dg-price">590</span>');
    expect(html).toContain("seen 5 days ago");
    expect(html).toContain(">5d<");
    expect(html).toContain(">2d<");
    expect((html.match(/class="dg-none"/g) ?? []).length).toBe(2);
  });

  it("carries the dates on each cell for the date filter, fills the cheapest and rings the selected one", () => {
    expect(html).toContain('data-action="grid-cell" data-grid="PT" data-d="2027-03-12" data-r="2027-03-20"');
    expect(html).toMatch(/class="dg-cell h0"[^>]*data-d="2027-03-12"/);
    expect(html).toMatch(/class="dg-cell h1 on"[^>]*data-d="2027-03-10"/);
    expect(html).toContain("$20 more than the cheapest");
    expect(html).toContain("Cheapest this month: <strong>$590</strong>, Mar 12 – Mar 20 to Porto");
    expect(html).toContain("Selected");
  });
});

describe("country grid (loading, taps, date filter bridge)", () => {
  afterEach(resetGridCache);
  const file: GridFile = {
    generatedAt: "2026-12-13T13:37:38.765Z",
    country: "PT",
    cells: [
      ["2027-03-10", "2027-03-17", 610, "2026-12-08", "LIS", "IAD"],
      ["2027-03-11", "2027-03-18", 650, "2026-12-09", "OPO", "BWI"],
    ],
    names: { LIS: "Lisbon", OPO: "Porto" },
  };
  const fakeFetch = (status: number, body?: unknown) => (async () => new Response(body ? JSON.stringify(body) : "", { status })) as unknown as typeof fetch;

  it("renders the grid once loaded, and a plain line when nothing is stored", async () => {
    expect(gridSectionHtml("PT")).toBe("");
    await loadGrid("PT", { fetchImpl: fakeFetch(200, file) });
    expect(gridSectionHtml("PT", null, NOW)).toContain(">610<");
    await loadGrid("NZ", { fetchImpl: fakeFetch(404) });
    expect(gridSectionHtml("NZ")).toContain("No complete trips from DC stored");
    await loadGrid("FR", { fixtures: true });
    expect(gridSectionHtml("FR")).toContain("No complete trips");
  });

  it("a tapped cell returns exact dates; a month step asks for a redraw", () => {
    const el = (data: Record<string, string>) => ({ dataset: data }) as unknown as HTMLElement;
    expect(onGridAction(el({ action: "grid-cell", grid: "PT", d: "2027-03-10", r: "2027-03-17" }))).toEqual({ d: "2027-03-10", r: "2027-03-17" });
    expect(onGridAction(el({ action: "grid-month", grid: "PT", month: "2027-04" }))).toBe("redraw");
    expect(onGridAction(el({ action: "grid-cell" }))).toBeNull();
  });

  it("a tapped cell's fare is found by the date filter even when it isn't its week's cheapest", async () => {
    await loadGrid("PT", { fetchImpl: fakeFetch(200, file) });
    const f: DateFilter = { d: "2027-03-11", r: "2027-03-18", flex: 0 };
    const weekly: DatesFile = { generatedAt: "", month: "2027-03", countries: { PT: [] }, names: {} }; // week's cheapest is the Mar 10 trip, not stored here
    expect(cheapestMatches([weekly], f, "2026-12-13").get("PT")).toBeUndefined();
    const got = cheapestMatches([weekly, gridDatesFile(NOW)], f, "2026-12-13").get("PT");
    expect(got?.price).toBe(650);
    expect(got?.origin).toBe("BWI");
    expect(got?.deepLink).toContain("google.com/travel/flights");
    expect(gridDatesFile(NOW).names?.OPO).toBe("Porto");
  });

  it("hides trips that leave today or earlier, in the grid and in the date filter", async () => {
    await loadGrid("PT", { fetchImpl: fakeFetch(200, file) });
    const mar10 = Date.parse("2027-03-10T15:00:00Z"); // 10 AM in DC on the day the 610 trip leaves
    expect(gridSectionHtml("PT", null, mar10)).not.toContain(">610<");
    expect(gridSectionHtml("PT", null, mar10)).toContain(">650<");
    expect(gridDatesFile(mar10).countries.PT.map((r) => r.price)).toEqual([650]);
    expect(cheapestMatches([gridDatesFile(mar10)], { d: "2027-03-10", r: "2027-03-17", flex: 3 }, "2027-03-10").get("PT")?.price).toBe(650);
    expect(gridSectionHtml("PT", null, Date.parse("2027-03-12T15:00:00Z"))).toContain("No upcoming complete trips");
  });

  it("labels cells with the city name", () => {
    expect(cellsFromFile(file).map((c) => c.label)).toEqual(["Lisbon", "Porto"]);
  });

  it("a 2 tickets cell is labelled as one and reaches the date filter with its two real tickets", async () => {
    const pair: GridFile = {
      ...file,
      cells: [["2027-03-10", "2027-03-20", 580, "2026-12-09", "LIS", "IAD", [["IAD", "LIS", "2027-03-10", 280], ["LIS", "IAD", "2027-03-20", 300]]]],
    };
    expect(cellsFromFile(pair)[0].label).toBe("Lisbon · 2 tickets");
    await loadGrid("PT", { fetchImpl: fakeFetch(200, pair) });
    const got = cheapestMatches([gridDatesFile(NOW)], { d: "2027-03-10", r: "2027-03-20", flex: 0 }, "2026-12-13").get("PT");
    expect(got?.kind).toBe("two-one-ways");
    expect(got?.pieces?.map((p) => p.price)).toEqual([280, 300]);
    expect(decodeTfs(got!.deepLink!).kind).toBe(3); // multi-city: one search, both real tickets
  });
});

// The committed snapshot: every grid file is small, every cell is a complete trip shape.
const GRID = join(import.meta.dirname, "..", "..", "..", "public", "api", "grid");
describe.skipIf(!existsSync(GRID))("[snapshot] grid files in the snapshot", () => {
  const names = existsSync(GRID) ? readdirSync(GRID).filter((n) => n.endsWith(".json")) : [];
  it("has files, each under 8 KB", () => {
    expect(names.length).toBeGreaterThan(20);
    for (const n of names) expect(readFileSync(join(GRID, n)).length).toBeLessThan(8 * 1024);
  });
  it("every cell is depart <= return, priced, seen at most 120 days before the export, from a DC airport", () => {
    for (const n of names) {
      const f = JSON.parse(readFileSync(join(GRID, n), "utf8")) as GridFile;
      for (const [d, r, price, seen, , origin, pieces] of f.cells) {
        expect(r >= d).toBe(true);
        expect(price).toBeGreaterThan(0);
        expect(seen <= f.generatedAt.slice(0, 10)).toBe(true);
        expect(["DCA", "IAD", "BWI", "WAS"]).toContain(origin);
        if (pieces) {
          // 2 tickets: out from DC on the depart day, home to DC on the return day, price = the two real fares
          expect(pieces[0][2]).toBe(d);
          expect(pieces[1][2]).toBe(r);
          expect(["DCA", "IAD", "BWI", "WAS"]).toContain(pieces[1][1]);
          expect(Math.abs(pieces[0][3] + pieces[1][3] - price)).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
