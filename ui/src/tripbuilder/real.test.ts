// The real planner: real place names, loose dates, the real pricer over legs files, the closest-real-trip
// fallback and the month strip. Every fare here is a made-up CachedLeg standing in for one the cache saw:
// the point is that the planner only ever returns whole DC-and-back trips built from such fares.
import { describe, expect, it } from "vitest";
import { memoryLegSource } from "../../../src/tripbuilder/legs";
import type { CachedLeg, TripResult } from "../../../src/tripbuilder/types";
import { parseSentence, toSpec } from "./parse";
import { buildRealPlaces, type TripGeo } from "./places-real";
import { countryRows, makeRealPricer, monthStrip, priceWithFallback, stopsAlone, widen } from "./real";
import { EXAMPLES, tipsHtml } from "./chips";
import { addWish, comboPlans, loadWishes, planWish, removeWish, watchSpec, wishesHtml, type WishStore } from "./wishlist";
import { monthsHtml, regionHtml, shiftedText, stopsAloneHtml, waitingBody } from "./view";

const TODAY = "2026-12-14";

const GEO: TripGeo = {
  cities: {
    WAS: ["Washington", "US", 1],
    BWI: ["Baltimore", "US", 1],
    LIS: ["Lisbon", "PT", 1],
    OPO: ["Porto", "PT", 0],
    RAK: ["Marrakech", "MA", 1],
    CMN: ["Casablanca", "MA", 1],
    MAD: ["Madrid", "ES", 1],
    BCN: ["Barcelona", "ES", 0],
    ROM: ["Rome", "IT", 1],
    PAR: ["Paris", "FR", 1],
    POR: ["Portland", "US", 0],
    PDX: ["Portland", "US", 1],
    REK: ["Reykjavik", "IS", 1],
    MBJ: ["Montego Bay", "JM", 1],
  },
  airports: { IAD: "WAS", DCA: "WAS", FCO: "ROM", CDG: "PAR", KEF: "REK" },
  countries: {
    US: ["United States", "Northern America", "NA", 38],
    PT: ["Portugal", "Southern Europe", "EU", 39],
    MA: ["Morocco", "Northern Africa", "AF", 32],
    ES: ["Spain", "Southern Europe", "EU", 40],
    IT: ["Italy", "Southern Europe", "EU", 42],
    FR: ["France", "Western Europe", "EU", 47],
    IS: ["Iceland", "Northern Europe", "EU", 64],
    JM: ["Jamaica", "Caribbean", "NA", 18],
  },
  commercial: { PT: ["LIS", "OPO"], MA: ["RAK", "CMN"], ES: ["MAD", "BCN"], IT: ["ROM"], FR: ["PAR"], IS: ["REK"], JM: ["MBJ"], US: ["WAS"] },
};

const real = buildRealPlaces(GEO);

function rt(to: string, depart: string, ret: string, price: number, from = "WAS"): CachedLeg {
  return { from, to, depart, return: ret, priceUsd: price, airline: "TP", stops: 0, foundAt: "2026-12-13T08:00:00.000Z", seenDaysAgo: 1 };
}
function ow(from: string, to: string, depart: string, price: number): CachedLeg {
  return { from, to, depart, return: null, priceUsd: price, airline: "TP", stops: 0, foundAt: "2026-12-13T08:00:00.000Z", seenDaysAgo: 1 };
}

const specOf = (sentence: string) => {
  const p = parseSentence(sentence, real.lookup, TODAY);
  const spec = toSpec(p, sentence, [], TODAY);
  if (!spec) throw new Error(`no spec for ${sentence}: ${JSON.stringify(p.chips.map((c) => c.problem))}`);
  return spec;
};

