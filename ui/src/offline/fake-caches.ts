// In-memory CacheStorage for tests (enough of the API for snapshot.ts and the service worker).
export class FakeCache {
  store = new Map<string, Response>();
  constructor(private fetcher?: (url: string) => Promise<Response>) {}
  async addAll(urls: string[]) {
    if (!this.fetcher) throw new Error("no network in this fake");
    for (const u of urls) await this.put(u, await this.fetcher(u));
  }
  private key(r: RequestInfo | URL) {
    const u = new URL(typeof r === "string" ? r : r instanceof URL ? r.href : r.url, "https://antipode.test/");
    return u.pathname + u.search;
  }
  async match(r: RequestInfo | URL, opts?: { ignoreSearch?: boolean }) {
    let k = this.key(r);
    if (opts?.ignoreSearch) k = k.split("?")[0];
    return this.store.get(k)?.clone();
  }
  async put(r: RequestInfo | URL, res: Response) {
    this.store.set(this.key(r), res.clone());
  }
  async delete(r: RequestInfo | URL) {
    return this.store.delete(this.key(r));
  }
}

export class FakeCaches {
  map = new Map<string, FakeCache>();
  fetcher?: (url: string) => Promise<Response>;
  async open(name: string) {
    if (!this.map.has(name)) this.map.set(name, new FakeCache(this.fetcher));
    return this.map.get(name)!;
  }
  async has(name: string) {
    return this.map.has(name);
  }
  async keys() {
    return [...this.map.keys()];
  }
  async delete(name: string) {
    return this.map.delete(name);
  }
  async match(r: RequestInfo | URL) {
    for (const c of this.map.values()) {
      const hit = await c.match(r);
      if (hit) return hit;
    }
    return undefined;
  }
  get api() {
    return this as unknown as CacheStorage;
  }
}
