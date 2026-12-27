import { describe, expect, it } from "vitest";
import {
  dedupeByCountry,
  layoverStop,
  optionDelta,
  pinnedRareFind,
  rareFindLabel,
  sortAnywhere,
  stopoverProgramFor,
  tagsFor,
  type StopoverProgram,
} from "./rules";
import type { Fare, Option } from "./types";

const fare = (o: Partial<Fare> = {}): Fare => ({
  price: 500,
  depart: "2027-03-06",
  return: "2027-03-13",
  oneWay: false,
  originAirport: "IAD",
  destAirport: "LIS",
  destCity: "LIS",
  destCityName: "Lisbon",
  countryCode: "PT",
  airline: "TP",
  stops: 0,
  market: "us",
  seenDaysAgo: 0,
  stale: false,
  ...o,
});

const airports: Record<string, string> = { KEF: "IS", JFK: "US", LIS: "PT", IST: "TR" };
const cc = (a: string) => airports[a];

describe("layovers", () => {
  it("8–23h is a day stop, 24h+ is a stopover", () => {
    expect(layoverStop({ airport: "KEF", city: "Reykjavik", hours: 7.9 }, "PT", "IS")).toBeNull();
    expect(layoverStop({ airport: "KEF", city: "Reykjavik", hours: 8 }, "PT", "IS")?.kind).toBe("day stop");
    expect(layoverStop({ airport: "KEF", city: "Reykjavik", hours: 23.9 }, "PT", "IS")?.kind).toBe("day stop");
    const s = layoverStop({ airport: "KEF", city: "Reykjavik", hours: 50 }, "PT", "IS");
    expect(s?.kind).toBe("stopover");
    expect(s?.text).toBe("Stopover in Reykjavik · 2 days");
  });
  it("only counts a third country", () => {
    expect(layoverStop({ airport: "JFK", city: "New York", hours: 12 }, "PT", "US")).toBeNull();
    expect(layoverStop({ airport: "OPO", city: "Porto", hours: 12 }, "PT", "PT")).toBeNull();
    expect(layoverStop({ airport: "XXX", city: "?", hours: 12 }, "PT", undefined)).toBeNull();
  });
});

describe("tags", () => {
  it("come in priority order: Deal > Rare find > stop > Unverified, and never say Estimate", () => {
    const f = fare({
      pctBelowUsual: 34,
      rareFind: true,
      verified: true,
      layovers: [{ airport: "KEF", city: "Reykjavik", hours: 10 }],
    });
    expect(tagsFor(f, { countryOfAirport: cc }).map((t) => t.kind)).toEqual(["deal", "rare", "stop"]);
  });
  it("labels a rare find the backend hasn't confirmed `Rare find · check live`, never unverified (C32)", () => {
    const tags = tagsFor(fare({ rareFind: true }));
    expect(tags.map((t) => t.kind)).toEqual(["unverified"]);
    expect(tags[0].text).toBe("Rare find · check live");
  });
  it("Deal text names the percentage", () => {
    expect(tagsFor(fare({ pctBelowUsual: 33.6 }))[0].text).toBe("34% below usual");
  });
});

describe("stopover programs", () => {
  const programs: StopoverProgram[] = [
    { airline: "TK", airlineName: "Turkish", hubs: ["IST"], program: "Stopover", maxStay: "2 nights", tag: "Free stopover possible", source: "x", url: "https://x.example", checkedOn: "2026-12-13" },
  ];
  it("applies when the fare connects at the program hub", () => {
    expect(stopoverProgramFor(fare({ airline: "TK", stops: 1, destAirport: "ATH" }), programs)?.airline).toBe("TK");
  });
  it("does not apply to nonstops or when the hub is the destination", () => {
    expect(stopoverProgramFor(fare({ airline: "TK", stops: 0, destAirport: "ATH" }), programs)).toBeNull();
    expect(stopoverProgramFor(fare({ airline: "TK", stops: 1, destAirport: "IST" }), programs)).toBeNull();
  });
});

describe("ordering", () => {
  it("sorts by price only; rare finds are not pinned to the top", () => {
    const a = fare({ price: 700, countryCode: "IT" });
    const b = fare({ price: 300, countryCode: "ES", rareFind: true, verified: true });
    const c = fare({ price: 200, countryCode: "PT" });
    expect(sortAnywhere([a, b, c]).map((f) => f.price)).toEqual([200, 300, 700]);
  });
  it("keeps one row per country, its cheapest", () => {
    const out = dedupeByCountry([fare({ price: 600 }), fare({ price: 450 }), fare({ price: 900, countryCode: "IT" })]);
    expect(out.map((f) => [f.countryCode, f.price])).toEqual([
      ["PT", 450],
      ["IT", 900],
    ]);
  });
  it("structure deltas are relative to the headline", () => {
    const opt = (total: number): Option => ({ structure: "two-one-ways", label: "2 tickets", total, legs: [], googleFlightsUrl: "" });
    const h = opt(1000);
    expect(optionDelta(opt(1084), h)).toBe(84);
    expect(optionDelta(h, h)).toBeNull();
    expect(optionDelta(opt(900), null)).toBeNull();
  });
});

describe("rare-find slot", () => {
  it("pins the cheapest rare find, verified or not, and leaves the ranked list alone", () => {
    const fares = [
      fare({ price: 200, countryCode: "PT" }),
      fare({ price: 900, countryCode: "SO", rareFind: true }),
      fare({ price: 700, countryCode: "HN", rareFind: true }),
    ];
    expect(pinnedRareFind(fares)?.countryCode).toBe("HN");
    expect(sortAnywhere(fares)[0].countryCode).toBe("PT");
  });
  it("is empty when there is no rare find", () => {
    expect(pinnedRareFind([fare()])).toBeNull();
  });
  it("says check live, never unverified (C32)", () => {
    expect(rareFindLabel({})).toBe("Rare find · check live");
    expect(rareFindLabel({ verified: true })).toBe("Rare find · check live");
  });
});
