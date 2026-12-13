// Shared Travelpayouts fetch helper.
// - Token only ever goes in the X-Access-Token header. Never in URLs, logs, errors or files.
// - Every request carries currency=usd and an explicit market (default "us", never "ru").
//   The API falls back to ru-market data when market is omitted, so it is never omitted.
// - Retries HTTP 429 with exponential backoff.
// - Throttles to at most 5 request starts per rolling second.
// - Counts every outbound request (retries included) and aborts before reaching maxRequests.

export const BASE_URL = "https://api.travelpayouts.com";
export const CURRENCY = "usd";
export const DEFAULT_MARKET = "us";

export type Params = Record<string, string | number | boolean | undefined>;

export interface ClientOptions {
  token: string;
  fetchImpl?: typeof fetch;
  maxRequests?: number; // hard cap: request number maxRequests is never sent
  maxPerSecond?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  log?: (line: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class RequestCapError extends Error {}

/** Market code: 2 lower-case letters, never "ru". Missing -> DEFAULT_MARKET (always written to the URL). */
export function normalizeMarket(m: unknown): string {
  const v = String(m ?? DEFAULT_MARKET).toLowerCase();
  if (!/^[a-z]{2}$/.test(v)) throw new Error(`market must be a 2-letter code, got ${m}`);
  if (v === "ru") throw new Error("market ru is not allowed");
  return v;
}

export function buildUrl(path: string, params: Params): string {
  if (params.currency !== undefined && String(params.currency).toLowerCase() !== CURRENCY) {
    throw new Error(`param currency must be ${CURRENCY}, got ${params.currency}`);
  }
  const market = normalizeMarket(params.market);
  for (const k of Object.keys(params)) {
    if (/token/i.test(k)) throw new Error("token must not be passed as a query param");
  }
  const url = new URL(path, BASE_URL);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  url.searchParams.set("currency", CURRENCY);
  url.searchParams.set("market", market);
  return url.toString();
}

/** Throws if the response body looks like it is priced in RUB or for the ru market. */
export function assertNotRub(body: unknown): void {
  const bad = (o: any) =>
    o && typeof o === "object" &&
    ((typeof o.currency === "string" && o.currency.toLowerCase() === "rub") ||
      (typeof o.market === "string" && o.market.toLowerCase() === "ru"));
  if (bad(body)) throw new Error("response has currency RUB or market ru");
  // Walk data/prices up to 3 levels deep (REST arrays, date-keyed maps, GraphQL alias -> rows).
  const walk = (node: unknown, depth: number) => {
    if (depth > 3 || !node || typeof node !== "object") return;
    for (const it of Array.isArray(node) ? node : Object.values(node)) {
      if (bad(it)) throw new Error("response item has currency RUB or market ru");
      walk(it, depth + 1);
    }
  };
  walk((body as any)?.data, 0);
  walk((body as any)?.prices, 0);
}

export function createClient(opts: ClientOptions) {
  const {
    token,
    fetchImpl = fetch,
    maxRequests = 300,
    maxPerSecond = 5,
    maxRetries = 4,
    baseBackoffMs = 1000,
    now = () => Date.now(),
    sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  } = opts;
  if (!token) throw new Error("TRAVELPAYOUTS_TOKEN is not set");

  const redact = (s: string) => (token ? s.split(token).join("[REDACTED]") : s);
  const log = (line: string) => (opts.log ?? console.log)(redact(line));
  const starts: number[] = [];
  let count = 0;
  const loggedUrls: string[] = [];

  async function throttle() {
    while (starts.length >= maxPerSecond) {
      const wait = starts[starts.length - maxPerSecond] + 1000 - now();
      if (wait <= 0) break;
      await sleep(wait);
    }
    starts.push(now());
    if (starts.length > maxPerSecond * 2) starts.splice(0, starts.length - maxPerSecond);
  }

  async function get(path: string, params: Params): Promise<any> {
    return (await request(path, params)).body;
  }

  /** POST a JSON body (GraphQL). currency/market still go on the URL so every call carries them. */
  async function post(path: string, params: Params, json: unknown): Promise<{ body: any; headers: Headers }> {
    return request(path, params, json);
  }

  async function request(path: string, params: Params, json?: unknown): Promise<{ body: any; headers: Headers }> {
    const url = buildUrl(path, params);
    if (url.includes(token)) throw new Error("refusing to send: URL contains token");
    const method = json === undefined ? "GET" : "POST";
    const payload = json === undefined ? undefined : JSON.stringify(json);
    if (payload?.includes(token)) throw new Error("refusing to send: body contains token");
    for (let attempt = 0; ; attempt++) {
      if (count + 1 >= maxRequests) {
        throw new RequestCapError(`request cap reached (${count} sent, cap ${maxRequests})`);
      }
      await throttle();
      count++;
      loggedUrls.push(redact(url));
      log(`#${count} ${method} ${url}`);
      let res: Response;
      try {
        const headers: Record<string, string> = { "X-Access-Token": token, "Accept-Encoding": "gzip" };
        if (payload !== undefined) headers["Content-Type"] = "application/json";
        res = await fetchImpl(url, { method, headers, body: payload });
      } catch (e) {
        throw new Error(redact(`network error for ${url}: ${(e as Error).message}`));
      }
      if (res.status === 429 && attempt < maxRetries) {
        const backoff = baseBackoffMs * 2 ** attempt;
        log(`  429, backing off ${backoff}ms`);
        await sleep(backoff);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new Error(redact(`HTTP ${res.status} for ${url}: ${text.slice(0, 300)}`));
      let body: any;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error(redact(`non-JSON response for ${url}: ${text.slice(0, 200)}`));
      }
      assertNotRub(body);
      return { body, headers: res.headers };
    }
  }

  /** page=1.. until a page's data is empty or maxPages reached. */
  async function paginate(path: string, params: Params, maxPages: number): Promise<{ pages: any[]; rows: any[]; hitCap: boolean }> {
    const pages: any[] = [];
    const rows: any[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const body = await get(path, { ...params, page });
      pages.push(body);
      const data: any[] = Array.isArray(body?.data) ? body.data : [];
      if (data.length === 0) return { pages, rows, hitCap: false };
      rows.push(...data);
    }
    return { pages, rows, hitCap: true };
  }

  return {
    get,
    post,
    request,
    paginate,
    redact,
    get count() {
      return count;
    },
    loggedUrls,
  };
}