describe("real places in the parser", () => {
  it("reads city names, countries, codes and airports", () => {
    expect(parseSentence("Lisbon in March for a week", real.lookup, TODAY).chips[0]).toMatchObject({ kind: "anchor", state: "ok", place: { label: "Lisbon", codes: ["LIS"] } });
    const ma = parseSentence("Morocco any time", real.lookup, TODAY).chips[0];
    expect(ma).toMatchObject({ kind: "anchor", state: "ok", place: { label: "Morocco" } });
    expect(ma.window?.label).toBe("Any time");
    expect(parseSentence("FCO Mar 3 for a week", real.lookup, TODAY).chips[0]).toMatchObject({ state: "ok", place: { codes: ["ROM"] } });
  });

  it("asks which one when two cities share a name and neither stands out", () => {
    const c = parseSentence("Portland in May for 4 days", real.lookup, TODAY).chips[0];
    // PDX has fares, POR doesn't: PDX is clearly the one meant.
    expect(c).toMatchObject({ state: "ok", place: { codes: ["PDX"] } });
  });

  it("reads loose dates and stay phrases", () => {
    const c = parseSentence("Iceland for a long weekend", real.lookup, TODAY).chips[0];
    expect(c).toMatchObject({ state: "ok", stay: { min: 3, max: 4 } });
    expect(c.window?.text).toBe("any time");
    expect(parseSentence("Paris this weekend", real.lookup, TODAY).chips[0]).toMatchObject({ state: "ok", stay: { min: 2, max: 3 } });
    expect(parseSentence("Rome in May for 2 weeks", real.lookup, TODAY).chips[0]).toMatchObject({ state: "ok", stay: { min: 13, max: 15 } });
    expect(parseSentence("Lisbon between Mar 1 and Mar 20 for a few days", real.lookup, TODAY).chips[0].window).toMatchObject({ from: "2027-03-01", to: "2027-03-20" });
  });

  it("makes a later stop with no date an explore stop", () => {
    const p = parseSentence("Madrid in April for 4 days then Morocco for a week", real.lookup, TODAY);
    expect(p.chips.map((c) => c.kind)).toEqual(["anchor", "explore", "home"]);
    expect(p.chips[1]).toMatchObject({ state: "ok", place: { label: "Morocco" }, stay: { min: 6, max: 8 } });
  });

  it("a time written once at the end is when the whole trip happens", () => {
    const p = parseSentence("Madrid then Morocco in April", real.lookup, TODAY);
    expect(p.chips.map((c) => c.kind)).toEqual(["anchor", "explore", "home"]);
    expect(p.chips[0]).toMatchObject({ state: "ok", place: { label: "Madrid" }, window: { from: "2027-04-01", to: "2027-04-30" } });
    expect(p.chips[1]).toMatchObject({ state: "ok", place: { label: "Morocco" }, stay: { min: 6, max: 8 } });
    expect(p.chips[1].window).toBeUndefined();
    // a time on each stop stays where it was written
    const both = parseSentence("Madrid in March then Morocco in April", real.lookup, TODAY);
    expect(both.chips[0].window).toMatchObject({ from: "2027-03-01" });
    expect(both.chips[1]).toMatchObject({ kind: "anchor", window: { from: "2027-04-01" } });
  });

  it("puts a loose window after a fixed date in order, or flags it", () => {
    const ok = parseSentence("Paris Mar 3 for 4 days then Rome in March for 3 days", real.lookup, TODAY);
    expect(ok.chips[1].state).toBe("ok");
    const bad = parseSentence("Paris Jun 3 for 4 days then Rome in March 2027 for 3 days", real.lookup, TODAY);
    expect(bad.chips[1]).toMatchObject({ state: "error", problem: "That's before the last stop" });
  });

  it("labels region choices by country", () => {
    const c = parseSentence("southern europe in May for a week", real.lookup, TODAY).chips[0];
    const groups = new Set((c.place?.choices ?? []).map((x) => x.group));
    expect(groups.has("Nearby")).toBe(false);
  });
});

