// Trip builder UI: chips, results sheet, flex grid, saved trips, flag. Fares come from fixtures.ts, which
// are real rows from data/antipode.sqlite; nothing here may render an estimate or an unpriced trip.
import { describe, expect, it } from "vitest";
import { FLAGS, tripEntry } from "../views";
import { builderHtml, chipHtml, editSheetHtml, toggleCode, toggleHome } from "./chips";
import { CITY_NAMES, COUNTRY_LABEL, fixtureLookup, HAWAII_FILE, HAWAII_RESULT, HAWAII_SPEC, VEGAS_FILE, VEGAS_RESULT, VEGAS_SPEC } from "./fixtures";
import { parseSentence, toSpec } from "./parse";
import { alertLine, changeSinceSaved, detailHtml, fileUrl, orderTrips, rememberTrip, savedRefs, saveUrl, sparkSvg, statusOf, stepAlert, tripJson, tripsListHtml, type IdStore } from "./saved";
import {
  diffLabel,
  driveText,
  gridHtml,
  gridWindow,
  heatOf,
  resultsHtml,
  savingsNote,
  signed,
  subLine,
  timelineHtml,
  waitingBody,
  waitingStatus,
  type ResultsModel,
} from "./view";
import type { FlexGrid, Itinerary } from "../../../src/tripbuilder/types";

const TODAY = "2026-12-13";
const name = (c: string) => CITY_NAMES[c] ?? c;
const country = (cc: string) => COUNTRY_LABEL[cc] ?? cc;
const BANNED = /estimate|verified|unverified|guaranteed|best price|deal alert|check live ·/i;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const model = (over: Partial<ResultsModel> = {}): ResultsModel => ({
  spec: VEGAS_SPEC,
  state: "ready",
  result: VEGAS_RESULT,
  chosenKey: null,
  saved: "no",
  whyOpen: false,
  name,
  country,
  ...over,
});

class MemStore implements IdStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe("flag", () => {
  it("is on by default and shows Plan a trip and Trips", () => {
    expect(FLAGS.tripBuilder).toBe(true);
    expect(tripEntry()).toContain("Plan a trip");
    expect(tripEntry()).toContain('data-action="saved-trips"');
  });
  it("hides every entry point when off", () => {
    FLAGS.tripBuilder = false;
    try {
      expect(tripEntry()).toBe("");
    } finally {
      FLAGS.tripBuilder = true;
    }
  });
});

describe("chips", () => {
  const p = parseSentence("Austin wedding Oct 10 ±2 → home", fixtureLookup(), TODAY);
  it("draws airport tokens with the optional member off", () => {
    const html = chipHtml(p.chips[0], 0);
    expect(html).toContain('data-code="AUS"');
    expect(html).toMatch(/class="tb-tok"[^>]*data-code="HOU"[^>]*aria-pressed="false"/);
    expect(text(html)).toContain("Arrive by Oct 9 · leave Oct 11+");
  });
  it("keeps the last token on", () => {
    const c = parseSentence("Vegas wedding May 2", fixtureLookup(), TODAY).chips[0];
    expect(toggleCode(c, "LAS")).toBe(false);
  });
  it("toggles a token and writes excludeCodes", () => {
    const q = parseSentence("Austin wedding Oct 10 ±2", fixtureLookup(), TODAY);
    expect(toggleCode(q.chips[0], "SAT")).toBe(true);
    expect(toSpec(q, "x", [], TODAY, "0123456789abcdef")?.excludeCodes).toContain("SAT");
  });
  it("never switches off the last home airport", () => {
    expect(toggleHome([], "IAD")).toEqual(["IAD"]);
    expect(toggleHome(["IAD", "BWI"], "DCA")).toBeNull();
    expect(toggleHome(["IAD"], "IAD")).toEqual([]);
  });
  it("builder blocks Search while a chip is in error and says so on the chip", () => {
    const bad = parseSentence("Hawaii blarg for a week", fixtureLookup(), TODAY);
    const html = builderHtml({ sentence: "Hawaii blarg for a week", parsed: bad, homeOff: [], editing: -1, searching: false, offline: false });
    expect(html).toMatch(/data-tb="search" aria-disabled="true"/);
    expect(text(html)).toContain("Pick a date");
  });
  it("edit sheet has flexibility, stay and travelers steppers", () => {
    const h = parseSentence("Hawaii ~Jun 14 ±2 for a week", fixtureLookup(), TODAY);
    const html = editSheetHtml(h, 0);
    expect(html).toContain('data-field="flex"');
    expect(html).toContain('data-field="stayMin"');
    expect(html).toContain('data-field="travelers"');
    expect(text(html)).toContain("0 to 7 days");
  });
});

