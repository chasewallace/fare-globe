// Edge pulls (docs/edge-pulls.md): what one queued call is, and how its URL is built. Shared by the planner and
// the ingest; the Worker sees only url and job_json as text.
import { buildUrl } from "../../scripts/lib/tp";
import { requestFor } from "../fetchers";
import { nonDcRequest, type NonDcCell } from "../nondc";
import { cellRoute, type Cell } from "../search";
import type { RouteState } from "../types";

/**
 * route = a phase-1 planner route (seed, catch-all, combo leg); cell = a fill or return-leg search cell;
 * nondc = a non-DC cell (src/nondc.ts): saved-trip needs, wishlist hop pairs and hop fares between stops
 * (src/hops.ts, phase "hops"), one-way only.
 */
export type EdgeJob =
  | { type: "route"; route: RouteState; phase?: EdgePhase }
  | { type: "cell"; cell: Cell; phase?: EdgePhase }
  | { type: "nondc"; cell: NonDcCell; phase?: EdgePhase };

/** Which part of the nightly a job stands for; each has its own share of the UTC day's calls. */
export type EdgePhase = "refresh" | "routes" | "nondc" | "hops" | "dates" | "returns" | "fill";

export function jobPhase(j: EdgeJob): EdgePhase {
  if (j.phase) return j.phase;
  if (j.type === "route") return "routes";
  if (j.type === "nondc") return "nondc";
  return j.cell.kind === "return" ? "returns" : j.cell.kind === "dates" ? "dates" : "fill";
}

export const jobKey = (j: EdgeJob) => (j.type === "route" ? j.route.key : j.cell.key);
/** The planner route behind a DC job. A non-DC job has none: use nonDcRequest. */
export const jobRoute = (j: Exclude<EdgeJob, { type: "nondc" }>): RouteState => (j.type === "route" ? j.route : cellRoute(j.cell));

/** Page 1 of the job's request, as a full URL with currency=usd and the market, without any token. */
export function jobUrl(j: EdgeJob, opts: { dense?: boolean } = {}): string {
  if (j.type === "nondc") {
    const req = nonDcRequest(j.cell);
    return buildUrl(req.path, { ...req.params, page: 1 });
  }
  const req = requestFor(jobRoute(j), opts);
  return buildUrl(req.path, { ...req.params, page: 1 });
}
