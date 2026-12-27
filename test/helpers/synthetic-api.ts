// Synthetic Travelpayouts API for exporter tests (runs on a fresh clone; no probe fixtures needed).
// Outbound seeds (WAS, 2027-01): one-ways to BUE and SCL, round trips to BUE, SCL, MVD. Inbound seed:
// one-ways SCL->WAS and BUE->WAS. Fill (per-destination, no departure_at): WAS->LIS one-way and round trip,
// WAS->NBO round trip on two dates. Round-trip catch-all (v2 latest, origin WAS, one_way=false): WAS->ACC.
// Return leg (per-route, no departure_at): PDP->WAS one-way. Everything else is an empty result.
import { createClient } from "../../scripts/lib/tp";

export const pfd = (o: string, d: string, depart: string, ret: string | null, price: number, extra: Record<string, unknown> = {}) => ({
  origin: o, destination: d, origin_airport: o === "WAS" ? "IAD" : extra.origin_airport ?? o, destination_airport: d === "WAS" ? "IAD" : extra.destination_airport ?? d,
  price, airline: "AA", flight_number: "1", departure_at: `${depart}T10:00:00-05:00`, return_at: ret ? `${ret}T10:00:00-03:00` : undefined,
  transfers: 1, return_transfers: ret ? 1 : undefined, duration_to: 660, link: `/search/${o}${depart.slice(8, 10)}${depart.slice(5, 7)}${d}${ret ? ret.slice(8, 10) + ret.slice(5, 7) : ""}1?t=XX&search_date=12122026`, ...extra, // dated the day before NOW: undated quotes are dropped (C26)
});

export const latest = (o: string, d: string, depart: string, price: number, foundAt: string, ret: string | null = null) => ({
  origin: o, destination: d, value: price, depart_date: depart, return_date: ret, number_of_changes: 1, found_at: foundAt, duration: 660,
});

export interface SyntheticOpts {
  noRt?: boolean; // one_way=false returns no rows
  unauthorized?: boolean;
  foundAt?: string;
  /** the day the prices_for_dates rows say they were searched (default 2026-12-12), as their links carry it */
  searchedOn?: string;
}

export function syntheticApi(opts: SyntheticOpts = {}) {
  const urls: URL[] = [];
  const foundAt = opts.foundAt ?? "2026-12-12T12:00:00Z";
  const fetchImpl = (async (url: string) => {
    const u = new URL(url);
    urls.push(u);
    if (opts.unauthorized) return new Response("unauthorized", { status: 401 });
    const q = (k: string) => u.searchParams.get(k);
    let data: unknown[] = [];
    if (u.pathname === "/aviasales/v3/prices_for_dates" && q("origin") === "WAS" && !q("destination") && q("departure_at") === "2027-01") {
      data = q("one_way") === "true"
        ? [pfd("WAS", "BUE", "2027-01-10", null, 420, { destination_airport: "EZE" }), pfd("WAS", "SCL", "2027-01-11", null, 480)]
        : opts.noRt
          ? []
          : [pfd("WAS", "BUE", "2027-01-10", "2027-01-24", 760, { destination_airport: "EZE" }), pfd("WAS", "SCL", "2027-01-10", "2027-01-24", 820), pfd("WAS", "MVD", "2027-01-12", "2027-01-22", 900)];
    } else if (u.pathname === "/aviasales/v3/prices_for_dates" && q("origin") === "WAS" && q("destination") && !q("departure_at")) {
      const ow = q("one_way") === "true";
      if (q("destination") === "LIS") data = ow ? [pfd("WAS", "LIS", "2027-02-03", null, 310)] : [pfd("WAS", "LIS", "2027-02-03", "2027-02-12", 540), pfd("WAS", "LIS", "2027-03-03", "2027-03-12", 610)];
      if (q("destination") === "NBO" && !ow) data = [pfd("WAS", "NBO", "2027-02-10", "2027-02-24", 1180), pfd("WAS", "NBO", "2027-04-10", "2027-04-24", 1250)];
    } else if (u.pathname === "/aviasales/v3/prices_for_dates" && q("origin") === "PDP" && q("destination") === "WAS" && !q("departure_at")) {
      if (q("one_way") === "true") data = [pfd("PDP", "WAS", "2027-01-20", null, 640)];
    } else if (u.pathname === "/v2/prices/latest" && q("origin") === "WAS" && q("one_way") === "false") {
      data = [latest("WAS", "ACC", "2027-03-02", 1150, foundAt, "2027-03-16")];
    } else if (u.pathname === "/aviasales/v3/get_latest_prices" && q("destination") === "WAS" && q("beginning_of_period") === "2027-01-01") {
      data = [latest("SCL", "WAS", "2027-01-22", 390, foundAt), latest("BUE", "WAS", "2027-01-25", 410, foundAt)];
    }
    if (opts.searchedOn) {
      const [y, m, d] = opts.searchedOn.split("-");
      data = data.map((r) => {
        const row = r as { link?: string };
        return row.link ? { ...row, link: row.link.replace(/search_date=\d{8}/, `search_date=${d}${m}${y}`) } : r;
      });
    }
    return new Response(JSON.stringify({ success: true, currency: "usd", data }), { headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  let t = 0;
  const clientClock = { now: () => t, sleep: async (ms: number) => void (t += ms) };
  const makeClient = (maxRequests: number) => createClient({ token: "FAKE_test_token_not_real_zzz", fetchImpl, maxRequests, log: () => {}, ...clientClock });
  return { urls, fetchImpl, clientClock, makeClient };
}
