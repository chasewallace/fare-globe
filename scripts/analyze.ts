// Reads spike-output/raw/*.json and writes spike-output/report.md. Makes no network calls.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { lookup, distanceKm, type Place } from "./lib/geo";

const OUT = "spike-output";
const RAW = `${OUT}/raw`;
const MAX_PAIR_KM = 2500;
// US + territories reachable without a passport count as domestic.
const DOMESTIC = new Set(["US", "PR", "VI", "GU", "AS", "MP", "UM"]);

type Kind = "out_rt" | "out_ow" | "in_ow";
interface Ticket {
  kind: Kind;
  file: string;
  origin: string;
  destination: string;
  originAirport: string;
  destAirport: string;
  departAt: string; // ISO with offset
  returnAt?: string;
  price: number;
  durationTo: number; // minutes
  airline: string;
  transfers: number;
  searchDate?: string; // YYYY-MM-DD, parsed from link
}

const meta = JSON.parse(readFileSync(`${OUT}/meta.json`, "utf8"));
const refTime = new Date(meta.ranAt).getTime();
const files = readdirSync(RAW).filter((f) => f.endsWith(".json"));
const load = (f: string) => JSON.parse(readFileSync(`${RAW}/${f}`, "utf8"));

function searchDateOf(link: string | undefined): string | undefined {
  const m = link?.match(/search_date=(\d{2})(\d{2})(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
}

// ---------- load v3 tickets ----------
const rawCounts: Record<string, number> = {};
const all: Ticket[] = [];
for (const f of files) {
  const kind: Kind | null = f.startsWith("outbound_") ? (f.endsWith("_ow.json") ? "out_ow" : "out_rt") : f.startsWith("inbound_") ? "in_ow" : null;
  if (!kind) continue;
  const pages: any[] = load(f).payload;
  const rows = pages.flatMap((p) => (Array.isArray(p?.data) ? p.data : []));
  rawCounts[f] = rows.length;
  for (const r of rows) {
    all.push({
      kind,
      file: f.replace(".json", ""),
      origin: r.origin,
      destination: r.destination,
      originAirport: r.origin_airport,
      destAirport: r.destination_airport,
      departAt: r.departure_at,
      returnAt: r.return_at,
      price: r.price,
      durationTo: r.duration_to ?? r.duration ?? 0,
      airline: r.airline,
      transfers: r.transfers,
      searchDate: searchDateOf(r.link),
    });
  }
}

// Dedupe: WAS (city) queries overlap with DCA/IAD/BWI (airport) queries.
const seen = new Set<string>();
const tickets = all.filter((t) => {
  const k = [t.kind, t.originAirport, t.destAirport, t.departAt, t.returnAt ?? "", t.price, t.airline].join("|");
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});

const far = (t: Ticket): Place | undefined => lookup(t.kind === "in_ow" ? t.originAirport ?? t.origin : t.destAirport ?? t.destination) ?? lookup(t.kind === "in_ow" ? t.origin : t.destination);
const isIntl = (t: Ticket) => {
  const p = far(t);
  return !!p && !DOMESTIC.has(p.country);
};
const unknownCodes = new Set(tickets.filter((t) => !far(t)).map((t) => (t.kind === "in_ow" ? t.origin : t.destination)));

const outbound = tickets.filter((t) => t.kind !== "in_ow");
const outIntl = outbound.filter(isIntl);
const outOwIntl = outIntl.filter((t) => t.kind === "out_ow");
const inbound = tickets.filter((t) => t.kind === "in_ow");
const inIntl = inbound.filter(isIntl);

const md: string[] = [];
const p = (s = "") => md.push(s);
const usd = (n: number) => `$${Math.round(n)}`;
const day = (iso: string) => iso.slice(0, 10);
const table = (head: string[], rows: (string | number)[][]) => {
  p(`| ${head.join(" | ")} |`);
  p(`|${head.map(() => "---").join("|")}|`);
  for (const r of rows) p(`| ${r.join(" | ")} |`);
  p();
};

p("# Fare Globe day-zero spike report");
p();
p(`Generated ${new Date().toISOString()} from data pulled ${meta.ranAt} (months ${meta.months.join(", ")}, max ${meta.maxPages} pages/query).`);
p(`Source: Travelpayouts Data API, currency=usd, market=us. Domestic = US plus territories (${[...DOMESTIC].join(", ")}).`);
p();
p(`Raw v3 rows: ${all.length} (after de-duplicating WAS vs DCA/IAD/BWI overlap: ${tickets.length}). Outbound ${outbound.length} (RT ${outbound.filter((t) => t.kind === "out_rt").length}, OW ${outbound.filter((t) => t.kind === "out_ow").length}), inbound OW ${inbound.length}.`);
if (unknownCodes.size) p(`Codes not found in the bundled geo dataset (excluded): ${[...unknownCodes].join(", ")}`);
p();

// ---------- 1 ----------
const cheapestByCountry = new Map<string, Ticket>();
for (const t of outIntl) {
  const c = far(t)!.country;
  const cur = cheapestByCountry.get(c);
  if (!cur || t.price < cur.price) cheapestByCountry.set(c, t);
}
p("## 1. Countries with at least one international outbound fare");
p();
const owCountries = new Set(outOwIntl.map((t) => far(t)!.country));
const rtCountries = new Set(outIntl.filter((t) => t.kind === "out_rt").map((t) => far(t)!.country));
p(`**${cheapestByCountry.size} countries** (round-trip results cover ${rtCountries.size}, one-way results cover ${owCountries.size}). International outbound fares: ${outIntl.length} of ${outbound.length} outbound rows.`);
p();
table(
  ["Country", "Cheapest", "Type", "Route", "Depart"],
  [...cheapestByCountry.values()]
    .sort((a, b) => a.price - b.price)
    .map((t) => [far(t)!.countryName, usd(t.price), t.kind === "out_rt" ? "RT" : "OW", `${t.originAirport}-${t.destAirport}`, day(t.departAt)]),
);

// ---------- 2 ----------
p("## 2. Inbound one-way tickets to DC");
p();
const inCities = new Set(inIntl.map((t) => far(t)!.city));
const inCountries = new Set(inIntl.map((t) => far(t)!.country));
p(`**${inbound.length} inbound one-way tickets** found (${inIntl.length} international, ${inbound.length - inIntl.length} domestic). International inbound comes from **${inCities.size} distinct cities in ${inCountries.size} countries**.`);
p();
const inByCity = new Map<string, Ticket[]>();
for (const t of inIntl) inByCity.set(far(t)!.city, [...(inByCity.get(far(t)!.city) ?? []), t]);
table(
  ["Origin city", "Country", "Tickets", "Cheapest"],
  [...inByCity.entries()].sort((a, b) => b[1].length - a[1].length).map(([c, ts]) => [`${far(ts[0])!.name} (${c})`, far(ts[0])!.countryName, ts.length, usd(Math.min(...ts.map((t) => t.price)))]),
);

// ---------- 3 ----------
const arrivalDay = (t: Ticket) => new Date(new Date(t.departAt).getTime() + t.durationTo * 60_000).toISOString().slice(0, 10);
const departDayUtc = (t: Ticket) => new Date(t.departAt).toISOString().slice(0, 10);
interface Pair { out: Ticket; inb: Ticket; a: Place; b: Place; km: number; total: number }
const pairs: Pair[] = [];
for (const o of outOwIntl) {
  const a = far(o)!;
  const arr = arrivalDay(o);
  for (const i of inIntl) {
    const b = far(i)!;
    if (a.city === b.city) continue;
    if (a.country !== b.country && a.continent !== b.continent) continue;
    const km = distanceKm(a, b);
    if (km > MAX_PAIR_KM) continue;
    if (!(departDayUtc(i) > arr)) continue;
    pairs.push({ out: o, inb: i, a, b, km, total: o.price + i.price });
  }
}
const bestPerCityPair = new Map<string, Pair>();
for (const pr of pairs) {
  const k = `${pr.a.city}>${pr.b.city}`;
  const cur = bestPerCityPair.get(k);
  if (!cur || pr.total < cur.total) bestPerCityPair.set(k, pr);
}
p("## 3. Open-jaw pairs");
p();
p(`Rule: outbound one-way DC -> A, inbound one-way B -> DC, A != B (by city code), same country or same continent, great-circle A-B <= ${MAX_PAIR_KM} km, inbound departure date (UTC) after outbound arrival date (UTC; arrival = departure + duration_to).`);
p();
p(`Inputs: ${outOwIntl.length} international outbound one-ways x ${inIntl.length} international inbound one-ways.`);
p();
p(`**${pairs.length} usable ticket pairs**, covering **${bestPerCityPair.size} distinct (A, B) city pairs**.`);
p();
if (pairs.length) {
  p("Top 10 cheapest by total (cheapest combination per distinct A->B city pair):");
  p();
  table(
    ["Total", "Out: DC -> A", "Out date", "Out $", "In: B -> DC", "In date", "In $", "A-B km"],
    [...bestPerCityPair.values()]
      .sort((x, y) => x.total - y.total)
      .slice(0, 10)
      .map((x) => [usd(x.total), `${x.out.originAirport}-${x.out.destAirport} (${x.a.name}, ${x.a.countryName})`, day(x.out.departAt), usd(x.out.price), `${x.inb.originAirport}-${x.inb.destAirport} (${x.b.name}, ${x.b.countryName})`, day(x.inb.departAt), usd(x.inb.price), Math.round(x.km)]),
  );
}

// ---------- 4 ----------
p("## 4. Buenos Aires in + Santiago home");
p();
const bueOut = outbound.filter((t) => far(t)?.city === "BUE");
const sclIn = inbound.filter((t) => far(t)?.city === "SCL");
const bueScl = pairs.filter((x) => x.a.city === "BUE" && x.b.city === "SCL").sort((x, y) => x.total - y.total);
if (bueScl.length) {
  const b = bueScl[0];
  p(`**Yes.** ${bueScl.length} usable pair(s). Cheapest: ${b.out.originAirport}-${b.out.destAirport} ${day(b.out.departAt)} ${usd(b.out.price)} + ${b.inb.originAirport}-${b.inb.destAirport} ${day(b.inb.departAt)} ${usd(b.inb.price)} = **${usd(b.total)}** (${Math.round(b.km)} km apart).`);
} else {
  p(`**No usable BUE-in / SCL-home pair in this sample.** Outbound one-ways to BUE: ${bueOut.filter((t) => t.kind === "out_ow").length} (round-trips to BUE: ${bueOut.filter((t) => t.kind === "out_rt").length}${bueOut.length ? `, cheapest ${usd(Math.min(...bueOut.map((t) => t.price)))}` : ""}). Inbound one-ways from SCL: ${sclIn.length}. BUE-SCL distance ${Math.round(distanceKm(lookup("BUE")!, lookup("SCL")!))} km, so it would qualify if both legs were returned.`);
}
p();

// ---------- 5 ----------
p("## 5. Does prices_for_dates one_way=true return only 1 ticket per group?");
p();
function groupStats(rows: Ticket[]) {
  const by = (f: (t: Ticket) => string) => {
    const m = new Map<string, number>();
    for (const t of rows) m.set(f(t), (m.get(f(t)) ?? 0) + 1);
    return m;
  };
  // "dest" = the far end: destination for outbound, origin for inbound.
  const fe = (t: Ticket) => (t.kind === "in_ow" ? t.origin : t.destination);
  const perDate = by((t) => day(t.departAt));
  const perDestDate = by((t) => `${fe(t)}|${day(t.departAt)}`);
  const perDest = by(fe);
  return { rows: rows.length, dates: perDate.size, maxPerDate: Math.max(0, ...perDate.values()), dests: perDest.size, maxPerDestDate: Math.max(0, ...perDestDate.values()), maxPerDest: Math.max(0, ...perDest.values()) };
}
const perFile = new Map<string, Ticket[]>();
for (const t of all) perFile.set(t.file, [...(perFile.get(t.file) ?? []), t]);
p("Per query (raw rows, before de-dup). `max/date` = most rows sharing one departure date.");
p();
table(
  ["Query", "Rows", "Distinct dates", "max/date", "Distinct dests", "max/(dest,date)", "max/dest (month)"],
  [...perFile.entries()].sort().map(([f, rows]) => {
    const s = groupStats(rows);
    return [f, s.rows, s.dates, s.maxPerDate, s.dests, s.maxPerDestDate, s.maxPerDest];
  }),
);
const owFiles = [...perFile.entries()].filter(([f]) => f.endsWith("_ow") || f.startsWith("inbound_"));
const owOnePerDate = owFiles.every(([, rows]) => groupStats(rows).maxPerDate === 1);
p(
  owOnePerDate
    ? "**Finding: yes, and it is coarser than per-destination.** Every one_way=true query (outbound and inbound) returned exactly one ticket per departure date: the single cheapest fare that day across *all* destinations (or all origins, for inbound). Pagination returned nothing on page 2. So one origin-only query yields at most ~30 rows/month, dominated by cheap domestic routes; international one-ways only surface on days when they happen to be the cheapest overall. Round-trip (one_way=false) queries return more rows per date (several per date), but still far from exhaustive."
    : "**Finding:** one_way=true queries did not consistently return one ticket per date; see table.",
);
p();
const owIntlDest = new Map<string, number>();
for (const t of outOwIntl) owIntlDest.set(t.destination, (owIntlDest.get(t.destination) ?? 0) + 1);
p(`Outbound one-way international tickets per destination (de-duped): ${[...owIntlDest.entries()].sort((a, b) => b[1] - a[1]).map(([d, n]) => `${d}=${n}`).join(", ") || "none"}.`);
p();

// ---------- 6 ----------
p("## 6. Density probes: v2/prices/latest vs month-matrix vs nearest-places-matrix");
p();
const probe = (name: string) => (existsSync(`${RAW}/${name}.json`) ? load(`${name}.json`) : null);
const latest = probe("probe_latest");
const mm = probe("probe_month_matrix");
const np = probe("probe_nearest_places");
const latestRows: any[] = latest?.payload?.data ?? [];
const latestIntl = latestRows.filter((r) => {
  const pl = lookup(r.destination);
  return pl && !DOMESTIC.has(pl.country);
});
const latestIntlInWindow = latestIntl.filter((r) => meta.months.some((m: string) => String(r.depart_date).startsWith(m)));
const latestPerDest = new Map<string, number>();
for (const r of latestRows) latestPerDest.set(r.destination, (latestPerDest.get(r.destination) ?? 0) + 1);
const mmRows: any[] = mm?.payload?.data ?? [];
const npRows: any[] = np?.payload?.prices ?? [];
const v3OutOwAll = groupStats(all.filter((t) => t.file === `outbound_WAS_${meta.months[1]}_ow`));
table(
  ["Endpoint (1 request each)", "Rows", "Distinct destinations", "Intl rows", "Intl countries", "Notes"],
  [
    [`v3 prices_for_dates origin=WAS one_way=true ${meta.months[1]} (for scale)`, v3OutOwAll.rows, v3OutOwAll.dests, all.filter((t) => t.file === `outbound_WAS_${meta.months[1]}_ow` && isIntl(t)).length, new Set(all.filter((t) => t.file === `outbound_WAS_${meta.months[1]}_ow` && isIntl(t)).map((t) => far(t)!.country)).size, "1 row per date"],
    ["v2/prices/latest origin=WAS one_way period_type=year", latestRows.length, new Set(latestRows.map((r) => r.destination)).size, latestIntl.length, new Set(latestIntl.map((r) => lookup(r.destination)!.country)).size, `${latestIntlInWindow.length} intl rows depart in the 3-month window; max rows per destination=${Math.max(0, ...latestPerDest.values())} (i.e. one cheapest fare per destination over the year)`],
    ["v2/prices/month-matrix WAS-LON", mmRows.length, new Set(mmRows.map((r) => r.destination)).size, mmRows.length, mmRows.length ? 1 : 0, `distinct depart dates ${new Set(mmRows.map((r) => r.depart_date)).size}; origins seen: ${[...new Set(mmRows.map((r) => r.origin))].join(",")}`],
    ["v2/prices/nearest-places-matrix WAS-BUE", npRows.length, new Set(npRows.map((r) => r.destination)).size, npRows.length, 0, np?.payload?.error ? `error: ${String(np.payload.error).slice(0, 80)}` : "empty response (prices/origins/destinations all [])"],
  ],
);
const latestBetter = latestIntl.length > outOwIntl.length / meta.months.length;
p(
  `**Assessment.** v2/prices/latest returned ${latestRows.length} one-way rows (${latestIntl.length} international, ${new Set(latestIntl.map((r) => lookup(r.destination)!.country)).size} countries) in a single request, versus ~30 rows per v3 one-way request. ` +
    (latestBetter
      ? "It is the densest one-way source tested and the best seed for open-jaw candidate cities. "
      : "It was not denser than v3 for international one-ways here. ") +
    `month-matrix is meant to give a per-day calendar for one known route, but returned only ${mmRows.length} rows (${new Set(mmRows.map((r) => r.depart_date)).size} distinct dates) for WAS-LON, so the cache is sparse even for a major route. At best it is a second-stage check for a specific B->WAS leg, not a seed. ` +
    "nearest-places-matrix returned nothing for WAS-BUE (limit and flexibility are capped at 7 by the API) and is not useful here. " +
    "Untested but worth trying next: v2/prices/latest with destination=WAS (no origin) as the inbound equivalent, and v3 prices_for_dates with both origin and destination set per candidate city (one request per route, ~30 rows/month).",
);
p();

// ---------- fare age ----------
p("## Fare age (freshness)");
p();
p("v3 prices_for_dates rows have no found_at / expires_at field. Each row's `link` carries `search_date=DDMMYYYY`, used below as the age proxy. v2 endpoints return `found_at`. No endpoint returned `expires_at`.");
p();
function bucket(ageH: number) {
  if (ageH < 0) return "future?";
  if (ageH < 24) return "<24h";
  if (ageH < 48) return "24-48h";
  if (ageH < 24 * 7) return "2-7d";
  if (ageH < 24 * 30) return "7-30d";
  return ">30d";
}
const BUCKETS = ["<24h", "24-48h", "2-7d", "7-30d", ">30d", "future?", "unknown"];
function dist(ages: (number | undefined)[]) {
  const m = new Map<string, number>(BUCKETS.map((b) => [b, 0]));
  for (const a of ages) m.set(a === undefined ? "unknown" : bucket(a), m.get(a === undefined ? "unknown" : bucket(a))! + 1);
  return BUCKETS.map((b) => m.get(b)!);
}
// search_date is a calendar day: age measured from the end of that day (UTC), so "today" counts as <24h.
const searchAgeH = (t: Ticket) => (t.searchDate ? (refTime - (new Date(`${t.searchDate}T23:59:59Z`).getTime())) / 3.6e6 : undefined);
const foundAgeH = (r: any) => (r.found_at ? (refTime - new Date(/Z|[+-]\d\d:?\d\d$/.test(r.found_at) ? r.found_at : r.found_at + "Z").getTime()) / 3.6e6 : undefined);
const clamp0 = (a: number | undefined) => (a === undefined ? a : Math.max(0, a));
const sd = [...new Set(tickets.map((t) => t.searchDate ?? "none"))].sort();
table(
  ["Source", "Rows", ...BUCKETS],
  [
    ["v3 outbound RT (search_date)", outbound.filter((t) => t.kind === "out_rt").length, ...dist(outbound.filter((t) => t.kind === "out_rt").map((t) => clamp0(searchAgeH(t))))],
    ["v3 outbound OW (search_date)", outbound.filter((t) => t.kind === "out_ow").length, ...dist(outbound.filter((t) => t.kind === "out_ow").map((t) => clamp0(searchAgeH(t))))],
    ["v3 inbound OW (search_date)", inbound.length, ...dist(inbound.map((t) => clamp0(searchAgeH(t))))],
    ["v2 latest (found_at)", latestRows.length, ...dist(latestRows.map(foundAgeH))],
    ["v2 month-matrix (found_at)", mmRows.length, ...dist(mmRows.map(foundAgeH))],
  ],
);
const within48 = (ages: (number | undefined)[]) => {
  const known = ages.filter((a): a is number => a !== undefined);
  return known.length ? `${Math.round((100 * known.filter((a) => a < 48).length) / known.length)}%` : "n/a";
};
p(`Share under 48h old: v3 all rows ${within48(tickets.map((t) => clamp0(searchAgeH(t))))}, v2 latest ${within48(latestRows.map(foundAgeH))}. The rest is 2-7 days old, so the cache is NOT limited to the last 48h; the daily pull should store and display fare age.`);
p("Ages are relative to the pull time. v2 latest `found_at` has no timezone suffix and is assumed UTC; v3 search_date is day-granular (age measured from the end of that day).");
p();
p(`Distinct v3 search_date values: ${sd.join(", ")}.`);
const fa = latestRows.map((r) => r.found_at).filter(Boolean).sort();
if (fa.length) p(`v2 latest found_at range: ${fa[0]} .. ${fa[fa.length - 1]}.`);
const mfa = mmRows.map((r) => r.found_at).filter(Boolean).sort();
if (mfa.length) p(`v2 month-matrix found_at range: ${mfa[0]} .. ${mfa[mfa.length - 1]}.`);
p();

// ---------- 7 ----------
p("## 7. API requests made by this spike");
p();
p(`**${meta.requestCount} outbound requests total** (hard cap 300, retries count). Runs: ${(meta.runs ?? []).map((r: any) => `${r.kind}=${r.requests}`).join(", ")}. The probe-only re-runs were to fix nearest-places-matrix parameters (API max limit=7, flexibility=7). Page-cap hits: ${meta.pageCapHits.length ? meta.pageCapHits.join(", ") : "none (every query's page 2 was empty)"}.`);
p();

writeFileSync(`${OUT}/report.md`, md.join("\n"));
console.log(`wrote ${OUT}/report.md (${md.length} lines)`);
