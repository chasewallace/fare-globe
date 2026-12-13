// Endpoint probe (Part 1). Hard cap: 30 Travelpayouts requests in total, across all runs
// (count persisted in spike-output/probe/meta.json; retries count).
// Run:   npx tsx scripts/probe.ts            run every probe that has no saved result yet
//        npx tsx scripts/probe.ts --only a1,g2   re-run specific probes (still inside the cap)
//        npx tsx scripts/probe.ts --report   rebuild spike-output/probe-report.md from disk (0 calls)
// Token: only from env, only in the X-Access-Token header (scripts/lib/tp.ts). Never printed or saved.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createClient, RequestCapError, type Params } from "./lib/tp";
import { lookup } from "./lib/geo";

const OUT = "spike-output";
const DIR = `${OUT}/probe`;
const REPORT = `${OUT}/probe-report.md`;
const CAP = 30;
const MONTH = "2027-01"; // reference month for month-scoped probes
const DC = new Set(["WAS", "DCA", "IAD", "BWI"]);
const US_LIKE = new Set(["US", "PR", "VI", "GU", "AS", "MP", "UM"]);

type Dir = "out" | "in";
interface Probe {
  id: string;
  group: string;
  label: string;
  dir: Dir;
  path: string;
  params: Params;
  graphql?: (ctx: Ctx) => string; // POST body builder
}
interface Ctx {
  schema?: any;
}

const V3_LATEST = "/aviasales/v3/get_latest_prices";
const V3_PFD = "/aviasales/v3/prices_for_dates";
const V3_GROUPED = "/aviasales/v3/grouped_prices";
const GQL = "/graphql/v1/query";

const GQL_LIMIT = 400; // run 1 used 500; server max is 400 ("limit must be equal or less than 400")
const GQL_MONTHS = ["2027-01-01", "2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01", "2027-06-01"];

