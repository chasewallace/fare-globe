// Builds the two US state files from us-atlas (Census Bureau cartographic state boundaries, 2017 edition,
// via the ISC-licensed us-atlas@3.0.1 package; see docs/us-states.md for the license check):
//
//   ui/data/us-states-10m.json   TopoJSON, one geometry per state (50), id = postal code, properties.name.
//                                DC, the territories and the nation outline are dropped, unused arcs pruned.
//   data/us-city-states.json     Travelpayouts city code -> state, for every US city in data/geo.json whose
//                                point is inside a state, or within NEAR_KM of one (coastal points that the
//                                simplified 1:10m outline leaves in the sea, e.g. Key West, Kekaha).
//
//   npx tsx scripts/build-us-states.ts path/to/us-atlas/states-10m.json
//
// us-atlas is not a dependency: fetch the tarball once (registry.npmjs.org/us-atlas/-/us-atlas-3.0.1.tgz)
// and point this script at its states-10m.json. Re-run only when data/geo.json gains US cities.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { geoContains } from "d3-geo";
import { feature } from "topojson-client";
import { US_STATES } from "../src/us-states";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const NEAR_KM = 40;

interface Topo {
  type: "Topology";
  transform: { scale: [number, number]; translate: [number, number] };
  arcs: number[][][];
  objects: Record<string, { type: string; geometries: { type: string; id: string; arcs: any; properties?: { name?: string } }[] }>;
  bbox?: number[];
}

/** The 50 states only, ids as postal codes, arcs renumbered to the ones still used. */
export function trimTopology(src: Topo): Topo {
  const fips = new Map(US_STATES.map((s) => [s.fips, s]));
  const geoms = src.objects.states.geometries.filter((g) => fips.has(g.id));
  if (geoms.length !== 50) throw new Error(`expected 50 states, found ${geoms.length}`);
  const used = new Map<number, number>();
  const remap = (i: number) => {
    const k = i < 0 ? ~i : i;
    if (!used.has(k)) used.set(k, used.size);
    const j = used.get(k)!;
    return i < 0 ? ~j : j;
  };
  const walk = (a: any): any => (Array.isArray(a) ? a.map(walk) : remap(a));
  const states = geoms.map((g) => {
    const s = fips.get(g.id)!;
    return { type: g.type, id: s.code, arcs: walk(g.arcs), properties: { name: s.name } };
  });
  const arcs = [...used.entries()].sort((x, y) => x[1] - y[1]).map(([k]) => src.arcs[k]);
  return { type: "Topology", transform: src.transform, objects: { states: { type: "GeometryCollection", geometries: states } }, arcs };
}

/** Points on circles of 5..NEAR_KM km around [lng, lat], nearest first. */
function rings(lng: number, lat: number): [number, number][][] {
  const out: [number, number][][] = [];
  for (const km of [5, 10, 20, 30, NEAR_KM]) {
    const dLat = km / 111.2;
    const dLng = km / (111.2 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    const ring: [number, number][] = [];
    for (let a = 0; a < 360; a += 30) ring.push([lng + dLng * Math.cos((a * Math.PI) / 180), lat + dLat * Math.sin((a * Math.PI) / 180)]);
    out.push(ring);
  }
  return out;
}

export function cityStates(topo: Topo, places: Record<string, [string, string, number, number, string]>): Record<string, string> {
  const fc = feature(topo as any, topo.objects.states as any) as unknown as { features: { id: string; geometry: any }[] };
  const at = (p: [number, number]) => fc.features.find((f) => geoContains(f as any, p))?.id ?? null;
  const out: Record<string, string> = {};
  for (const [code, [city, cc, lat, lon]] of Object.entries(places)) {
    if (city !== code || cc !== "US") continue; // city rows only
    let st = at([lon, lat]);
    if (!st) {
      for (const ring of rings(lon, lat)) {
        const hits = new Map<string, number>();
        for (const p of ring) {
          const s = at(p);
          if (s) hits.set(s, (hits.get(s) ?? 0) + 1);
        }
        if (hits.size) {
          st = [...hits].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
          break;
        }
      }
    }
    if (st) out[code] = st;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

function main() {
  const srcPath = process.argv[2];
  if (!srcPath) throw new Error("usage: tsx scripts/build-us-states.ts path/to/us-atlas/states-10m.json");
  const topo = trimTopology(JSON.parse(readFileSync(srcPath, "utf8")));
  writeFileSync(join(root, "ui", "data", "us-states-10m.json"), JSON.stringify(topo) + "\n");
  const geo = JSON.parse(readFileSync(join(root, "data", "geo.json"), "utf8"));
  const cities = cityStates(topo, geo.places);
  writeFileSync(
    join(root, "data", "us-city-states.json"),
    JSON.stringify(
      {
        source: "us-atlas@3.0.1 states-10m.json (Census Bureau cartographic state boundaries, 2017) x data/geo.json",
        rule: `US city rows of data/geo.json; state containing the city point, else the state most hit on the nearest ring of points ${NEAR_KM} km or less away`,
        cities,
      },
      null,
      1,
    ) + "\n",
  );
  const n = Object.keys(cities).length;
  console.log(`us-states: 50 states, ${topo.arcs.length} arcs; ${n} US cities mapped to a state`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
