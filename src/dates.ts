// Date files for the date input (docs/api-contract.md "Dates"): public/api/dates/YYYY-MM.json, one per
// departure month, built from fares already in SQLite (no API calls). Travelpayouts returns specific depart
// and return dates per fare; they are kept as-is, not rolled up to a month.
//
//   { generatedAt, month, countries: { CC: [{ origin, dest, depart, return|null, type, price, seenAt, deepLink }] }, names }
//
// Per country: the cheapest complete trip (DC and back, real fares only) per departure week (weeks start
// Monday, UTC). Rows are sorted by depart date. `names` maps every airport/city code used to a city name.
import { betterFare, tripOf, type Trip } from "./coverage";
import type { Cand, TripKind } from "./complete";
import type { Geo } from "./geo";
import { gfRoundTrip, type ApiFare } from "./trips";
import type { Fare } from "./types";

export interface DateRow {
  origin: string; // airport when known, else city code
  dest: string;
  depart: string;
  return: string | null;
  type: Trip;
  price: number;
  seenAt: string; // ISO, when the fare was found (complete trips: the oldest piece)
  deepLink: string; // Aviasales search when the fare has a link, else Google Flights for the same route and dates
  /** complete trips (Dec 13): how the trip is made, and its tickets when there is more than one */
  kind?: TripKind;
  pieces?: DatePiece[];
}

export interface DatePiece {
  origin: string;
  dest: string;
  depart: string;
  return: string | null;
  price: number;
}

export interface DatesFile {
  generatedAt: string;
  month: string;
  countries: Record<string, DateRow[]>;
  names: Record<string, string>;
}

const DAY_MS = 86_400_000;

/** Monday (UTC) of the week a date falls in. */
export function weekStart(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  return new Date(t - dow * DAY_MS).toISOString().slice(0, 10);
}

const GF_OW = "https://www.google.com/travel/flights?q=";
export function deepLinkFor(f: Fare): string {
  if (f.link && f.link.startsWith("/")) return `https://www.aviasales.com${f.link}`;
  const from = f.originAirport ?? f.originCity;
  const to = f.destAirport ?? f.destCity;
  return f.returnDate
    ? gfRoundTrip(from, to, f.departDate, f.returnDate)
    : GF_OW + encodeURIComponent(`One way flights from ${from} to ${to} on ${f.departDate}`);
}

export function dateRow(f: Fare): DateRow {
  return {
    origin: f.originAirport ?? f.originCity,
    dest: f.destAirport ?? f.destCity,
    depart: f.departDate,
    return: f.returnDate,
    type: tripOf(f),
    price: Math.round(f.priceUsd),
    seenAt: f.foundAt,
    deepLink: deepLinkFor(f),
  };
}

/**
 * Complete-trip date files (Dec 13): per country, the cheapest complete trip (src/complete.ts) departing in
 * each week of each month. `return` is the day the trip leaves for home, so a date match can require both
 * the depart and the return to be inside the window. `type` is always "rt" (a trip home is included).
 */
export function buildTripDateFiles(
  countries: string[],
  byCountry: Map<string, Fare[]>,
  geo: Geo,
  months: string[],
  generatedAt: string,
  weekBest: (cc: string, month: string, week: string) => Cand | null,
  toTrip: (c: Cand) => ApiFare,
): Map<string, DatesFile> {
  const out = new Map<string, DatesFile>(months.map((m) => [m, { generatedAt, month: m, countries: {}, names: {} }]));
  for (const cc of [...countries].sort()) {
    // departure weeks that can hold a trip: any outbound fare's week
    const weeks = new Set<string>();
    for (const f of byCountry.get(cc) ?? []) weeks.add(`${f.departDate.slice(0, 7)}|${weekStart(f.departDate)}`);
    for (const k of [...weeks].sort()) {
      const [month, week] = k.split("|");
      const file = out.get(month);
      if (!file) continue;
      const c = weekBest(cc, month, week);
      if (!c) continue;
      const row = tripRow(toTrip(c), c);
      (file.countries[cc] ??= []).push(row);
      for (const code of [row.dest, ...(row.pieces ?? []).flatMap((p) => [p.origin, p.dest])]) file.names[code] ??= geo.city(code)?.name ?? code;
    }
  }
  for (const file of out.values()) for (const rows of Object.values(file.countries)) rows.sort((a, b) => a.depart.localeCompare(b.depart) || a.price - b.price);
  return out;
}

const AVIASALES = "https://www.aviasales.com";

/** A complete trip (contract Fare with `trip`) as a date row. */
export function tripRow(f: ApiFare, c: Pick<Cand, "kind" | "fares">): DateRow {
  const pieces = f.trip?.pieces ?? [];
  const seenAt = c.fares.map((x) => x.foundAt).sort()[0]; // the oldest piece
  const row: DateRow = {
    origin: f.originAirport,
    dest: f.destAirport,
    depart: f.depart,
    return: f.return,
    type: "rt",
    price: f.price,
    seenAt,
    deepLink: c.kind === "round-trip" && f.link ? AVIASALES + f.link : f.trip?.googleFlightsUrl ?? "",
    kind: c.kind,
  };
  if (c.kind !== "round-trip") row.pieces = pieces.map((p) => ({ origin: p.originAirport, dest: p.destAirport, depart: p.depart, return: p.return, price: p.price }));
  return row;
}
