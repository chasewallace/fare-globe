// Date files for the date input (docs/api-contract.md "Dates"): public/api/dates/YYYY-MM.json, one per
// departure month, built from fares already in SQLite (no API calls). Travelpayouts returns specific depart
// and return dates per fare; they are kept as-is, not rolled up to a month.
//
//   { generatedAt, month, countries: { CC: [{ origin, dest, depart, return|null, type, price, seenAt, deepLink }] }, names }
//
// Per country: the cheapest fare per departure week (weeks start Monday, UTC) per trip type, so about
// 10 rows a country a month. Rows are sorted by depart date. `names` maps every dest code used to a city name.
import { betterFare, tripOf, type Trip } from "./coverage";
import type { Geo } from "./geo";
import { gfRoundTrip } from "./trips";
import type { Fare } from "./types";

export interface DateRow {
  origin: string; // airport when known, else city code
  dest: string;
  depart: string;
  return: string | null;
  type: Trip;
  price: number;
  seenAt: string; // ISO, when the fare was found
  deepLink: string; // Aviasales search when the fare has a link, else Google Flights for the same route and dates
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
 * One file per month in `months`. `byCountry` = valid international outbound fares from home by country
 * (rejects already applied, as for every other export file).
 */
export function buildDateFiles(byCountry: Map<string, Fare[]>, geo: Geo, months: string[], generatedAt: string): Map<string, DatesFile> {
  const out = new Map<string, DatesFile>(months.map((m) => [m, { generatedAt, month: m, countries: {}, names: {} }]));
  for (const [cc, fares] of [...byCountry].sort(([a], [b]) => a.localeCompare(b))) {
    const best = new Map<string, Fare>(); // month|week|type -> cheapest
    for (const f of fares) {
      const month = f.departDate.slice(0, 7);
      if (!out.has(month)) continue;
      const k = `${month}|${weekStart(f.departDate)}|${tripOf(f)}`;
      if (betterFare(f, best.get(k))) best.set(k, f);
    }
    for (const [k, f] of best) {
      const file = out.get(k.slice(0, 7))!;
      const row = dateRow(f);
      (file.countries[cc] ??= []).push(row);
      file.names[row.dest] ??= geo.city(row.dest)?.name ?? geo.city(f.destCity)?.name ?? row.dest;
    }
  }
  for (const file of out.values()) {
    for (const rows of Object.values(file.countries)) rows.sort((a, b) => a.depart.localeCompare(b.depart) || a.type.localeCompare(b.type) || a.price - b.price);
  }
  return out;
}
