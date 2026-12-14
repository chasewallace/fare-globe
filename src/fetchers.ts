// One API request per RouteState, using the endpoints chosen by the probe (src/config.ts).
import type { createClient, Params } from "../scripts/lib/tp";
import { DATES_PULL, ENDPOINTS, ROUTE_HOME, SEARCH } from "./config";
import { fromLatest, fromPricesForDates, type NormalizeCtx } from "./normalize";
import type { Fare, RouteState } from "./types";

export type TpClient = Pick<ReturnType<typeof createClient>, "get" | "count">;

export const LIMIT = 1000;

/** Dense sweep (DATES_PULL): the outbound sweep asks unique=false, every cached date per destination. */
export const denseSweepOn = () => DATES_PULL.enabled && DATES_PULL.denseSweep;

/** The exact request for a route. Pure, so tests can assert parameters without a network. */
export function requestFor(r: RouteState, opts: { dense?: boolean } = {}): { path: string; params: Params; parse: "pfd" | "latest" } {
  const dense = opts.dense ?? denseSweepOn();
  const market = r.market; // always explicit; tp.ts rejects ru and forces currency=usd
  switch (r.kind) {
    case "out_seed":
      return { path: ENDPOINTS.outSeed, parse: "pfd", params: { origin: r.origin, departure_at: r.month, unique: !dense, one_way: r.oneWay ?? true, limit: LIMIT, page: 1, sorting: "price", market } };
    case "in_seed":
      return { path: ENDPOINTS.inSeed, parse: "latest", params: { destination: r.destination, period_type: "month", beginning_of_period: `${r.month}-01`, group_by: "directions", one_way: true, limit: LIMIT, page: 1, sorting: "price", market } };
    case "out_catchall":
      return { path: ENDPOINTS.catchAll, parse: "latest", params: { origin: r.origin, period_type: "year", one_way: r.oneWay ?? true, limit: LIMIT, page: 1, show_to_affiliates: false, sorting: "price", market } };
    case "in_catchall":
      return { path: ENDPOINTS.catchAll, parse: "latest", params: { destination: r.destination, period_type: "year", one_way: true, limit: LIMIT, page: 1, show_to_affiliates: false, sorting: "price", market } };
    case "out_route":
      return { path: ENDPOINTS.route, parse: "pfd", params: { origin: r.origin ?? ROUTE_HOME, destination: r.destination, one_way: true, unique: false, limit: LIMIT, page: 1, sorting: "price", market } };
    case "in_route":
      return { path: ENDPOINTS.route, parse: "pfd", params: { origin: r.origin, destination: r.destination ?? ROUTE_HOME, one_way: true, unique: false, limit: LIMIT, page: 1, sorting: "price", market } };
    case "fill":
      // Every cached date for the route in one call (no departure_at), round trip or one-way.
      return { path: ENDPOINTS.route, parse: "pfd", params: { origin: r.origin, destination: r.destination, one_way: r.oneWay ?? true, unique: false, limit: LIMIT, page: 1, sorting: "price", market } };
  }
}

export interface PullResult {
  route: RouteState;
  fares: Fare[];
  rows: number;
  pages: number;
  truncated: boolean; // the last page was still capped at LIMIT rows after SEARCH.maxPages pages
  error?: string;
}

export function sourceOf(r: RouteState): Fare["source"] {
  return r.kind === "out_route" || r.kind === "in_route" || r.kind === "fill" ? "route" : r.kind;
}

/**
 * One route, paged: when a response comes back capped at LIMIT rows, the next page is requested (each page
 * is one more API call, counted by the client), up to SEARCH.maxPages. Probes never saw a capped response.
 */
export async function pullRoute(client: TpClient, r: RouteState, ctx: Omit<NormalizeCtx, "market" | "source">, opts: { dense?: boolean } = {}): Promise<PullResult> {
  const req = requestFor(r, opts);
  const rows: any[] = [];
  let pages = 0;
  let last = 0;
  do {
    pages++;
    const body = await client.get(req.path, { ...req.params, page: pages });
    const data: any[] = Array.isArray(body?.data) ? body.data : [];
    rows.push(...data);
    last = data.length;
  } while (last >= LIMIT && pages < SEARCH.maxPages);
  const nctx: NormalizeCtx = { ...ctx, market: r.market, source: sourceOf(r) };
  const fares = req.parse === "pfd" ? fromPricesForDates(rows, nctx) : fromLatest(rows, nctx);
  return { route: r, fares, rows: rows.length, pages, truncated: last >= LIMIT };
}
