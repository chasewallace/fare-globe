// One-off probe for non-DC origins (docs/nondc-prices.md): which Travelpayouts endpoints and markets return
// real cached fares from Honolulu (and the via-hub / neighbour-island origins) that the nightly phase does
// not already ask. Read-only: prints a table, writes nothing (no SQLite, no public/api).
//
//   TRAVELPAYOUTS_TOKEN=... npx tsx scripts/nondc-probe.ts [--month 2027-06]
//
// At most PROBE_MAX (16) calls, enforced by the client's request cap. Run it by hand, not in the nightly:
// it fits in the 50-call on-demand reserve under the 900 hard cap even on a day the nightly spent 850.
// The token only goes in the X-Access-Token header (scripts/lib/tp.ts), never in a URL, log or file.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type Params } from "./lib/tp";

export const PROBE_MAX = 16;
/** Japan-or-nearby region cities of the trip-builder spec (case 1), as Travelpayouts city codes. */
export const ASIA = new Set(["TYO", "OSA", "NGO", "FUK", "SPK", "OKA", "SEL", "PUS", "TPE", "KHH", "MNL", "CEB", "SGN", "HAN", "DAD"]);

export interface ProbeCall {
  label: string;
  path: string;
  params: Params;
}

export function probeCalls(month: string): ProbeCall[] {
  const pfd = "/aviasales/v3/prices_for_dates";
  return [
    { label: "HNL catch-all, year (nightly)", path: "/v2/prices/latest", params: { origin: "HNL", period_type: "year", one_way: true, limit: 1000, show_to_affiliates: false, market: "us" } },
    { label: `HNL sweep ${month}, unique=false (nightly)`, path: pfd, params: { origin: "HNL", departure_at: month, one_way: true, unique: false, limit: 1000, sorting: "price", market: "us" } },
    { label: "HNL latest, group_by=directions", path: "/aviasales/v3/get_latest_prices", params: { origin: "HNL", period_type: "year", group_by: "directions", one_way: true, limit: 1000, market: "us" } },
    { label: "HNL cheap, any destination", path: "/v1/prices/cheap", params: { origin: "HNL", destination: "-", market: "us" } },
    { label: "HNL city-directions", path: "/v1/city-directions", params: { origin: "HNL", market: "us" } },
    { label: `HNL->TYO grouped_prices by day ${month}`, path: "/aviasales/v3/grouped_prices", params: { origin: "HNL", destination: "TYO", group_by: "departure_at", departure_at: month, market: "us" } },
    { label: "HNL->TYO all dates, market us (nightly)", path: pfd, params: { origin: "HNL", destination: "TYO", one_way: true, unique: false, limit: 1000, market: "us" } },
    { label: "HNL->TYO all dates, market jp", path: pfd, params: { origin: "HNL", destination: "TYO", one_way: true, unique: false, limit: 1000, market: "jp" } },
    { label: "HNL->SEL all dates, market kr", path: pfd, params: { origin: "HNL", destination: "SEL", one_way: true, unique: false, limit: 1000, market: "kr" } },
    { label: "TYO catch-all, market jp (reverse direction)", path: "/v2/prices/latest", params: { origin: "TYO", period_type: "year", one_way: true, limit: 1000, show_to_affiliates: false, market: "jp" } },
    { label: "LAX catch-all, year (nightly)", path: "/v2/prices/latest", params: { origin: "LAX", period_type: "year", one_way: true, limit: 1000, show_to_affiliates: false, market: "us" } },
    { label: "OGG catch-all, year (nightly)", path: "/v2/prices/latest", params: { origin: "OGG", period_type: "year", one_way: true, limit: 1000, show_to_affiliates: false, market: "us" } },
  ];
}

/** Rows from any of the endpoints above: arrays (v2/v3) or maps keyed by destination / date (v1, grouped). */
export function flattenRows(body: any): any[] {
  const out: any[] = [];
  const walk = (node: unknown, key: string | undefined, depth: number) => {
    if (depth > 3 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) return void node.forEach((x) => walk(x, key, depth + 1));
    const o = node as Record<string, unknown>;
    if (typeof o.price === "number" || typeof o.value === "number") return void out.push({ ...o, _key: key });
    for (const [k, v] of Object.entries(o)) walk(v, /^[A-Z]{3}$/.test(k) ? k : key, depth + 1);
  };
  walk(body?.data, undefined, 0);
  return out;
}

export function summarize(rows: any[]): { rows: number; destinations: number; asia: string[]; cheapest?: string } {
  const dest = (r: any) => String(r.destination ?? r._key ?? "?");
  const dests = new Set(rows.map(dest));
  const priced = rows.filter((r) => typeof (r.price ?? r.value) === "number").sort((a, b) => (a.price ?? a.value) - (b.price ?? b.value));
  const c = priced[0];
  return {
    rows: rows.length,
    destinations: dests.size,
    asia: [...dests].filter((x) => ASIA.has(x)).sort(),
    cheapest: c ? `${c.origin ?? "?"}->${dest(c)} ${String(c.departure_at ?? c.depart_date ?? "").slice(0, 10)} $${c.price ?? c.value}` : undefined,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--month");
  const month = i >= 0 ? argv[i + 1] : "2027-06";
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("--month must be YYYY-MM");
  const token = process.env.TRAVELPAYOUTS_TOKEN;
  if (!token) throw new Error("TRAVELPAYOUTS_TOKEN is not set");
  const client = createClient({ token, maxRequests: PROBE_MAX + 1, maxRetries: 1, log: () => {} });
  for (const c of probeCalls(month)) {
    try {
      const s = summarize(flattenRows(await client.get(c.path, c.params)));
      console.log(`${c.label.padEnd(48)} rows ${String(s.rows).padStart(4)}  dests ${String(s.destinations).padStart(3)}  asia [${s.asia.join(" ")}]  ${s.cheapest ?? ""}`);
    } catch (e) {
      console.log(`${c.label.padEnd(48)} ERROR ${(e as Error).message.slice(0, 160)}`);
    }
  }
  console.log(`calls: ${client.count}`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((e) => { console.error(`PROBE FAILED: ${(e as Error).message}`); process.exit(1); });
