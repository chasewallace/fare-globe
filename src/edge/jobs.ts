// Edge pulls (docs/edge-pulls.md): what one queued call is, and how its URL is built. Shared by the planner and
// the ingest; the Worker sees only url and job_json as text.
import { buildUrl } from "../../scripts/lib/tp";
import { requestFor } from "../fetchers";
import { cellRoute, type Cell } from "../search";
import type { RouteState } from "../types";

/** route = a phase-1 planner route (seed, catch-all, combo leg); cell = a fill or return-leg search cell. */
export type EdgeJob = { type: "route"; route: RouteState } | { type: "cell"; cell: Cell };

export const jobKey = (j: EdgeJob) => (j.type === "route" ? j.route.key : j.cell.key);
export const jobRoute = (j: EdgeJob): RouteState => (j.type === "route" ? j.route : cellRoute(j.cell));

/** Page 1 of the job's request, as a full URL with currency=usd and the market, without any token. */
export function jobUrl(j: EdgeJob, opts: { dense?: boolean } = {}): string {
  const req = requestFor(jobRoute(j), opts);
  return buildUrl(req.path, { ...req.params, page: 1 });
}
