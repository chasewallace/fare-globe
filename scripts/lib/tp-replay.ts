// Replayed Travelpayouts answers for the edge dry run (scripts/edge-dry-run.ts) and tests. There are no recorded
// raw Travelpayouts responses in the repo, so this answers each Data API URL the planner can send from the real
// fares already in a snapshot (data/antipode.sqlite), reshaped into that endpoint's response. Nothing is made up:
// every row is a fare Travelpayouts returned on an earlier night. Answers are filtered the way the API filters
// (origin, destination, month, one-way, one per destination when asked) and cut to the asked limit.
// It never touches the network and is never used by the Worker or a real build.
import { DatabaseSync } from "node:sqlite";

export interface ReplayFare {
  origin_city: string;
  dest_city: string;
  depart_date: string;
  return_date: string;
  airline: string;
  stops: number;
  price_usd: number;
  found_at: string;
  origin_airport: string | null;
  dest_airport: string | null;
  depart_at: string | null;
  duration_to_min: number | null;
  link: string | null;
}

export function loadReplayFares(path: string): ReplayFare[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare("SELECT origin_city, dest_city, depart_date, return_date, airline, stops, price_usd, found_at, origin_airport, dest_airport, depart_at, duration_to_min, link FROM fares")
      .all() as unknown as ReplayFare[];
  } finally {
    db.close();
  }
}

const PFD = "/aviasales/v3/prices_for_dates";

/** The endpoint's JSON for one Travelpayouts URL, from the replayed fares; null for a URL this can't answer. */
export function replayAnswer(url: string, fares: ReplayFare[]): { success: boolean; currency: string; data: unknown[] } | null {
  const u = new URL(url);
  if (u.hostname !== "api.travelpayouts.com") return null;
  const q = (k: string) => u.searchParams.get(k) ?? undefined;
  const origin = q("origin");
  const dest = q("destination");
  const oneWay = q("one_way") !== "false";
  const limit = Math.max(1, Math.min(1000, Number(q("limit") ?? 30) || 30));
  const pfd = u.pathname === PFD;
  let month: string | undefined;
  if (pfd) month = q("departure_at")?.slice(0, 7);
  else if (q("period_type") === "month") month = q("beginning_of_period")?.slice(0, 7);
  const onePerDest = pfd ? q("unique") === "true" : q("group_by") === "directions";
  const at = (code: string | undefined, city: string, airport: string | null) => !code || code === city || code === airport;
  let rows = fares.filter(
    (f) => at(origin, f.origin_city, f.origin_airport) && at(dest, f.dest_city, f.dest_airport) &&
      (!month || f.depart_date.startsWith(month)) && (oneWay ? !f.return_date : !!f.return_date),
  );
  rows = [...rows].sort((a, b) => a.price_usd - b.price_usd);
  if (onePerDest) {
    const seen = new Set<string>();
    rows = rows.filter((f) => (seen.has(f.dest_city) ? false : (seen.add(f.dest_city), true)));
  }
  rows = rows.slice(0, limit);
  const data = pfd
    ? rows.map((f) => ({
        origin: f.origin_city, destination: f.dest_city,
        origin_airport: f.origin_airport ?? f.origin_city, destination_airport: f.dest_airport ?? f.dest_city,
        price: f.price_usd, airline: f.airline || undefined, transfers: f.stops,
        departure_at: f.depart_at ?? f.depart_date, return_at: f.return_date || undefined,
        duration_to: f.duration_to_min ?? undefined, link: f.link ?? undefined,
      }))
    : rows.map((f) => ({
        origin: f.origin_city, destination: f.dest_city, value: f.price_usd,
        depart_date: f.depart_date, return_date: f.return_date || undefined,
        number_of_changes: f.stops, found_at: f.found_at,
      }));
  return { success: true, currency: "usd", data };
}
