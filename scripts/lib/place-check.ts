// Wrong places (Audit 1, 4.3; Audit 4 C67): an airport or city whose coordinates sit over 500 km outside its own
// country's outline (Natural Earth 1:50m, world-atlas, already installed). BVA and ZWS had latitude and longitude
// swapped, and SHO (Eswatini) sat in South Korea. Node only: reads world-atlas and ui/data/iso-3166.json.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { geoContains, geoDistance } from "d3-geo";
import { feature } from "topojson-client";

export const WRONG_KM = 500;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** Features with no ISO numeric id in Natural Earth (same table as ui/scripts/prepare.mjs). */
const BY_NAME: Record<string, string> = { Kosovo: "XK", Somaliland: "SO", "N. Cyprus": "CY" };

type Ring = [number, number][];
let outlines: Map<string, { type: string; coordinates: unknown }[]> | null = null;
function countryOutlines() {
  if (outlines) return outlines;
  const require = createRequire(import.meta.url);
  const iso = JSON.parse(readFileSync(resolve(ROOT, "ui/data/iso-3166.json"), "utf8")).countries as { num: string; cc: string }[];
  const byNum = new Map(iso.map((c) => [c.num, c.cc]));
  const topo = JSON.parse(readFileSync(require.resolve("world-atlas/countries-50m.json"), "utf8"));
  const fc = feature(topo, topo.objects.countries) as unknown as { features: { id?: string; properties?: { name?: string }; geometry: { type: string; coordinates: unknown } }[] };
  outlines = new Map();
  for (const f of fc.features) {
    const cc = (f.id != null ? byNum.get(String(f.id)) : undefined) ?? BY_NAME[f.properties?.name ?? ""];
    if (cc && f.geometry) (outlines.get(cc) ?? outlines.set(cc, []).get(cc)!).push(f.geometry);
  }
  return outlines;
}

/** km from a point to its country's outline: 0 inside, null when the outline isn't known. */
export function kmOutside(cc: string, lat: number, lon: number): number | null {
  const gs = countryOutlines().get(cc);
  if (!gs?.length) return null;
  const p: [number, number] = [lon, lat];
  if (gs.some((g) => geoContains(g as never, p))) return 0;
  let min = Infinity;
  for (const g of gs) {
    const polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Ring[][];
    for (const poly of polys) for (const ring of poly) for (const v of ring) min = Math.min(min, geoDistance(p, v) * 6371);
  }
  return min;
}

export type Places = Record<string, [string, string, number, number, string]>;
/** Every listed code (default: all) that sits over WRONG_KM outside its own country. */
export function wrongPlaces(places: Places, codes: Iterable<string> = Object.keys(places)): { code: string; km: number }[] {
  const out: { code: string; km: number }[] = [];
  for (const code of new Set(codes)) {
    const p = places[code];
    if (!p) continue;
    const d = kmOutside(p[1], p[2], p[3]);
    if (d !== null && d > WRONG_KM) out.push({ code, km: Math.round(d) });
  }
  return out.sort((a, b) => a.code.localeCompare(b.code));
}

/** Coordinates checked by hand (A1 4.3). AMR had also lost its minus sign, so swapping it back would put it in the sea. */
export const PLACE_OVERRIDES: Record<string, [number, number]> = { BVA: [49.4303, 2.0953], ZWS: [48.7836, 9.1817], AMR: [36.8344, -2.4561] };

/**
 * The overrides, then any other wrong place falls back to its own city's coordinates when that city is a
 * different, right place. Returns what changed and what is still wrong (no right city to fall back to).
 */
export function fixPlaces(places: Places): { overridden: string[]; fellBack: string[]; stillWrong: string[] } {
  const overridden: string[] = [];
  for (const [code, [lat, lon]] of Object.entries(PLACE_OVERRIDES)) if (places[code]) {
    places[code] = [places[code][0], places[code][1], lat, lon, places[code][4]];
    overridden.push(code);
  }
  const fellBack: string[] = [], stillWrong: string[] = [];
  for (const { code } of wrongPlaces(places)) {
    const p = places[code], city = places[p[0]];
    const ok = city && p[0] !== code && city[1] === p[1] && (kmOutside(city[1], city[2], city[3]) ?? Infinity) <= WRONG_KM;
    if (ok) {
      places[code] = [p[0], p[1], city[2], city[3], p[4]];
      fellBack.push(code);
    } else stillWrong.push(code);
  }
  return { overridden, fellBack, stillWrong };
}
