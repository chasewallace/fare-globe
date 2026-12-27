import { describe, expect, it } from "vitest";
import { amtrakUrl, byTrainHtml, hasTrains, orByTrainHtml, railCode, railKey, STATIONS, TRAIN_STATES, trainLinks, trainListHtml } from "./trains";

describe("By train (Audit 4, 2.5; C149, C151, C152)", () => {
  it("builds the link Amtrak's own fare buttons use (Appendix B)", () =>
    expect(amtrakUrl("WAS", "NYP", "2027-02-07")).toBe("https://www.amtrak.com/tickets/departure.html?service_date=%5B%222027-02-07%22%5D&from_ticketing_stop_time_id=%5B%22WAS%22%5D&to_ticketing_stop_time_id=%5B%22NYP%22%5D"));
  it("gives no link for a flight code, a bad date or the same place", () => {
    for (const [from, to, day] of [["DCA", "NYP", "2027-02-07"], ["WAS", "WAS", "2027-02-07"], ["WAS", "NYP", "Feb 7"], ["WAS", "X&y=1", "2027-02-07"]]) expect(amtrakUrl(from, to, day)).toBeNull();
  });
  it("a round trip is two links, and home is its own", () => {
    const l = trainLinks("PHL", "2027-02-19", "2027-02-21");
    expect(l.out).toContain("%5B%22WAS%22%5D&to_ticketing_stop_time_id=%5B%22PHL%22%5D");
    expect(l.home).toContain("from_ticketing_stop_time_id=%5B%22PHL%22%5D&to_ticketing_stop_time_id=%5B%22WAS%22%5D");
  });
  it("stations are rail: keys, never bare flight codes", () => {
    expect([railKey("WAS"), railCode("rail:BAL"), railCode("BAL"), railCode("rail:bal")]).toEqual(["rail:WAS", "BAL", null, null]);
    const html = byTrainHtml("MD", "2027-02-07", null);
    expect(html).toContain('data-rail="rail:BAL"');
    expect(html).not.toMatch(/data-(cc|dest|code)=/);
  });
  it("cards for the ten states only, one line per station, with the date, and `Pick a date` without one", () => {
    expect(TRAIN_STATES.every(hasTrains)).toBe(true);
    expect([hasTrains("FL"), hasTrains("DC"), hasTrains(null)]).toEqual([false, false, false]);
    expect(byTrainHtml("FL", "2027-02-07", null)).toBe("");
    const ny = byTrainHtml("NY", "2027-02-07", "2027-02-15");
    expect(ny).toContain("Union Station → New York Penn");
    expect(ny).toContain("Sun, Feb 7");
    expect(ny).toContain("Mon, Feb 15, home");
    expect(ny.match(/Amtrak ↗/g)).toHaveLength(2);
    expect(ny).toContain("Amtrak's recent fares from Washington ↗");
    expect(ny).toContain('class="train-badge">Train<');
    expect(byTrainHtml("PA", null, null).match(/Pick a date/g)).toHaveLength(STATIONS.filter((s) => s.state === "PA").length);
  });
  it("never a price on a train row", () => {
    const all = TRAIN_STATES.map((st) => byTrainHtml(st, "2027-02-07", "2027-02-10")).join("") + trainListHtml((s) => s, "2027-02-07", null) + orByTrainHtml("Washington", "Boston", "2027-02-07");
    expect(all).not.toMatch(/\$\s?\d/);
  });
  it("Or by train in the Trip Builder, for DC to a station city", () => {
    expect(orByTrainHtml("Washington", "New York", "2027-02-07")).toContain("Union Station → New York");
    expect(orByTrainHtml("Boston", "Washington", "2027-02-10")).toContain("from_ticketing_stop_time_id=%5B%22BOS%22%5D");
    expect(orByTrainHtml("Washington", "Lisbon", "2027-02-07")).toBe("");
    expect(orByTrainHtml("Washington", "Boston", null)).toContain("Pick a date");
  });
});