describe("copy helpers", () => {
  it("signed uses a true minus", () => {
    expect(signed(58)).toBe("+$58");
    expect(signed(-12)).toBe("−$12");
  });
  it("drive time rounds to 5 minutes like the engine", () => {
    expect(driveText(1.3)).toBe("1h 20m");
    expect(driveText(3)).toBe("3h");
    expect(driveText(0.74)).toBe("45m");
  });
  it("savings note is the canonical copy and hides under $100 net", () => {
    expect(savingsNote({ dir: "from", alt: "SAT", preferred: "AUS", netUsd: 212, extraDriveHours: 1.33 })).toBe(
      "Fly from SAT instead of AUS · save $212 after 1h 20m drive",
    );
    expect(savingsNote({ dir: "from", alt: "DFW", preferred: "AUS", netUsd: 0, extraDriveHours: 3 })).toBeNull();
    expect(savingsNote({ dir: "from", alt: "DFW", preferred: "AUS", netUsd: 99, extraDriveHours: 3 })).toBeNull();
  });
});

describe("results sheet", () => {
  it("shows the real total with no tag, one ticket row, and the footer", () => {
    const html = resultsHtml(model());
    const t = text(html);
    expect(t).toContain("Las Vegas");
    expect(t).toContain("$442");
    expect(t).toContain("May 1–4 · 1 ticket");
    expect(t).toContain("DCA ⇄ LAS");
    expect((html.match(/class="tb-ticket"/g) ?? []).length).toBe(1);
    expect(t).toContain("Why this pick");
    expect(t).toContain("DCA round trip beats BWI by $117");
    expect(t).toContain("Fares seen Dec 13. Check live before you book.");
    expect(html).toMatch(/Aviasales ↗|Google Flights ↗/); // C57: `Check live` is the in-app check; the ticket opens the site
    expect(t).not.toMatch(BANNED);
  });
  it("lists the alternative by what differs, with a signed delta", () => {
    const t = text(resultsHtml(model()));
    expect(t).toContain("From BWI instead of DCA");
    expect(t).toContain("+$117");
  });
  it("Save sits in the sticky bar next to the total, then reads Saved · watching from tonight", () => {
    expect(resultsHtml(model())).toMatch(/tb-savebar.*\$442.*Save trip/s);
    expect(text(resultsHtml(model({ saved: "pending" })))).toContain("Saved · watching from tonight");
    expect(text(resultsHtml(model({ saved: "watching" })))).toContain("Watching");
  });
  it("shows no trip and no price when nothing prices complete", () => {
    const html = resultsHtml(model({ spec: HAWAII_SPEC, result: HAWAII_RESULT }));
    const t = text(html);
    expect(t).toContain("No complete trip from real fares yet");
    expect(t).toContain("Save it and it's priced as soon as one shows up.");
    expect(html).not.toMatch(/\$\d/);
    expect(html).not.toContain("tb-ticket");
    expect(t).toContain("Save trip");
    expect(waitingBody(HAWAII_RESULT, name)).toMatch(/^Antipode hasn't seen a real fare for .+ → Osaka yet\. Save it and it's priced as soon as one shows up\.$/);
    expect(waitingStatus(HAWAII_RESULT)).toBe("Waiting for a real fare on HNL → OSA");
  });
  it("swapping to an alternative re-labels the why line against the pick", () => {
    const alt = VEGAS_RESULT.alternatives[0];
    const t = text(resultsHtml(model({ chosenKey: alt.key })));
    expect(t).toContain("$559");
    expect(t).toContain("From BWI instead of DCA: +$117 vs the pick");
    expect(t).toContain("From DCA instead of BWI");
    expect(t).toContain("−$117");
  });
  it("multiplies by travelers and says so", () => {
    const two = { ...VEGAS_SPEC, travelers: 2 };
    expect(subLine(VEGAS_RESULT.best!, 2)).toBe("May 1–4 · 1 ticket · 2 travelers");
    expect(text(timelineHtml(VEGAS_RESULT.best!, 2, name))).toContain("$884");
    expect(text(resultsHtml(model({ spec: two })))).toContain("2 travelers");
  });
  it("two one-way tickets read as 2 tickets with a separate-booking note", () => {
    const b = VEGAS_RESULT.best!;
    const ow: Itinerary = {
      ...b,
      key: "ow-pair",
      tickets: [
        { kind: "one-way", legs: [0], priceUsd: 200 },
        { kind: "one-way", legs: [1], priceUsd: 210 },
      ],
      legs: [
        { ...b.legs[0], ticket: 0, priceUsd: 200, fare: { ...b.legs[0].fare, return: null, priceUsd: 200 } },
        { ...b.legs[1], ticket: 1, priceUsd: 210, fare: { ...b.legs[1].fare, from: "LAS", to: "WAS", fromAirport: "LAS", toAirport: "DCA", return: null, priceUsd: 210 } },
      ],
      totalUsd: 410,
      ticketCount: 2,
    };
    const t = text(resultsHtml(model({ result: { ...VEGAS_RESULT, best: ow, alternatives: [] } })));
    expect(t).toContain("May 1–4 · 2 tickets");
    expect(t).toContain("DCA → LAS");
    expect(t).toContain("LAS → DCA");
    expect(t).toContain("booked separately");
  });
  it("loading shows no price", () => {
    const html = resultsHtml(model({ state: "loading", result: null }));
    expect(html).not.toMatch(/\$\d/);
  });
  it("an error with no result offers Retry", () => {
    expect(text(resultsHtml(model({ state: "error", result: null, error: "Trip pricing isn't connected yet" })))).toContain("Retry");
  });
  it("diffLabel names a different stop", () => {
    const b = VEGAS_RESULT.best!;
    const other = { ...b, legs: b.legs.map((l, i) => (i === 0 ? { ...l, to: "SEL" } : { ...l, from: "SEL" })) };
    expect(diffLabel(b, other, name)).toBe("Seoul instead of Las Vegas");
  });
});

