import { describe, expect, it } from "vitest";
import { fixtureLookup } from "./fixtures";
import { blocking, parseSentence, statusText, takeDate, toSpec, tripLabel, writeSentence, type Parsed } from "./parse";

const TODAY = "2026-12-13";
const places = fixtureLookup();
const parse = (s: string) => parseSentence(s, places, TODAY);
/** Comparable shape of the chips (no raw text, which changes when the sentence is rewritten). */
const shape = (p: Parsed) => ({
  travelers: p.travelers,
  chips: p.chips.map(({ raw: _raw, ...c }) => ({ ...c, place: c.place?.ref })),
});

const CASES = {
  hawaii: "Hawaii ~Jun 14 ±2 for a week → 7 days exploring Japan or nearby → home",
  vegas: "Vegas wedding May 2",
  texas: "Austin wedding Oct 10 ±2, 2 travelers",
};

describe("parseSentence: the three acceptance sentences", () => {
  it("case 1: Hawaii anchor, then a week-long explore, then home", () => {
    const p = parse(CASES.hawaii);
    expect(p.chips.map((c) => c.kind)).toEqual(["anchor", "explore", "home"]);
    const [a, e] = p.chips;
    expect(a).toMatchObject({ state: "ok", date: "2027-06-14", flex: 2, stay: { min: 6, max: 8 } });
    expect(a.place?.ref).toEqual({ kind: "group", id: "hawaii" });
    expect(a.place?.codes).toEqual(["HNL", "OGG", "KOA", "LIH"]);
    expect(e).toMatchObject({ state: "ok", stay: { min: 7, max: 7 } });
    expect(e.place?.ref).toEqual({ kind: "region", id: "japan-or-nearby" });
    expect(e.place?.choices?.[0]).toEqual({ code: "TYO", label: "Tokyo", group: "Japan" });
    expect(e.place?.choices?.find((c) => c.code === "SEL")?.group).toBe("Nearby");
    expect(statusText(p)).toBe("2 stops · ends in DC");
  });

  it("case 2: Vegas wedding defaults to arrive a day early, leave the day after, ±3", () => {
    const p = parse(CASES.vegas);
    expect(p.chips.map((c) => c.kind)).toEqual(["event", "home"]);
    expect(p.chips[0]).toMatchObject({ state: "ok", date: "2027-05-02", flex: 3, arriveDaysBefore: 1, leaveDaysAfter: 1 });
    expect(p.chips[0].place?.ref).toEqual({ kind: "group", id: "las" });
  });

  it("case 3: Central Texas wedding with ±2 and two travelers; HOU is optional and listed last", () => {
    const p = parse(CASES.texas);
    expect(p.travelers).toBe(2);
    expect(p.chips[0]).toMatchObject({ kind: "event", state: "ok", date: "2027-10-10", flex: 2 });
    expect(p.chips[0].place?.codes).toEqual(["AUS", "SAT", "DFW", "HOU"]);
    expect(p.chips[0].place?.optional).toEqual(["HOU"]);
  });

  it.each(Object.entries(CASES))("round-trips %s through writeSentence", (_name, sentence) => {
    const p = parse(sentence);
    const written = writeSentence(p, TODAY);
    expect(shape(parse(written))).toEqual(shape(p));
    expect(writeSentence(parse(written), TODAY)).toBe(written);
  });

  it("writes the canonical sentence", () => {
    expect(writeSentence(parse(CASES.hawaii), TODAY)).toBe("Hawaii ~Jun 14 ±2 for a week → 7 days exploring Japan or nearby → home");
    expect(writeSentence(parse("vegas wedding on may 2nd"), TODAY)).toBe("Las Vegas wedding May 2 → home");
    expect(writeSentence(parse(CASES.texas), TODAY)).toBe("2 travelers: Central Texas wedding Oct 10 ±2 → home");
  });

  it("accepts 'then' as a separator and other date forms", () => {
    const p = parse("hawaii june 14th +-2 for 6-8 days then explore japan or nearby for 5 days then home");
    expect(p.chips.map((c) => c.state)).toEqual(["ok", "ok", "ok"]);
    expect(p.chips[0]).toMatchObject({ date: "2027-06-14", flex: 2, stay: { min: 6, max: 8 } });
    expect(p.chips[1].stay).toEqual({ min: 5, max: 5 });
    expect(parse("LAS 5/1 for 3 days").chips[0]).toMatchObject({ state: "ok", date: "2027-05-01", place: { ref: { kind: "cities", cities: ["LAS"] } } });
  });
});

