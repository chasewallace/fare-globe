// Turn raw Travelpayouts rows into Fare records (USD, tagged with the market they were requested under).
import type { Fare, FareSource } from "./types";

export interface NormalizeCtx {
  market: string;
  pulledAt: string; // ISO
  source: FareSource;
  cityCode: (code: string) => string;
}

/** v3 search_date=DDMMYYYY in the deep link -> start of that UTC day. */
export function searchDateOf(link: string | undefined): string | undefined {
  const m = link?.match(/search_date=(\d{2})(\d{2})(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T00:00:00.000Z` : undefined;
}

/** found_at may be ISO with or without zone (assume UTC), or epoch seconds (GraphQL). */
export function foundAtIso(v: unknown): string | undefined {
  if (typeof v === "number") return new Date(v * 1000).toISOString();
  if (typeof v !== "string" || !v) return undefined;
  const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : v + "Z");
  return isNaN(t) ? undefined : new Date(t).toISOString();
}

const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : undefined);

/** Rows from /aviasales/v3/prices_for_dates. */
export function fromPricesForDates(rows: any[], ctx: NormalizeCtx): Fare[] {
  const out: Fare[] = [];
  for (const r of rows ?? []) {
    const price = num(r?.price);
    if (!price || price <= 0 || !r.origin || !r.destination || !r.departure_at) continue;
    // Undated quotes are dropped (Audit 4 C26): a missing date would read as "now", and unknown is not today.
    const foundAt = searchDateOf(r.link);
    if (!foundAt) continue;
    out.push({
      originCity: ctx.cityCode(r.origin),
      destCity: ctx.cityCode(r.destination),
      departDate: String(r.departure_at).slice(0, 10),
      returnDate: r.return_at ? String(r.return_at).slice(0, 10) : null,
      airline: r.airline ?? "",
      stops: num(r.transfers) ?? -1,
      market: ctx.market,
      priceUsd: price,
      foundAt,
      pulledAt: ctx.pulledAt,
      originAirport: r.origin_airport,
      destAirport: r.destination_airport,
      departAt: r.departure_at,
      durationToMin: num(r.duration_to) ?? num(r.duration),
      source: ctx.source,
      link: r.link,
    });
  }
  return out;
}

/** Rows from /aviasales/v3/get_latest_prices and /v2/prices/latest (same row shape: value, depart_date, found_at). */
export function fromLatest(rows: any[], ctx: NormalizeCtx): Fare[] {
  const out: Fare[] = [];
  for (const r of rows ?? []) {
    const price = num(r?.value);
    if (!price || price <= 0 || !r.origin || !r.destination || !r.depart_date) continue;
    const depart = String(r.depart_date);
    const foundAt = foundAtIso(r.found_at);
    if (!foundAt) continue; // undated: dropped (C26)
    out.push({
      originCity: ctx.cityCode(r.origin),
      destCity: ctx.cityCode(r.destination),
      departDate: depart.slice(0, 10),
      returnDate: r.return_date ? String(r.return_date).slice(0, 10) : null,
      airline: "", // these endpoints report a gate (seller), not the airline
      stops: num(r.number_of_changes) ?? -1,
      market: ctx.market,
      priceUsd: price,
      foundAt,
      pulledAt: ctx.pulledAt,
      departAt: depart.length > 10 ? depart : undefined,
      durationToMin: r.return_date ? undefined : num(r.duration),
      source: ctx.source,
    });
  }
  return out;
}
