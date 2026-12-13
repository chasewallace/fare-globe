// Trip builder sample data for ?fixtures=1 and the unit tests.
// PLACES copies the shape and values of data/trip-places.json from the spec (§3); tb-airports owns the
// real file. The two results are built by hand from real rows in the committed data/antipode.sqlite
// (Dec 13 snapshot): nothing here is an invented fare. Once tb-engine lands, the app prices with
// priceTrip() and these are used only in fixture mode.
import type { Itinerary, TripFile, TripResult, TripSpec } from "../../../src/tripbuilder/types";
import { placeLookup, type PlaceMatch, type PlacesData, type RegionCities } from "./parse";

export const PLACES: PlacesData = {
  groups: {
    hawaii: { label: "Hawaii", cities: ["HNL", "OGG", "KOA", "LIH"], preferred: "HNL" },
    las: { label: "Las Vegas", cities: ["LAS"] },
    "central-texas": { label: "Central Texas", cities: ["AUS", "SAT", "DFW", "HOU"], preferred: "AUS", optional: ["HOU"] },
  },
  regions: {
    "japan-or-nearby": { label: "Japan or nearby", countries: ["JP", "KR", "TW", "VN", "PH"], preferredCountries: ["JP"] },
  },
  aliases: {
    hawaii: "hawaii",
    vegas: "las",
    "las vegas": "las",
    austin: "central-texas",
    "central texas": "central-texas",
    texas: "central-texas",
    "japan or nearby": "japan-or-nearby",
  },
};

/** First cities per country from data/commercial-airports.json, KR hand-picked as the spec says. */
export const REGION_CITIES: RegionCities = {
  "japan-or-nearby": [
    { code: "TYO", label: "Tokyo", country: "JP" },
    { code: "OSA", label: "Osaka", country: "JP" },
    { code: "NGO", label: "Nagoya", country: "JP" },
    { code: "SPK", label: "Sapporo", country: "JP" },
    { code: "SEL", label: "Seoul", country: "KR" },
    { code: "PUS", label: "Busan", country: "KR" },
    { code: "CJU", label: "Jeju", country: "KR" },
    { code: "TPE", label: "Taipei", country: "TW" },
    { code: "KHH", label: "Kaohsiung", country: "TW" },
    { code: "SGN", label: "Ho Chi Minh City", country: "VN" },
    { code: "HAN", label: "Hanoi", country: "VN" },
    { code: "DAD", label: "Da Nang", country: "VN" },
    { code: "MNL", label: "Manila", country: "PH" },
    { code: "CEB", label: "Cebu", country: "PH" },
  ],
};

export const COUNTRY_LABEL: Record<string, string> = { JP: "Japan", KR: "Korea", TW: "Taiwan", VN: "Vietnam", PH: "Philippines" };

/** A name that means two places, to show the ambiguous chip (Design §19.1.4). */
export const AMBIGUOUS: Record<string, PlaceMatch[]> = {
  portland: [
    { ref: { kind: "cities", cities: ["PDX"] }, label: "Oregon · PDX", codes: ["PDX"] },
    { ref: { kind: "cities", cities: ["PWM"] }, label: "Maine · PWM", codes: ["PWM"] },
  ],
};

export const fixtureLookup = () => placeLookup(PLACES, REGION_CITIES, (cc) => COUNTRY_LABEL[cc] ?? cc, AMBIGUOUS);

/** City names for nodes and chips (the UI has coordinates for codes, not names). */
export const CITY_NAMES: Record<string, string> = {
  WAS: "Washington",
  BWI: "Baltimore",
  HNL: "Honolulu",
  OGG: "Maui",
  KOA: "Kona",
  LIH: "Kauai",
  LAS: "Las Vegas",
  AUS: "Austin",
  SAT: "San Antonio",
  DFW: "Dallas",
  HOU: "Houston",
  ...Object.fromEntries(REGION_CITIES["japan-or-nearby"].map((c) => [c.code, c.label])),
};

const gf = (q: string) => `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}`;

/** WAS->LAS round trip May 1-4 2027, $442, Alaska, DCA-LAS, found Dec 12 (fares table, out_seed). */
const vegasDca: Itinerary = {
  key: "WAS-LAS-2027-05-01-2027-05-04-rt",
  legs: [
    {
      from: "WAS",
      to: "LAS",
      depart: "2027-05-01",
      priceUsd: 442,
      ticket: 0,
      fare: { from: "WAS", to: "LAS", fromAirport: "DCA", toAirport: "LAS", depart: "2027-05-01", return: "2027-05-04", priceUsd: 442, airline: "AS", stops: 1, foundAt: "2026-12-12T00:00:00.000Z", seenDaysAgo: 1 },
      checkLiveUrl: gf("Flights from DCA to LAS on 2027-05-01 through 2027-05-04"),
    },
    {
      from: "LAS",
      to: "WAS",
      depart: "2027-05-04",
      priceUsd: 0,
      ticket: 0,
      fare: { from: "WAS", to: "LAS", fromAirport: "DCA", toAirport: "LAS", depart: "2027-05-01", return: "2027-05-04", priceUsd: 442, airline: "AS", stops: 1, foundAt: "2026-12-12T00:00:00.000Z", seenDaysAgo: 1 },
      checkLiveUrl: gf("Flights from DCA to LAS on 2027-05-01 through 2027-05-04"),
    },
  ],
  tickets: [{ kind: "round-trip", legs: [0, 1], priceUsd: 442 }],
  totalUsd: 442,
  ticketCount: 1,
  selfTransfers: [],
  rankUsd: 442,
  why: "DCA round trip beats BWI by $117",
  googleFlightsUrl: gf("Flights from DCA to LAS on 2027-05-01 through 2027-05-04"),
};

