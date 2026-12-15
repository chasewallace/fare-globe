// Trip postcard (FLAGS.postcard): a 1080 x 1350 picture of one real fare, for sharing. A globe turned to
// show the great-circle route from Washington to the destination, the city, the whole-trip price, the dates,
// nights and distance, and when the fare was seen. Pure: returns an SVG string (no DOM), so it is tested
// as text and rasterized in the browser by index.ts.
import { geoDistance, geoGraticule10, geoInterpolate, geoOrthographic, geoPath } from "d3-geo";
import type { Feature, Geometry } from "geojson";

export const W = 1080;
export const H = 1350;
const R = 6371;
const FONT = `-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Helvetica Neue', Helvetica, Arial, sans-serif`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface PostcardInput {
  price: number;
  depart: string;
  return: string;
  originAirport: string;
  destAirport: string;
  destName: string;
  countryName: string;
  twoTickets: boolean;
  seenDaysAgo: number | null;
  /** [lat, lng] */
  from: [number, number];
  /** [lat, lng] */
  to: [number, number];
  land: Feature<Geometry>[];
  /** accent for the route and price */
  color?: string;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Paths to one decimal place (about a fifth of the size, invisible at 1080 px). */
const trim = (d: string) => d.replace(/(\.\d)\d+/g, "$1");
const day = (d: string) => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;

export function nightsBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** "Mar 3 – Mar 17, 2027" (years shown once, or on both ends when they differ). */
export function dateLine(depart: string, ret: string): string {
  const y1 = depart.slice(0, 4);
  const y2 = ret.slice(0, 4);
  return y1 === y2 ? `${day(depart)} – ${day(ret)}, ${y1}` : `${day(depart)}, ${y1} – ${day(ret)}, ${y2}`;
}

/** Great-circle km between two [lat, lng] points. */
export function kmBetween(a: [number, number], b: [number, number]): number {
  return geoDistance([a[1], a[0]], [b[1], b[0]]) * R;
}

export function seenLine(n: number | null): string {
  if (n == null || !Number.isFinite(n) || n < 0) return "Real fare from the latest snapshot";
  const when = n === 0 ? "today" : n === 1 ? "yesterday" : `${Math.floor(n)} days ago`;
  return `Real fare seen ${when}. Prices move, so check live before you book.`;
}

/** Shrink a title's font so it fits the card's width (rough width per character for the system font). */
export function fitSize(text: string, max: number, width = W - 160, perChar = 0.56): number {
  return Math.max(44, Math.min(max, Math.floor(width / (Math.max(1, text.length) * perChar))));
}

export function postcardSvg(p: PostcardInput): string {
  const color = p.color ?? "#ffb347";
  const a: [number, number] = [p.from[1], p.from[0]];
  const b: [number, number] = [p.to[1], p.to[0]];
  const mid = geoInterpolate(a, b)(0.5);
  const cx = W / 2;
  const cy = 560;
  const r = 380;
  const proj = geoOrthographic()
    .translate([cx, cy])
    .scale(r)
    .rotate([-mid[0], -mid[1]])
    .clipAngle(90)
    .precision(0.6);
  const path = geoPath(proj);
  const land = trim(p.land.map((f) => path(f) ?? "").join(""));
  const grat = trim(path(geoGraticule10()) ?? "");
  const route = path({ type: "LineString", coordinates: [a, b] }) ?? "";
  const pa = proj(a);
  const pb = proj(b);
  const km = Math.round(kmBetween(p.from, p.to));
  const nights = nightsBetween(p.depart, p.return);
  const title = p.destName;
  const tSize = fitSize(title, 104);
  const cSize = fitSize(p.countryName, 38, W - 160, 0.52);
  const priceText = `$${Math.round(p.price).toLocaleString("en-US")}`;
  const kind = p.twoTickets ? "2 tickets" : "round trip";
  const pin = (pt: [number, number] | null, fill: string, label: string, dy: number) =>
    pt
      ? `<circle cx="${pt[0].toFixed(1)}" cy="${pt[1].toFixed(1)}" r="13" fill="${fill}" stroke="#0b1530" stroke-width="5"/>
         <text x="${pt[0].toFixed(1)}" y="${(pt[1] + dy).toFixed(1)}" text-anchor="middle" font-size="30" font-weight="700" fill="#ffffff" stroke="#0b1530" stroke-width="8" paint-order="stroke">${xml(label)}</text>`
      : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${xml(FONT)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#101d3f"/><stop offset="1" stop-color="#050a18"/></linearGradient>
    <radialGradient id="sea" cx="0.38" cy="0.32" r="0.8"><stop offset="0" stop-color="#2a5fa8"/><stop offset="1" stop-color="#0d2550"/></radialGradient>
    <radialGradient id="halo" cx="0.5" cy="0.5" r="0.5"><stop offset="0.78" stop-color="#5b8cff" stop-opacity="0.35"/><stop offset="1" stop-color="#5b8cff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <text x="80" y="104" font-size="30" font-weight="700" letter-spacing="8" fill="#8fa6d8">ANTIPODE</text>
  <text x="${W - 80}" y="104" text-anchor="end" font-size="30" fill="#8fa6d8">from Washington, DC</text>
  <circle cx="${cx}" cy="${cy}" r="${r + 46}" fill="url(#halo)"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#sea)"/>
  <path d="${grat}" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1.5"/>
  <path d="${land}" fill="#d9e4f5" fill-opacity="0.9" stroke="#0d2550" stroke-width="1"/>
  <path d="${route}" fill="none" stroke="${xml(color)}" stroke-opacity="0.35" stroke-width="22" stroke-linecap="round"/>
  <path d="${route}" fill="none" stroke="${xml(color)}" stroke-width="7" stroke-linecap="round" stroke-dasharray="2 16"/>
  ${pin(pa, "#ffffff", p.originAirport, -30)}
  ${pin(pb, color, p.destAirport, -30)}
  <text x="80" y="1062" font-size="${tSize}" font-weight="800" fill="#ffffff">${xml(title)}</text>
  <text x="80" y="1114" font-size="${cSize}" fill="#c7d3ee">${xml(p.countryName)}</text>
  <text x="80" y="1222" font-size="112" font-weight="800" fill="${xml(color)}">${xml(priceText)}</text>
  <text x="${W - 80}" y="1172" text-anchor="end" font-size="34" fill="#c7d3ee">${xml(kind)}</text>
  <text x="${W - 80}" y="1220" text-anchor="end" font-size="34" fill="#c7d3ee">whole trip from DC</text>
  <text x="80" y="1276" font-size="34" fill="#ffffff">${xml(dateLine(p.depart, p.return))} · ${nights} night${nights === 1 ? "" : "s"} · ${km.toLocaleString("en-US")} km</text>
  <text x="80" y="1314" font-size="25" fill="#8fa6d8">${xml(seenLine(p.seenDaysAgo))}</text>
</svg>`;
}