const PROBES: Probe[] = [
  // a. inbound seed via v2/prices/latest, market us vs gb
  { id: "a1", group: "a", label: "v2 latest dest=WAS OW year, market=us", dir: "in", path: "/v2/prices/latest", params: { destination: "WAS", one_way: true, period_type: "year", limit: 1000, page: 1, show_to_affiliates: false, sorting: "price", market: "us" } },
  { id: "a2", group: "a", label: "v2 latest dest=WAS OW year, market=gb", dir: "in", path: "/v2/prices/latest", params: { destination: "WAS", one_way: true, period_type: "year", limit: 1000, page: 1, show_to_affiliates: false, sorting: "price", market: "gb" } },
  // b. outbound: v3 get_latest_prices group_by=directions vs prices_for_dates unique=true
  { id: "b1", group: "b", label: `v3 get_latest_prices origin=WAS directions month=${MONTH} OW`, dir: "out", path: V3_LATEST, params: { origin: "WAS", period_type: "month", beginning_of_period: `${MONTH}-01`, group_by: "directions", one_way: true, limit: 1000, page: 1, sorting: "price", market: "us" } },
  { id: "b2", group: "b", label: `v3 get_latest_prices origin=WAS directions month=${MONTH} RT`, dir: "out", path: V3_LATEST, params: { origin: "WAS", period_type: "month", beginning_of_period: `${MONTH}-01`, group_by: "directions", one_way: false, limit: 1000, page: 1, sorting: "price", market: "us" } },
  { id: "b3", group: "b", label: `v3 prices_for_dates origin=WAS unique=true ${MONTH} OW`, dir: "out", path: V3_PFD, params: { origin: "WAS", departure_at: MONTH, unique: true, one_way: true, limit: 1000, page: 1, sorting: "price", market: "us" } },
  { id: "b4", group: "b", label: `v3 prices_for_dates origin=WAS unique=true ${MONTH} RT`, dir: "out", path: V3_PFD, params: { origin: "WAS", departure_at: MONTH, unique: true, one_way: false, limit: 1000, page: 1, sorting: "price", market: "us" } },
  // c. inbound via v3 latest
  { id: "c1", group: "c", label: `v3 get_latest_prices dest=WAS directions month=${MONTH} OW, market=us`, dir: "in", path: V3_LATEST, params: { destination: "WAS", period_type: "month", beginning_of_period: `${MONTH}-01`, group_by: "directions", one_way: true, limit: 1000, page: 1, sorting: "price", market: "us" } },
  // d. targeted inbound routes, us vs home market (whole cache: no departure_at)
  ...(
    [["LON", "gb"], ["SCL", "cl"], ["BUE", "ar"]] as const
  ).flatMap(([o, home], i) =>
    (["us", home] as const).map((mk, j): Probe => ({
      id: `d${i * 2 + j + 1}`, group: "d", label: `v3 prices_for_dates ${o}->WAS OW (no date), market=${mk}`, dir: "in", path: V3_PFD,
      params: { origin: o, destination: "WAS", one_way: true, unique: false, limit: 1000, page: 1, sorting: "price", market: mk },
    })),
  ),
  // e. month-matrix show_to_affiliates
  { id: "e1", group: "e", label: `v2 month-matrix WAS-LON ${MONTH} show_to_affiliates=false`, dir: "out", path: "/v2/prices/month-matrix", params: { origin: "WAS", destination: "LON", month: `${MONTH}-01`, show_to_affiliates: false, market: "us" } },
  { id: "e2", group: "e", label: `v2 month-matrix WAS-LON ${MONTH} show_to_affiliates=true`, dir: "out", path: "/v2/prices/month-matrix", params: { origin: "WAS", destination: "LON", month: `${MONTH}-01`, show_to_affiliates: true, market: "us" } },
  // f. grouped_prices by month, no dates
  { id: "f1", group: "f", label: "v3 grouped_prices SCL->WAS group_by=month (no dates), market=us", dir: "in", path: V3_GROUPED, params: { origin: "SCL", destination: "WAS", group_by: "month", market: "us" } },
  { id: "f2", group: "f", label: "v3 grouped_prices SCL->WAS group_by=month (no dates), market=cl", dir: "in", path: V3_GROUPED, params: { origin: "SCL", destination: "WAS", group_by: "month", market: "cl" } },
  // f3 (added after run 1: SCL->WAS has no data on any endpoint, so use a route known to have data)
  { id: "f3", group: "f", label: "v3 grouped_prices LON->WAS group_by=month (no dates), market=us", dir: "in", path: V3_GROUPED, params: { origin: "LON", destination: "WAS", group_by: "month", market: "us" } },
  // g. GraphQL: introspect, then 1 alias, then 6 aliases; compare X-Rate-Limit-Remaining
  { id: "g1", group: "g", label: "GraphQL introspection (field names; rate-limit baseline)", dir: "out", path: GQL, params: { market: "us" }, graphql: () => INTROSPECT },
  { id: "g2", group: "g", label: "GraphQL prices_one_way x1 alias (origin=WAS, 2027-01)", dir: "out", path: GQL, params: { market: "us" }, graphql: (ctx) => gqlQuery(ctx, GQL_MONTHS.slice(0, 1)) },
  { id: "g3", group: "g", label: "GraphQL prices_one_way x6 aliases (origin=WAS, 2027-01..06)", dir: "out", path: GQL, params: { market: "us" }, graphql: (ctx) => gqlQuery(ctx, GQL_MONTHS) },
  // g4 (added after run 1: g2 failed only on paging limit > 400)
  { id: "g4", group: "g", label: "GraphQL prices_one_way x1 alias, limit 400 (origin=WAS, 2027-01)", dir: "out", path: GQL, params: { market: "us" }, graphql: (ctx) => gqlQuery(ctx, GQL_MONTHS.slice(0, 1)) },
  // h. WAS vs IAD
  ...(["LON", "PAR"] as const).flatMap((d, i) =>
    (["WAS", "IAD"] as const).map((o, j): Probe => ({
      id: `h${i * 2 + j + 1}`, group: "h", label: `v3 prices_for_dates ${o}->${d} ${MONTH} RT`, dir: "out", path: V3_PFD,
      params: { origin: o, destination: d, departure_at: MONTH, one_way: false, unique: false, limit: 1000, page: 1, sorting: "price", market: "us" },
    })),
  ),
  // i. country code as origin for inbound
  { id: "i1", group: "i", label: "v2 latest origin=CL (country) dest=WAS OW year, market=us", dir: "in", path: "/v2/prices/latest", params: { origin: "CL", destination: "WAS", one_way: true, period_type: "year", limit: 1000, page: 1, show_to_affiliates: false, sorting: "price", market: "us" } },
  { id: "i2", group: "i", label: "v3 get_latest_prices origin=CL (country) dest=WAS OW year, market=us", dir: "in", path: V3_LATEST, params: { origin: "CL", destination: "WAS", period_type: "year", group_by: "dates", one_way: true, limit: 1000, page: 1, sorting: "price", market: "us" } },
  // i3 (added after run 1: CL has no WAS data at all, so test a country whose cities do: GB, LON->WAS has 15 rows)
  { id: "i3", group: "i", label: "v2 latest origin=GB (country) dest=WAS OW year, market=us", dir: "in", path: "/v2/prices/latest", params: { origin: "GB", destination: "WAS", one_way: true, period_type: "year", limit: 1000, page: 1, show_to_affiliates: false, sorting: "price", market: "us" } },
];

