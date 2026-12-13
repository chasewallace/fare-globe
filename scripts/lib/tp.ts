// Shared Travelpayouts fetch helper.
// - Token only ever goes in the X-Access-Token header. Never in URLs, logs, errors or files.
// - Every request carries currency=usd and market=us.
// - Retries HTTP 429 with exponential backoff.
// - Throttles to at most 5 request starts per rolling second.
// - Counts every outbound request (retries included) and aborts before reaching maxRequests.

export const BASE_URL = "https://api.travelpayouts.com";
export const REQUIRED_PARAMS = { currency: "usd", market: "us" } as const;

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

export function buildUrl(path: string, params: Params): string {
  for (const [k, v] of Object.entries(REQUIRED_PARAMS)) {
    const given = params[k];
    if (given !== undefined && String(given).toLowerCase() !== v) {
      throw new Error(`param ${k} must be ${v}, got ${given}`);
    }
  }
  for (const k of Object.keys(params)) {
    if (/token/i.test(k)) throw new Error("token must not be passed as a query param");
  }
  const url = new URL(path, BASE_URL);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  for (const [k, v] of Object.entries(REQUIRED_PARAMS)) url.searchParams.set(k, v);
  return url.toString();
}

/** Throws if the response body looks like it is priced in RUB or for the ru market. */
export function assertNotRub(body: unknown): void {
  const bad = (o: any) =>
    o && typeof o === "object" &&
    ((typeof o.currency === "string" && o.currency.toLowerCase() === "rub") ||
      (typeof o.market === "string" && o.market.toLowerCase() === "ru"));
  if (bad(body)) throw new Error("response has currency RUB or market ru");
  const data = (body as any)?.data;
  const items = Array.isArray(data) ? data : data && typeof data === "object" ? Object.values(data) : [];
  for (const it of items) if (bad(it)) throw new Error("response item has currency RUB or market ru");
  const prices = (body as any)?.prices;
  if (Array.isArray(prices)) for (const it of prices) if (bad(it)) throw new Error("response item has currency RUB or market ru");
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
    const url = buildUrl(path, params);
    if (url.includes(token)) throw new Error("refusing to send: URL contains token");
    for (let attempt = 0; ; attempt++) {
      if (count + 1 >= maxRequests) {
        throw new RequestCapError(`request cap reached (${count} sent, cap ${maxRequests})`);
      }
      await throttle();
      count++;
      loggedUrls.push(redact(url));
      log(`#${count} GET ${url}`);
      let res: Response;
      try {
        res = await fetchImpl(url, { headers: { "X-Access-Token": token, "Accept-Encoding": "gzip" } });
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
      return body;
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
    paginate,
    redact,
    get count() {
      return count;
    },
    loggedUrls,
  };
}
