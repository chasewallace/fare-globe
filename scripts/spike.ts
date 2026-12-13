// Day-zero spike: sample pull from the Travelpayouts Data API.
// Run: TRAVELPAYOUTS_TOKEN=... npm run spike   (token is never printed or saved)
import { mkdirSync, writeFileSync, appendFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { createClient, RequestCapError, type Params } from "./lib/tp";

const OUT = "spike-output";
const RAW = `${OUT}/raw`;
const DC = ["WAS", "DCA", "IAD", "BWI"];
const MAX_PAGES = 5; // per paginated query
const MAX_REQUESTS = 300; // hard abort; never reached

const token = process.env.TRAVELPAYOUTS_TOKEN ?? "";
if (!token) {
  console.error("TRAVELPAYOUTS_TOKEN is not set");
  process.exit(1);
}

// --probes: re-run only the density probes, keeping earlier raw files and adding to the request total.
const PROBES_ONLY = process.argv.includes("--probes");
const prevMeta = PROBES_ONLY && existsSync(`${OUT}/meta.json`) ? JSON.parse(readFileSync(`${OUT}/meta.json`, "utf8")) : null;
const prevCount: number = prevMeta?.requestCount ?? 0;

if (!PROBES_ONLY) {
  rmSync(RAW, { recursive: true, force: true });
  writeFileSync(`${OUT}/spike.log`, "");
}
mkdirSync(RAW, { recursive: true });

const client = createClient({
  token,
  maxRequests: MAX_REQUESTS - prevCount, // budget is cumulative across a full run + probe re-runs
  log: (line) => {
    console.log(line);
    appendFileSync(`${OUT}/spike.log`, line + "\n");
  },
});

function months(n: number): string[] {
  const d = new Date();
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1));
    out.push(m.toISOString().slice(0, 7));
  }
  return out;
}

function save(name: string, query: { path: string; params: Params }, payload: unknown) {
  // Query params never contain the token (it only lives in a header); redact anyway as belt and braces.
  const text = client.redact(JSON.stringify({ query, payload }));
  writeFileSync(`${RAW}/${name}.json`, text);
}

const V3 = "/aviasales/v3/prices_for_dates";
const MONTHS: string[] = prevMeta?.months ?? months(3);
const capHits: string[] = prevMeta?.pageCapHits ?? [];
let aborted = "";

async function run() {
  if (!PROBES_ONLY) await pullFares();
  await runProbes();
}

async function pullFares() {
  // a) Outbound: origin only, round-trip and one-way.
  for (const origin of DC) {
    for (const month of MONTHS) {
      for (const oneWay of [false, true]) {
        const params: Params = { origin, departure_at: month, unique: false, sorting: "price", limit: 1000, one_way: oneWay };
        const r = await client.paginate(V3, params, MAX_PAGES);
        const name = `outbound_${origin}_${month}_${oneWay ? "ow" : "rt"}`;
        if (r.hitCap) capHits.push(name);
        save(name, { path: V3, params }, r.pages);
      }
    }
  }
  // b) Inbound one-ways: destination only.
  for (const destination of DC) {
    for (const month of MONTHS) {
      const params: Params = { destination, departure_at: month, unique: false, sorting: "price", limit: 1000, one_way: true };
      const r = await client.paginate(V3, params, MAX_PAGES);
      const name = `inbound_${destination}_${month}`;
      if (r.hitCap) capHits.push(name);
      save(name, { path: V3, params }, r.pages);
    }
  }
}

// c) Density probes.
async function runProbes() {
  const probes: [string, string, Params][] = [
    ["probe_latest", "/v2/prices/latest", { origin: "WAS", one_way: true, period_type: "year", limit: 1000, page: 1, show_to_affiliates: true, sorting: "price" }],
    ["probe_month_matrix", "/v2/prices/month-matrix", { origin: "WAS", destination: "LON", month: `${MONTHS[1]}-01`, show_to_affiliates: true }],
    ["probe_nearest_places", "/v2/prices/nearest-places-matrix", { origin: "WAS", destination: "BUE", depart_date: `${MONTHS[1]}-15`, flexibility: 7, distance: 1000, limit: 7, show_to_affiliates: true }], // API max: limit 7, flexibility 7
  ];
  for (const [name, path, params] of probes) {
    try {
      save(name, { path, params }, await client.get(path, params));
    } catch (e) {
      if (e instanceof RequestCapError) throw e;
      // Probes are informational; record the (already redacted) error and continue.
      save(name, { path, params }, { error: (e as Error).message });
      console.log(`  probe ${name} failed: ${(e as Error).message}`);
    }
  }
}

try {
  await run();
} catch (e) {
  aborted = (e as Error).message;
  console.error(`ABORTED: ${aborted}`);
}

writeFileSync(
  `${OUT}/meta.json`,
  client.redact(
    JSON.stringify(
      {
        ranAt: PROBES_ONLY ? prevMeta?.ranAt : new Date().toISOString(),
        probesRanAt: new Date().toISOString(),
        months: MONTHS,
        maxPages: MAX_PAGES,
        requestCount: prevCount + client.count,
        runs: [...(prevMeta?.runs ?? (prevMeta ? [{ kind: "full", requests: prevCount }] : [])),{ kind: PROBES_ONLY ? "probes" : "full", requests: client.count }],
        pageCapHits: capHits,
        aborted,
      },
      null,
      2,
    ),
  ),
);
console.log(`Outbound requests this run: ${client.count}; spike total: ${prevCount + client.count}`);
if (aborted) process.exit(1);