describe("flex grid", () => {
  const g = VEGAS_RESULT.grid!;
  it("rows are departure dates, columns are nights", () => {
    const html = gridHtml({ grid: g, pickKey: VEGAS_RESULT.best!.key, usable: new Set([VEGAS_RESULT.best!.key]), preview: null, pickTotal: 442, travelers: 1 });
    const t = text(html);
    expect(t).toContain("Departure date × nights in Las Vegas");
    expect(t).toContain("Apr 28");
    expect(t).toContain("3 nights");
    expect((html.match(/tb-cell blank/g) ?? []).length).toBe(19);
    expect(html).toMatch(/tb-cell cheapest pick"[^>]*data-out="2027-05-01" data-n="3"/);
    expect(t).toContain("Cheapest");
    expect(t).toContain("Your pick");
    expect(t).not.toContain("Total for");
    expect(t).not.toMatch(BANNED);
  });
  it("says the total is for the party when travelers > 1", () => {
    expect(text(gridHtml({ grid: g, pickKey: null, usable: new Set(), preview: null, pickTotal: null, travelers: 2 }))).toContain("Total for 2 travelers");
  });
  it("heat follows Design's steps", () => {
    expect(heatOf(442, 442)).toBe("cheapest");
    expect(heatOf(480, 442)).toBe("h1");
    expect(heatOf(540, 442)).toBe("h2");
    expect(heatOf(640, 442)).toBe("h3");
    expect(heatOf(700, 442)).toBe("h4");
    expect(heatOf(null, 442)).toBe("blank");
  });
  it("shows at most 5 night columns, centred on the pick", () => {
    const wide: FlexGrid = { outDates: ["2027-05-01"], nights: [1, 2, 3, 4, 5, 6, 7, 8], stayOf: "in Japan", cells: [[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ out: "2027-05-01", nights: n, totalUsd: n === 7 ? 900 : null, key: n === 7 ? "k" : undefined }))] };
    expect(gridWindow(wide, "k")).toEqual([3, 4, 5, 6, 7]);
  });
  it("an empty grid says so instead of inventing cells", () => {
    const empty: FlexGrid = { ...g, cells: g.cells.map((r) => r.map((c) => ({ ...c, totalUsd: null, key: undefined }))) };
    expect(text(gridHtml({ grid: empty, pickKey: null, usable: new Set(), preview: null, pickTotal: null, travelers: 1 }))).toContain("Not enough fares for those dates yet");
  });
  it("a tapped cell shows its total and the delta vs the pick", () => {
    const t = text(gridHtml({ grid: g, pickKey: "x", usable: new Set([VEGAS_RESULT.best!.key]), preview: { out: "2027-05-01", nights: 3 }, pickTotal: 500, travelers: 1 }));
    expect(t).toContain("May 1 · 3 nights");
    expect(t).toContain("−$58 vs your pick");
    expect(t).toContain("Use this");
  });
});

