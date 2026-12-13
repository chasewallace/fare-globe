// Sample-data adapter: answers /api/* paths from ui/fixtures/*.json, the way the Worker would.
// Loaded lazily, only in fixtures mode. asOf is shifted to "2h ago" so the age text looks real.
import { countryName } from "./countries";
import type { CheapestResponse, CombosResponse, CountryResponse, Fare, GlobeResponse } from "./types";

const files = import.meta.glob("../fixtures/*.json");

async function load<T>(name: string): Promise<T | null> {
  const key = `../fixtures/${name}.json`;
  const loader = files[key];
  if (!loader) return null;
  const mod = (await loader()) as { default: T };
  return structuredClone(mod.default);
}

const asOf = () => new Date(Date.now() - 2 * 3600 * 1000).toISOString();

function months(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 24) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

const inRange = (date: string, from?: string | null, to?: string | null) =>
  !from || !to || (date.slice(0, 7) >= from && date.slice(0, 7) <= to);

async function globeFor(from: string | null, to: string | null): Promise<GlobeResponse> {
  if (!from || !to) return (await load<GlobeResponse>("globe"))!;
  const merged: GlobeResponse = { asOf: asOf(), countries: {} };
  for (const ym of months(from, to)) {
    const g = await load<GlobeResponse>(`globe-${ym}`);
    if (!g) continue;
    for (const [cc, v] of Object.entries(g.countries)) {
      const cur = merged.countries[cc]?.cheapest ?? null;
      const next = v.cheapest;
      if (!merged.countries[cc] || (next && (!cur || next.price < cur.price))) merged.countries[cc] = { cheapest: next };
    }
  }
  if (!Object.keys(merged.countries).length) return (await load<GlobeResponse>("globe"))!;
  return merged;
}

export async function handleFixture(path: string): Promise<unknown> {
  // Simulate a little network latency so loading states are exercised.
  await new Promise((r) => setTimeout(r, 120));
  const url = new URL(path, "https://fixtures.local/");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const p = url.pathname;

  if (p === "/globe") {
    const g = await globeFor(from, to);
    return { ...g, asOf: asOf() } satisfies GlobeResponse;
  }
  if (p === "/cheapest") {
    const limit = Number(url.searchParams.get("limit") ?? 50);
    let fares: Fare[];
    if (from && to) {
      const g = await globeFor(from, to);
      fares = Object.values(g.countries)
        .map((v) => v.cheapest)
        .filter((f): f is Fare => !!f)
        .sort((a, b) => a.price - b.price);
    } else {
      fares = (await load<CheapestResponse>("cheapest"))!.fares;
    }
    return { asOf: asOf(), fares: fares.slice(0, limit) } satisfies CheapestResponse;
  }
  const m = p.match(/^\/country\/([A-Za-z]{2})$/);
  if (m) {
    const cc = m[1].toUpperCase();
    const file = await load<CountryResponse>(`country-${cc}`);
    const g = await globeFor(from, to);
    const cheapest = g.countries[cc]?.cheapest ?? null;
    if (file) {
      let fares = file.fares.filter((f) => inRange(f.depart, from, to));
      if (!fares.length && cheapest) fares = [cheapest];
      return { ...file, fares, asOf: asOf() } satisfies CountryResponse;
    }
    return {
      asOf: asOf(),
      country: { cc, name: countryName(cc) },
      fares: cheapest ? [cheapest] : [],
      facts: null,
    } satisfies CountryResponse;
  }
  if (p === "/combos") {
    const cc = (url.searchParams.get("country") ?? "").toUpperCase();
    const file = await load<CombosResponse>(`combos-${cc}`);
    return { asOf: asOf(), combos: file?.combos ?? [] } satisfies CombosResponse;
  }
  throw new Error(`No sample data for ${path}`);
}