const INTROSPECT = `{ __schema { queryType { fields { name args { name type { name kind ofType { name kind ofType { name kind } } } } type { name kind ofType { name kind ofType { name kind ofType { name kind } } } } } } types { name kind fields { name } inputFields { name } enumValues { name } } } }`;

function unwrap(t: any): string | undefined {
  while (t && !t.name) t = t.ofType;
  return t?.name;
}

/** Build the prices_one_way query from introspected names; fall back to best-known names. */
function gqlQuery(ctx: Ctx, months: string[]): string {
  const s = ctx.schema?.data?.__schema;
  const q = s?.queryType?.fields?.find((f: any) => f.name === "prices_one_way");
  const types = new Map<string, any>((s?.types ?? []).map((t: any) => [t.name, t]));
  const argNames = new Set<string>((q?.args ?? []).map((a: any) => a.name));
  const has = (a: string) => !q || argNames.has(a);
  const paramsType = types.get(unwrap(q?.args?.find((a: any) => a.name === "params")?.type) ?? "");
  const pf = new Set<string>((paramsType?.inputFields ?? []).map((f: any) => f.name));
  const retFields = new Set<string>((types.get(unwrap(q?.type) ?? "")?.fields ?? []).map((f: any) => f.name));
  const want = ["origin_city_iata", "destination_city_iata", "origin", "destination", "departure_at", "depart_date", "value", "price", "found_at", "number_of_changes", "ticket_link", "airline", "trip_class"];
  const fields = retFields.size ? want.filter((f) => retFields.has(f)) : ["departure_at", "value", "ticket_link"];
  const groupingEnum = types.get(unwrap(q?.args?.find((a: any) => a.name === "grouping")?.type) ?? "");
  const grouping = groupingEnum?.enumValues?.some((e: any) => e.name === "DIRECTIONS") || !groupingEnum ? "DIRECTIONS" : undefined;
  const sortEnum = types.get(unwrap(q?.args?.find((a: any) => a.name === "sorting")?.type) ?? "");
  const sorting = sortEnum?.enumValues?.find((e: any) => /VALUE_ASC|PRICE_ASC/.test(e.name))?.name ?? (sortEnum ? undefined : "VALUE_ASC");
  const parts = months.map((m, i) => {
    const p: string[] = ['origin: "WAS"'];
    if (!pf.size || pf.has("depart_months")) p.push(`depart_months: "${m}"`);
    if (pf.has("market")) p.push('market: "us"');
    const args: string[] = [`params: { ${p.join(", ")} }`];
    if (has("paging")) args.push(`paging: { limit: ${GQL_LIMIT}, offset: 0 }`);
    if (sorting && has("sorting")) args.push(`sorting: ${sorting}`);
    if (grouping && has("grouping")) args.push(`grouping: ${grouping}`);
    if (has("currency")) args.push('currency: "usd"');
    if (argNames.has("market")) args.push('market: "us"');
    return `m${i + 1}: prices_one_way(${args.join(", ")}) { ${fields.join(" ")} }`;
  });
  return `{ ${parts.join("\n")} }`;
}