describe("parseSentence: nothing is guessed silently", () => {
  it("keeps text it can't read visible as an error chip", () => {
    const p = parse("Hawaii ~Jun 14 for a week → something nice → home");
    expect(p.chips.map((c) => c.kind)).toEqual(["anchor", "unparsed", "home"]);
    expect(p.unparsed).toEqual(["something nice"]);
    expect(p.chips[1]).toMatchObject({ state: "error", problem: "Couldn't read “something nice”" });
    expect(blocking(p)).toBe(p.chips[1]);
    expect(writeSentence(p, TODAY)).toContain("something nice");
  });

  it("an unreadable date names the words and asks for a date", () => {
    const c = parse("Hawaii blarg for a week").chips[0];
    expect(c).toMatchObject({ kind: "anchor", state: "error", problem: "Couldn't read “blarg”. Pick a date", fix: "date" });
    expect(c.place?.label).toBe("Hawaii");
  });

  it("an unknown place asks for a place", () => {
    expect(parse("Atlantis Jun 14 for a week").chips[0]).toMatchObject({ state: "error", problem: "Couldn't find “Atlantis”. Pick a place", fix: "place" });
  });

  it("an anchor without a stay length defaults to a week, shown on the chip", () => {
    // A missing stay used to block Search; a week is the common case and the chip shows it, so it's one tap to change.
    expect(parse("Hawaii Jun 14").chips[0]).toMatchObject({ state: "ok", stay: { min: 6, max: 8 } });
  });

  it("a name with two meanings is ambiguous with both choices", () => {
    const c = parse("Portland Jun 14 for 4 days").chips[0];
    expect(c.state).toBe("ambiguous");
    expect(c.choices?.map((x) => x.label)).toEqual(["Oregon · PDX", "Maine · PWM"]);
  });

  it("flags dates out of order", () => {
    const p = parse("Hawaii Jun 14 for a week → Vegas wedding May 2");
    expect(p.chips[1]).toMatchObject({ state: "error", problem: "That's before the last stop" });
  });

  it("an impossible date is an error, not the nearest real day", () => {
    expect(takeDate("Feb 30", TODAY)).toMatchObject({ found: true, date: null });
    expect(parse("Hawaii Feb 30 for a week").chips[0]).toMatchObject({ state: "error", fix: "date" });
  });

  it("a date earlier in the year means next year", () => {
    expect(takeDate("Dec 1", TODAY).date).toBe("2027-12-01");
    expect(takeDate("Dec 20", TODAY).date).toBe("2026-12-20");
  });

  it("empty text gives no chips", () => {
    expect(parse("   ").chips).toEqual([]);
  });
});

describe("toSpec", () => {
  it("builds the TripSpec from chips, with off tokens as excludeCodes and optional ones included", () => {
    const p = parse(CASES.texas);
    p.chips[0].off.push("SAT");
    p.chips[0].on.push("HOU");
    const spec = toSpec(p, CASES.texas, ["IAD"], TODAY, "0123456789abcdef")!;
    expect(spec).toEqual({
      version: 1,
      id: "0123456789abcdef",
      label: "Central Texas wedding",
      sentence: CASES.texas,
      travelers: 2,
      segments: [{ kind: "event", place: { kind: "group", id: "central-texas" }, eventDate: "2027-10-10", arriveDaysBefore: 1, leaveDaysAfter: 1, flexDays: 2 }],
      includeOptional: ["HOU"],
      excludeCodes: ["IAD", "SAT"],
      watch: true,
      createdOn: TODAY,
    });
  });

  it("is null while any chip blocks Search", () => {
    expect(toSpec(parse("Hawaii blarg for a week"), "x", [], TODAY)).toBeNull();
  });

  it("labels multi-stop trips with 'then'", () => {
    expect(tripLabel(parse(CASES.hawaii))).toBe("Hawaii then Japan or nearby");
  });
});

describe("travelers vs stay length", () => {
  it("'for two weeks' is a stay, not two travelers", () => {
    const p = parse("Hawaii in March for two weeks");
    expect(p.travelers).toBe(1);
    expect(p.chips[0]).toMatchObject({ kind: "anchor", state: "ok", stay: { min: 13, max: 15 } });
  });
  it("'for two nights' and 'for two to three days' are stays too", () => {
    expect(parse("Hawaii in March for two nights")).toMatchObject({ travelers: 1, chips: [{ state: "ok", stay: { min: 2, max: 2 } }, { kind: "home" }] });
    expect(parse("Hawaii in March for two to three days")).toMatchObject({ travelers: 1, chips: [{ state: "ok", stay: { min: 2, max: 3 } }, { kind: "home" }] });
  });
  it("'for two' on its own still means two travelers", () => {
    const p = parse("Hawaii in March for two");
    expect(p.travelers).toBe(2);
    expect(p.chips[0]).toMatchObject({ kind: "anchor", state: "ok" });
  });
});