/** BWI->LAS round trip May 1-4 2027, $559, JetBlue, found Dec 12. */
const vegasBwi: Itinerary = {
  ...vegasDca,
  key: "BWI-LAS-2027-05-01-2027-05-04-rt",
  legs: vegasDca.legs.map((l, i) => ({
    ...l,
    from: i === 0 ? "BWI" : "LAS",
    to: i === 0 ? "LAS" : "BWI",
    priceUsd: i === 0 ? 559 : 0,
    fare: { ...l.fare, from: "BWI", fromAirport: "BWI", priceUsd: 559, airline: "B6" },
    checkLiveUrl: gf("Flights from BWI to LAS on 2027-05-01 through 2027-05-04"),
  })),
  tickets: [{ kind: "round-trip", legs: [0, 1], priceUsd: 559 }],
  totalUsd: 559,
  rankUsd: 559,
  why: "",
  googleFlightsUrl: gf("Flights from BWI to LAS on 2027-05-01 through 2027-05-04"),
};

export const VEGAS_SPEC: TripSpec = {
  version: 1,
  id: "5eb1a0c4d2f3e6a7",
  label: "Las Vegas wedding",
  sentence: "Vegas wedding May 2",
  travelers: 1,
  segments: [{ kind: "event", place: { kind: "group", id: "las" }, eventDate: "2027-05-02", arriveDaysBefore: 1, leaveDaysAfter: 1, flexDays: 3 }],
  watch: true,
  createdOn: "2026-12-13",
};

const outs = ["2027-04-28", "2027-04-29", "2027-04-30", "2027-05-01"];
const nightsCols = [1, 2, 3, 4, 5];

export const VEGAS_RESULT: TripResult = {
  tripId: VEGAS_SPEC.id,
  pricedAt: "2026-12-13T12:00:00.000Z",
  dataAsOf: "2026-12-13T08:00:00.000Z",
  best: vegasDca,
  alternatives: [vegasBwi],
  grid: {
    outDates: outs,
    nights: nightsCols,
    stayOf: "in Las Vegas",
    cells: outs.map((out) =>
      nightsCols.map((n) => (out === "2027-05-01" && n === 3 ? { out, nights: n, totalUsd: 442, key: vegasDca.key } : { out, nights: n, totalUsd: null })),
    ),
  },
  needs: [],
  waitingFor: [],
  notes: [],
};

export const HAWAII_SPEC: TripSpec = {
  version: 1,
  id: "a17c3e9b04d25f68",
  label: "Hawaii then Japan or nearby",
  sentence: "Hawaii ~Jun 14 ±2 for a week → 7 days exploring Japan or nearby → home",
  travelers: 1,
  segments: [
    { kind: "anchor", place: { kind: "group", id: "hawaii" }, arrive: { date: "2027-06-14", flexDays: 2 }, stay: { min: 6, max: 8 } },
    { kind: "explore", place: { kind: "region", id: "japan-or-nearby" }, stay: { min: 7, max: 7 } },
  ],
  watch: true,
  createdOn: "2026-12-13",
};

/** The DB has no fare from any Hawaii airport to Asia, so nothing prices complete (spec §0). */
export const HAWAII_RESULT: TripResult = {
  tripId: HAWAII_SPEC.id,
  pricedAt: "2026-12-13T12:00:00.000Z",
  dataAsOf: "2026-12-13T08:00:00.000Z",
  best: null,
  alternatives: [],
  needs: [{ from: "HNL", to: null, oneWay: true, months: ["2027-06"], reason: "explore" }],
  waitingFor: [{ from: "HNL", to: "OSA" }],
  notes: [],
};

export const VEGAS_FILE: TripFile = {
  spec: VEGAS_SPEC,
  result: VEGAS_RESULT,
  history: [{ day: "2026-12-13", bestTotalUsd: 442, key: vegasDca.key }],
  watch: { baselineUsd: 442, lastAlertDay: null, alertBelowUsd: null, expiresOn: "2027-05-01", status: "active" },
};

export const HAWAII_FILE: TripFile = {
  spec: HAWAII_SPEC,
  result: HAWAII_RESULT,
  history: [{ day: "2026-12-13", bestTotalUsd: null, key: null }],
  watch: { baselineUsd: null, lastAlertDay: null, alertBelowUsd: null, expiresOn: "2027-06-16", status: "active" },
};

export function fixtureResult(spec: TripSpec): TripResult {
  const ev = spec.segments[0];
  if (ev.kind === "event" && ev.place.kind === "group" && ev.place.id === "las" && ev.eventDate === "2027-05-02") return { ...VEGAS_RESULT, tripId: spec.id };
  return { ...HAWAII_RESULT, tripId: spec.id, waitingFor: firstWait(spec) };
}

function firstWait(spec: TripSpec): TripResult["waitingFor"] {
  const s = spec.segments.find((x) => x.place.kind !== "group" || x.place.id !== "las");
  if (!s) return [];
  if (s.place.kind === "group" && s.place.id === "hawaii" && spec.segments.length > 1) return [{ from: "HNL", to: "OSA" }];
  const city = s.place.kind === "cities" ? s.place.cities[0] : s.place.kind === "group" ? PLACES.groups[s.place.id]?.cities[0] : "TYO";
  return [{ from: "WAS", to: city ?? "TYO" }];
}