// ---------------------------------------------------------------- run

const REPORT_ONLY = process.argv.includes("--report");
const onlyArg = process.argv.find((a) => a.startsWith("--only"));
const ONLY = onlyArg ? new Set((onlyArg.split("=")[1] ?? process.argv[process.argv.indexOf(onlyArg) + 1] ?? "").split(",")) : null;

mkdirSync(DIR, { recursive: true });
const metaPath = `${DIR}/meta.json`;
const meta: { requestCount: number; runs: { at: string; requests: number; ids: string[] }[] } = existsSync(metaPath)
  ? JSON.parse(readFileSync(metaPath, "utf8"))
  : { requestCount: 0, runs: [] };

const rawPath = (id: string) => `${DIR}/${id}.json`;
const loadRaw = (id: string): any => (existsSync(rawPath(id)) ? JSON.parse(readFileSync(rawPath(id), "utf8")) : undefined);

async function runProbes() {
  const token = process.env.TRAVELPAYOUTS_TOKEN ?? "";
  if (!token) throw new Error("TRAVELPAYOUTS_TOKEN is not set");
  const remaining = CAP - meta.requestCount;
  if (remaining <= 0) throw new Error(`probe cap of ${CAP} requests already used`);
  // tp.ts never sends request number maxRequests, so +1 allows exactly `remaining` sends.
  const client = createClient({ token, maxRequests: remaining + 1, maxRetries: 2, log: (l) => console.log(l) });
  const todo = PROBES.filter((p) => (ONLY ? ONLY.has(p.id) : !loadRaw(p.id)?.ok));
  const ctx: Ctx = { schema: loadRaw("g1")?.body };
  const ids: string[] = [];
  try {
    for (const p of todo) {
      ids.push(p.id);
      const savedAt = new Date().toISOString();
      const gql = p.graphql?.(ctx);
      try {
        const r = gql === undefined ? await client.request(p.path, p.params) : await client.post(p.path, p.params, { query: gql });
        const rate: Record<string, string> = {};
        r.headers.forEach((v, k) => {
          if (/rate|limit/i.test(k)) rate[k] = v;
        });
        if (p.id === "g1") ctx.schema = r.body;
        const ok = !(r.body?.errors?.length) && r.body?.success !== false;
        writeFileSync(rawPath(p.id), client.redact(JSON.stringify({ id: p.id, savedAt, path: p.path, params: p.params, gql, ok, rate, body: r.body })));
        console.log(`  ${p.id}: ok=${ok} rate=${JSON.stringify(rate)}`);
      } catch (e) {
        if (e instanceof RequestCapError) throw e;
        writeFileSync(rawPath(p.id), client.redact(JSON.stringify({ id: p.id, savedAt, path: p.path, params: p.params, gql, ok: false, error: (e as Error).message })));
        console.log(`  ${p.id} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    meta.requestCount += client.count;
    meta.runs.push({ at: new Date().toISOString(), requests: client.count, ids });
    writeFileSync(metaPath, JSON.stringify(meta, null, 2));
    console.log(`Requests this run: ${client.count}; probe total: ${meta.requestCount}/${CAP}`);
  }
}

// ---------------------------------------------------------------- analysis

export interface Row {
  origin: string;
  destination: string;
  originAirport?: string;
  destAirport?: string;
  depart?: string;
  ret?: string;
  price?: number;
  airline?: string;
  stops?: number;
  foundAt?: string; // ISO
  oneWay?: boolean;
}

function searchDate(link: string | undefined): string | undefined {
  const m = link?.match(/search_date=(\d{2})(\d{2})(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T23:59:59Z` : undefined; // end of that day
}
const isoZ = (s: string | undefined) => (s ? (/Z|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z") : undefined);

function toRow(r: any): Row | undefined {
  if (!r || typeof r !== "object") return undefined;
  const origin = r.origin ?? r.origin_city_iata;
  const destination = r.destination ?? r.destination_city_iata;
  if (!origin && !destination) return undefined;
  const ret = r.return_at ?? r.return_date ?? undefined;
  return {
    origin,
    destination,
    originAirport: r.origin_airport,
    destAirport: r.destination_airport,
    depart: (r.departure_at ?? r.depart_date)?.slice(0, 10),
    ret: ret ? String(ret).slice(0, 10) : undefined,
    price: r.price ?? r.value,
    airline: r.airline ?? r.main_airline ?? r.gate,
    stops: r.transfers ?? r.number_of_changes,
    foundAt: (typeof r.found_at === "number" ? new Date(r.found_at * 1000).toISOString() : isoZ(r.found_at)) ?? searchDate(r.link ?? r.ticket_link),
    oneWay: ret ? false : undefined,
  };
}

export function rowsOf(body: any): Row[] {
  const out: Row[] = [];
  const visit = (n: any, depth: number) => {
    if (depth > 4 || !n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((x) => visit(x, depth + 1));
    const r = toRow(n);
    if (r && (r.price !== undefined)) return void out.push(r);
    for (const v of Object.values(n)) visit(v, depth + 1);
  };
  visit(body?.data, 0);
  return out;
}

const cityOf = (code: string | undefined) => (code ? lookup(code)?.city ?? code : "?");
const countryOf = (code: string | undefined) => (code ? lookup(code)?.country : undefined);

function stats(p: Probe, raw: any) {
  const rows = raw?.body ? rowsOf(raw.body) : [];
  const far = (r: Row) => (p.dir === "out" ? r.destAirport ?? r.destination : r.originAirport ?? r.origin);
  const intl = rows.filter((r) => {
    const c = countryOf(far(r));
    return c && !US_LIKE.has(c);
  });
  const ref = raw?.savedAt ? new Date(raw.savedAt).getTime() : Date.now();
  const ages = rows.map((r) => (r.foundAt ? (ref - new Date(r.foundAt).getTime()) / 3.6e6 : NaN)).filter((x) => !isNaN(x)).sort((a, b) => a - b);
  const cells = new Set(rows.map((r) => `${cityOf(far(r))}|${r.depart?.slice(0, 7)}`));
  const months = new Set(rows.map((r) => r.depart?.slice(0, 7)).filter(Boolean));
  return {
    rows,
    n: rows.length,
    intl: intl.length,
    intlCountries: new Set(intl.map((r) => countryOf(far(r)))).size,
    intlCities: new Set(intl.map((r) => cityOf(far(r)))).size,
    cells: cells.size,
    months: months.size,
    rt: rows.filter((r) => r.ret).length,
    medAgeH: ages.length ? ages[Math.floor(ages.length / 2)] : undefined,
    under48: ages.length ? ages.filter((a) => a < 48).length / ages.length : undefined,
    maxAgeD: ages.length ? ages[ages.length - 1] / 24 : undefined,
    aged: ages.length,
  };
}

function writeReport() {
  const L: string[] = [];
  const p = (s = "") => L.push(s);
  p("# Fare Globe endpoint probe report");
  p();
  p(`Generated ${new Date().toISOString()}. Probe requests used: **${meta.requestCount} / ${CAP}** (hard cap, retries count; runs: ${meta.runs.map((r) => r.requests).join(" + ") || "none"}).`);
  p("Every call: currency=usd, explicit market (shown per probe). Intl = far end outside US + territories. Cells = distinct (far-end city, departure month). Age = now minus found_at (v2) or search_date end-of-day (v3 link).");
  p();
  p("| Probe | Description | Status | Rows | RT rows | Intl rows | Intl countries | Intl cities | Cells | Months | Median age | <48h | Oldest |");
  p("|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  const S = new Map<string, ReturnType<typeof stats>>();
  for (const pr of PROBES) {
    const raw = loadRaw(pr.id);
    const s = stats(pr, raw);
    S.set(pr.id, s);
    const status = !raw ? "not run" : raw.error ? `error: ${String(raw.error).replace(/ for https?:\/\/\S+/, "").replace(/[{}"[\]]/g, "").slice(0, 90).replace(/\|/g, "/")}` : raw.body?.errors?.length ? `gql error: ${String(raw.body.errors[0]?.message).slice(0, 60)}` : "ok";
    const f = (x: number | undefined, d = 0) => (x === undefined ? "-" : x.toFixed(d));
    p(`| ${pr.id} | ${pr.label} | ${status} | ${s.n} | ${s.rt} | ${s.intl} | ${s.intlCountries} | ${s.intlCities} | ${s.cells} | ${s.months} | ${s.medAgeH === undefined ? "-" : f(s.medAgeH / 24, 1) + "d"} | ${s.under48 === undefined ? "-" : Math.round(s.under48 * 100) + "%"} | ${s.maxAgeD === undefined ? "-" : f(s.maxAgeD, 1) + "d"} |`);
  }
  p();
  // GraphQL rate-limit headers
  p("## g. GraphQL rate-limit headers");
  p();
  p("| Probe | Rate-limit headers |");
  p("|---|---|");
  for (const id of ["a1", "b1", "g1", "g2", "g3", "g4"]) {
    const raw = loadRaw(id);
    p(`| ${id} | ${raw?.rate ? Object.entries(raw.rate).map(([k, v]) => `${k}=${v}`).join(", ") || "(none)" : "-"} |`);
  }
  const g3 = loadRaw("g3");
  if (g3?.body?.data) {
    p();
    p(`g3 per-alias rows: ${Object.entries(g3.body.data).map(([k, v]) => `${k}=${Array.isArray(v) ? v.length : "?"}`).join(", ")}`);
  }
  if (g3?.gql) {
    p();
    p("g3 query as sent:");
    p("```graphql");
    p(g3.gql);
    p("```");
  }
  // h: WAS superset of IAD?
  p();
  p("## h. Is WAS a superset of IAD?");
  p();
  for (const [w, i, d] of [["h1", "h2", "LON"], ["h3", "h4", "PAR"]]) {
    const W = S.get(w)!.rows, I = S.get(i)!.rows;
    const key = (r: Row) => `${r.originAirport}|${r.destAirport}|${r.depart}|${r.ret}|${r.airline}|${r.price}`;
    const wk = new Set(W.map(key));
    const exact = I.filter((r) => wk.has(key(r))).length;
    const bestW = new Map<string, number>();
    for (const r of W) bestW.set(r.depart!, Math.min(bestW.get(r.depart!) ?? Infinity, r.price!));
    const covered = I.filter((r) => (bestW.get(r.depart!) ?? Infinity) <= r.price!).length;
    const iadInW = W.filter((r) => r.originAirport === "IAD").length;
    p(`- ${d}: WAS rows ${W.length} (of which IAD-origin ${iadInW}), IAD rows ${I.length}. IAD rows present verbatim in WAS: ${exact}/${I.length}. IAD rows whose date has an equal-or-cheaper WAS fare: ${covered}/${I.length}.`);
  }
  // Same data under different params?
  p();
  p("## Are paired probes returning the same fares?");
  p();
  const rk = (r: Row) => `${r.origin}|${r.destination}|${r.depart}|${r.ret ?? ""}|${r.price}`;
  for (const [x, y, what] of [["a1", "a2", "market us vs gb (v2 latest inbound)"], ["d1", "d2", "market us vs gb (LON->WAS)"], ["d5", "d6", "market us vs ar (BUE->WAS)"], ["e1", "e2", "show_to_affiliates false vs true"], ["b1", "b3", "get_latest_prices directions vs prices_for_dates unique=true (OW)"], ["b2", "b4", "same, RT"]]) {
    const X = new Set(S.get(x)!.rows.map(rk)), Y = new Set(S.get(y)!.rows.map(rk));
    const both = [...X].filter((k) => Y.has(k)).length;
    const bx = loadRaw(x)?.body, by = loadRaw(y)?.body;
    const identical = bx !== undefined && JSON.stringify(bx) === JSON.stringify(by);
    p(`- ${x} vs ${y} (${what}): ${X.size} vs ${Y.size} fares, ${both} identical (origin, dest, date, return, price)${identical ? "; response bodies byte-identical" : ""}`);
  }
  // WAS vs IAD, from the spike's own outbound pulls (0 extra calls)
  p();
  p("Spike data (already on disk, 0 calls): WAS vs IAD origin-only pulls, 2026-12..2027-02:");
  p();
  for (const kind of ["rt", "ow"]) {
    let iadTotal = 0, iadInWas = 0, iadCheaperOrEqual = 0;
    for (const m of ["2026-12", "2027-01", "2027-02"]) {
      const load = (o: string) => {
        const f = `${OUT}/raw/outbound_${o}_${m}_${kind}.json`;
        if (!existsSync(f)) return [];
        const j = JSON.parse(readFileSync(f, "utf8"));
        return (j.payload as any[]).flatMap((pg) => rowsOf(pg));
      };
      const W = load("WAS"), I = load("IAD");
      const k2 = (r: Row) => `${r.destAirport}|${r.depart}|${r.ret ?? ""}|${r.airline}|${r.price}`;
      const wk = new Set(W.filter((r) => r.originAirport === "IAD").map(k2));
      const best = new Map<string, number>();
      for (const r of W) best.set(cityOf(r.destination), Math.min(best.get(cityOf(r.destination)) ?? Infinity, r.price!));
      iadTotal += I.length;
      iadInWas += I.filter((r) => wk.has(k2(r))).length;
      iadCheaperOrEqual += I.filter((r) => (best.get(cityOf(r.destination)) ?? Infinity) <= r.price!).length;
    }
    p(`- ${kind.toUpperCase()}: IAD rows ${iadTotal}; present verbatim in WAS ${iadInWas} (${Math.round((100 * iadInWas) / Math.max(1, iadTotal))}%); destination covered by WAS at equal-or-lower price ${iadCheaperOrEqual} (${Math.round((100 * iadCheaperOrEqual) / Math.max(1, iadTotal))}%)`);
  }
  // b: cells per call
  p();
  p("## b. Destination cells per call (outbound, " + MONTH + ")");
  p();
  for (const id of ["b1", "b2", "b3", "b4"]) {
    const s = S.get(id)!;
    p(`- ${id}: ${s.cells} cells, ${s.intlCities} intl cities, ${s.intlCountries} intl countries from ${s.n} rows`);
  }
  // a/c/d/i: inbound origin lists
  p();
  p("## Inbound international origins by probe");
  p();
  for (const pr of PROBES.filter((x) => x.dir === "in")) {
    const s = S.get(pr.id)!;
    const byCity = new Map<string, number>();
    for (const r of s.rows) {
      const c = countryOf(r.originAirport ?? r.origin);
      if (c && !US_LIKE.has(c)) {
        const k = cityOf(r.originAirport ?? r.origin);
        byCity.set(k, Math.min(byCity.get(k) ?? Infinity, r.price ?? Infinity));
      }
    }
    const list = [...byCity.entries()].sort((a, b) => a[1] - b[1]).map(([c, v]) => `${c} $${v}`);
    p(`- **${pr.id}** (${pr.params.market}): ${list.length ? list.slice(0, 40).join(", ") + (list.length > 40 ? `, ... (+${list.length - 40})` : "") : "none"}`);
  }
  // f: month coverage & RT
  p();
  p("## f. grouped_prices month coverage");
  p();
  for (const id of ["f1", "f2", "f3"]) {
    const s = S.get(id)!;
    const months = [...new Set(s.rows.map((r) => r.depart?.slice(0, 7)))].sort();
    p(`- ${id}: ${s.n} rows, months ${months.join(", ") || "none"}; rows with return date (RT): ${s.rt}`);
  }
  // Preserve the hand-written decision section, if any.
  const MARK = "<!-- decision -->";
  const prev = existsSync(REPORT) ? readFileSync(REPORT, "utf8") : "";
  const keep = prev.includes(MARK) ? prev.slice(prev.indexOf(MARK)) : `${MARK}\n\n## Decision\n\n(pending)\n`;
  p();
  writeFileSync(REPORT, L.join("\n") + "\n" + keep);
  console.log(`wrote ${REPORT}`);
}

if (!REPORT_ONLY) {
  try {
    await runProbes();
  } catch (e) {
    console.error(`ABORTED: ${(e as Error).message}`);
  }
}
writeReport();