describe("saved trips", () => {
  it("save opens GitHub's new-file page with the spec as trips/<id>.json", () => {
    const url = new URL(saveUrl(VEGAS_SPEC));
    expect(url.origin + url.pathname).toBe("https://github.com/chasewallace/fare-globe/new/main");
    expect(url.searchParams.get("filename")).toBe("trips/5eb1a0c4d2f3e6a7.json");
    expect(JSON.parse(url.searchParams.get("value")!)).toEqual(VEGAS_SPEC);
    expect(saveUrl(VEGAS_SPEC)).not.toMatch(/token|secret/i);
    expect(() => saveUrl({ ...VEGAS_SPEC, id: "../x" })).toThrow();
    expect(fileUrl("5eb1a0c4d2f3e6a7", "delete")).toBe("https://github.com/chasewallace/fare-globe/delete/main/trips/5eb1a0c4d2f3e6a7.json");
    expect(tripJson(VEGAS_SPEC).endsWith("\n")).toBe(true);
  });
  it("keeps only ids and labels in local storage", () => {
    const s = new MemStore();
    rememberTrip({ id: VEGAS_SPEC.id, savedOn: TODAY, label: "Las Vegas wedding" }, s);
    rememberTrip({ id: VEGAS_SPEC.id, savedOn: TODAY, label: "Las Vegas wedding" }, s);
    expect(savedRefs(s)).toHaveLength(1);
    expect([...s.m.values()].join("")).not.toContain("442");
  });
  it("alert line defaults to baseline − min(10%, $75) and steps by $25", () => {
    const at = (b: number) => alertLine({ watch: { ...VEGAS_FILE.watch, baselineUsd: b } });
    expect(at(300)).toBe(270);
    expect(at(750)).toBe(675);
    expect(at(3000)).toBe(2925);
    expect(alertLine({ watch: { ...VEGAS_FILE.watch, alertBelowUsd: 400 } })).toBe(400);
    expect(alertLine(HAWAII_FILE)).toBeNull();
    expect(stepAlert(398, -1, 442)).toBe(375);
    expect(stepAlert(398, 1, 442)).toBe(400);
    expect(stepAlert(425, 1, 442)).toBe(425);
  });
  it("status chips: watching, waiting for a real fare, pending, paused, below the line", () => {
    expect(statusOf(VEGAS_FILE).text).toBe("Watching");
    expect(statusOf(HAWAII_FILE).text).toBe("Waiting for a real fare on HNL → OSA");
    expect(statusOf(null).text).toBe("Saved · watching from tonight");
    expect(statusOf({ ...VEGAS_FILE, spec: { ...VEGAS_SPEC, watch: false } }).text).toBe("Paused");
    expect(statusOf({ ...VEGAS_FILE, watch: { ...VEGAS_FILE.watch, alertBelowUsd: 450 } }).text).toBe("Below $450");
  });
  it("list orders below-the-line first and never prices a waiting trip", () => {
    const items = [
      { ref: { id: HAWAII_SPEC.id, savedOn: TODAY, label: HAWAII_SPEC.label }, file: HAWAII_FILE },
      { ref: { id: VEGAS_SPEC.id, savedOn: TODAY, label: VEGAS_SPEC.label }, file: VEGAS_FILE },
    ];
    expect(orderTrips(items)[0].ref.id).toBe(VEGAS_SPEC.id);
    const html = tripsListHtml(items);
    const t = text(html);
    expect(t).toContain("Waiting for a real fare on HNL → OSA");
    expect(t).not.toMatch(BANNED);
    expect(changeSinceSaved(VEGAS_FILE)).toBe("");
  });
  it("detail offers the alert line, ntfy, and GitHub for pause and delete", () => {
    const t = text(detailHtml({ file: VEGAS_FILE, ref: { id: VEGAS_SPEC.id, savedOn: TODAY, label: "" }, draftAlert: null, copied: false }));
    expect(t).toContain("Alert below $398");
    expect(t).toContain("Pause on GitHub");
    expect(t).toContain("Delete on GitHub");
    expect(t).toContain("ntfy");
    expect(t).toContain("Collecting prices");
    expect(t).not.toMatch(/alerts off|notifications/i);
    const edited = text(detailHtml({ file: VEGAS_FILE, ref: { id: VEGAS_SPEC.id, savedOn: TODAY, label: "" }, draftAlert: 375, copied: false }));
    expect(edited).toContain("Copy JSON");
    expect(edited).toContain("Edit on GitHub");
  });
  it("sparkline draws a line only with 2+ real points", () => {
    expect(sparkSvg([442])).not.toContain("<path");
    expect(sparkSvg([442, null, 430])).toContain("<path");
  });
});