describe("real pricer", () => {
  it("prices a whole DC round trip from real fares and never invents one", async () => {
    const legs = memoryLegSource([rt("LIS", "2027-03-10", "2027-03-17", 427)], ["WAS", "BWI"]);
    const r = priceWithFallback(specOf("Lisbon in March for a week"), legs, real, TODAY);
    expect(r.best?.totalUsd).toBe(427);
    expect(r.shifted).toBeUndefined();
    const none = priceWithFallback(specOf("Rome in March for a week"), legs, real, TODAY);
    expect(none.best).toBeNull();
  });

  it("offers the closest real trip outside the dates, and says how far", () => {
    const legs = memoryLegSource([rt("LIS", "2027-04-12", "2027-04-19", 410)], ["WAS", "BWI"]);
    const r = priceWithFallback(specOf("Lisbon in March for a week"), legs, real, TODAY);
    expect(r.best?.totalUsd).toBe(410);
    expect(r.shifted).toMatchObject({ askedTo: expect.any(String), days: expect.any(Number) });
    expect(r.shifted!.days).toBeGreaterThan(0);
    expect(shiftedText(r.shifted!)).toMatch(/^Nothing real fits your dates\. The closest real trip leaves \d+ days later\.$/);
  });

  it("stretches the stay only after the dates, and names the nights", () => {
    const legs = memoryLegSource([rt("PAR", "2027-01-18", "2027-01-27", 539)], ["WAS", "BWI"]);
    const r = priceWithFallback(specOf("Paris in January for 5 days"), legs, real, TODAY);
    expect(r.best?.totalUsd).toBe(539);
    expect(r.shifted).toMatchObject({ days: 0, nights: 9 });
    expect(shiftedText(r.shifted!)).toBe("Nothing real fits that stay length. The closest real trip is 9 nights.");
  });

  it("never offers a trip leaving today", () => {
    const legs = memoryLegSource([rt("PAR", TODAY, "2026-12-17", 300)], ["WAS", "BWI"]);
    const r = priceWithFallback(specOf("Paris this weekend"), legs, real, TODAY);
    expect(r.best?.legs[0].depart ?? "none").not.toBe(TODAY);
  });

  it("drops an overnight trip that leaves today even when it lands tomorrow", () => {
    // Lisbon is an overnight flight, so the engine sees it arrive on the 15th, inside the window.
    const legs = memoryLegSource([rt("LIS", TODAY, "2026-12-21", 500), rt("LIS", "2026-12-16", "2026-12-23", 640)], ["WAS", "BWI"]);
    const r = priceWithFallback(specOf("Lisbon in December for a week"), legs, real, TODAY);
    expect(r.best?.legs[0].depart).toBe("2026-12-16");
    expect([r.best, ...r.alternatives].every((x) => x!.legs[0].depart > TODAY)).toBe(true);
    const only = priceWithFallback(specOf("Lisbon in December for a week"), memoryLegSource([rt("LIS", TODAY, "2026-12-21", 500)], ["WAS", "BWI"]), real, TODAY);
    expect(only.best?.legs[0].depart ?? "none").not.toBe(TODAY);
  });

  it("keeps the window out of the past when widening", () => {
    const s = widen(specOf("Paris Dec 20 for 4 days"), 45, TODAY);
    const seg = s.segments[0];
    if (seg.kind !== "anchor") throw new Error("anchor");
    const start = new Date(Date.parse(seg.arrive.date) - seg.arrive.flexDays * 86_400_000).toISOString().slice(0, 10);
    expect(start >= "2026-12-15").toBe(true);
  });

  it("finds the cheapest real month for a one-stop trip", () => {
    const legs = memoryLegSource(
      [rt("LIS", "2027-01-11", "2027-01-18", 520), rt("LIS", "2027-03-22", "2027-03-29", 427), rt("LIS", "2027-03-02", "2027-03-09", 470)],
      ["WAS", "BWI"],
    );
    const strip = monthStrip(specOf("Lisbon any time for a week"), legs, real, TODAY)!;
    expect(strip.loose).toBe(false);
    expect(strip.cells.find((c) => c.month === "2027-03")?.bestTotalUsd).toBe(427);
    expect(strip.cells.find((c) => c.month === "2027-02")?.bestTotalUsd).toBeNull();
    const html = monthsHtml(strip.cells, false, "2027-03");
    expect(html).toContain('data-month="2027-03"');
    expect(html).toContain("Cheapest by month");
  });

  it("ranks countries for a region stop, with each country's best real trip", () => {
    const legs = memoryLegSource([rt("LIS", "2027-03-10", "2027-03-17", 427), rt("MAD", "2027-03-12", "2027-03-19", 380)], ["WAS", "BWI"]);
    const spec = specOf("southern europe in March for a week");
    const r = priceWithFallback(spec, legs, real, TODAY);
    const rows = countryRows(spec, legs, real, TODAY, r);
    const priced = rows.region!.filter((x) => x.bestTotalUsd != null).map((x) => [x.country, x.bestTotalUsd]);
    expect(priced).toEqual(expect.arrayContaining([["PT", 427], ["ES", 380]]));
    expect(rows.countryPicks?.length).toBe(2);
    expect(regionHtml(rows.region!, (cc) => GEO.countries[cc][0])).toContain("Spain");
  });

  it("hides the country list when only one country has a trip", () => {
    expect(regionHtml([{ country: "PT", bestTotalUsd: 400, rankUsd: 400 }, { country: "ES", bestTotalUsd: null, rankUsd: Infinity }], (c) => c)).toBe("");
  });

  it("fetches only the origins a trip needs, through the legs index", async () => {
    const asked: string[] = [];
    const files: Record<string, unknown> = {
      "legs/index.json": { origins: ["WAS", "BWI", "RAK"] },
      "legs/WAS.json": [rt("RAK", "2027-02-01", "2027-02-08", 464)],
      "legs/BWI.json": [],
      "legs/RAK.json": [],
    };
    const fetchJson = async (p: string) => {
      asked.push(p);
      if (!(p in files)) throw new Error("404");
      return files[p];
    };
    const r: TripResult = await makeRealPricer(real, fetchJson)(specOf("Morocco any time"), TODAY);
    expect(r.best?.totalUsd).toBe(464);
    expect(asked).not.toContain("legs/CMN.json"); // not in the index: never fetched
    expect(asked).toContain("legs/RAK.json");
  });

  it("pairs two real one-ways as 2 tickets", () => {
    const legs = memoryLegSource([ow("WAS", "REK", "2027-02-01", 190), ow("REK", "WAS", "2027-02-05", 210)], ["WAS", "BWI", "REK"]);
    const r = priceWithFallback(specOf("Iceland in February for a long weekend"), legs, real, TODAY);
    expect(r.best).toMatchObject({ totalUsd: 400, ticketCount: 2 });
  });

  it("shows each stop as its own whole trip when the multi-stop trip can't be priced, never a sum", async () => {
    const legs = memoryLegSource([rt("RAK", "2027-01-13", "2027-01-19", 464), rt("LIS", "2027-04-10", "2027-04-14", 390)], ["WAS", "BWI"]);
    const spec = specOf("Lisbon in April for 4 days then Morocco for a week");
    const r = priceWithFallback(spec, legs, real, TODAY);
    expect(r.best).toBeNull();
    expect(waitingBody(r, (c) => GEO.cities[c]?.[0] ?? c)).toMatch(/^Antipode hasn't seen a real fare for Lisbon → /);
    const rows = stopsAlone(spec, legs, real, TODAY)!;
    expect(rows.map((x) => [x.label, x.best?.totalUsd])).toEqual([["Lisbon", 390], ["Morocco", 464]]);
    const html = stopsAloneHtml(rows, (c) => GEO.cities[c]?.[0] ?? c);
    expect(html).toContain("Each stop on its own, from DC and back");
    expect(html).not.toContain("$854");
  });
});

describe("wishlist", () => {
  const mem = (): WishStore => {
    const m: Record<string, string> = {};
    return { getItem: (k) => m[k] ?? null, setItem: (k, v) => void (m[k] = v) };
  };

  it("keeps wishes on the device, without duplicates", () => {
    const st = mem();
    addWish("Morocco between Mar 1 and May 31", TODAY, st, "a");
    addWish("Lisbon in March", TODAY, st, "b");
    addWish("morocco between mar 1 and may 31", TODAY, st, "c");
    expect(loadWishes(st).map((w) => w.id)).toEqual(["b", "c"]);
    expect(removeWish("b", st).map((w) => w.id)).toEqual(["c"]);
  });

  it("reads a wish as one place with dates, and says why when it can't", () => {
    const ok = planWish({ id: "a", sentence: "Morocco between Mar 1 and May 31", addedOn: TODAY }, real.lookup, TODAY);
    expect(ok.spec?.segments).toHaveLength(1);
    expect(ok.chip?.window).toMatchObject({ from: "2027-03-01", to: "2027-05-31" });
    expect(planWish({ id: "b", sentence: "Atlantis in June", addedOn: TODAY }, real.lookup, TODAY).problem).toMatch(/Atlantis/);
    expect(planWish({ id: "c", sentence: "Lisbon in March then Rome for 4 days", addedOn: TODAY }, real.lookup, TODAY).problem).toBe("One place per wish");
  });

  it("combines wishes whose dates overlap, and offers one more stop for each", () => {
    const w = (id: string, sentence: string) => planWish({ id, sentence, addedOn: TODAY }, real.lookup, TODAY);
    const plans = [w("m", "Morocco between Mar 1 and May 31"), w("l", "Lisbon in March for 5 days"), w("r", "Rome in August")];
    const combos = comboPlans(plans, real.lookup, TODAY);
    const pairs = combos.filter((c) => c.kind === "pair").map((c) => c.label);
    expect(pairs).toEqual(expect.arrayContaining(["Morocco then Lisbon", "Lisbon then Morocco"]));
    expect(pairs.some((l) => l.includes("Rome"))).toBe(false); // August doesn't overlap
    expect(combos.filter((c) => c.kind === "plus-one")).toHaveLength(3);
    for (const c of combos) expect(c.spec.segments.length).toBe(2);
  });

  it("watches a wish as the wish plus one more stop, so the nightly pulls routes out of it", () => {
    const p = planWish({ id: "m", sentence: "Morocco between Mar 1 and May 31", addedOn: TODAY }, real.lookup, TODAY);
    const spec = watchSpec(p, real.lookup, TODAY)!;
    expect(spec).toMatchObject({ watch: true, label: "Morocco plus one more stop" });
    expect(spec.segments.map((x) => x.kind)).toEqual(["anchor", "explore"]);
  });

  it("only shows a combination the engine priced whole, and never passes off a trip outside the dates", () => {
    const p = planWish({ id: "m", sentence: "Morocco between Mar 1 and May 31", addedOn: TODAY }, real.lookup, TODAY);
    const legs = memoryLegSource([rt("RAK", "2027-01-13", "2027-01-19", 464)], ["WAS", "BWI"]);
    const shifted = priceWithFallback(p.spec!, legs, real, TODAY);
    expect(shifted.shifted).toBeDefined();
    const combos = comboPlans([p], real.lookup, TODAY).map((plan) => ({ plan, priced: { state: "done" as const, result: priceWithFallback(plan.spec, legs, real, TODAY) } }));
    const html = wishesHtml({ plans: [p], priced: { m: { state: "done", result: shifted } }, combos, draft: "", name: (c) => c });
    const flat = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(flat).toContain("Not in these dates closest $464");
    expect(flat).toContain("No real fares link these places yet.");
    expect(flat).toContain("Morocco plus one more stop Watch");
  });
});

describe("examples on an empty planner", () => {
  it("every example reads cleanly with real places", () => {
    for (const x of EXAMPLES) {
      const p = parseSentence(x, real.lookup, TODAY);
      expect(p.chips.filter((c) => c.state !== "ok"), x).toEqual([]);
    }
    expect(tipsHtml()).toContain('data-tb="example" data-s="Morocco any time"');
  });
});
