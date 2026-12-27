// `By train` from Washington Union Station (Audit 4, 2.5; C149, C151, C152). Links to Amtrak's own pre-filled
// search, and nothing else: a train row never shows a price (nobody saw one), never ranks among flights, never
// sets a pin and never reaches the globe. Stations are written `rail:WAS`, `rail:NYP` wherever they could meet a
// flight code, and never go near airportsFor(), fares or geo.json.
import { esc } from "./dom";

// TODO(merge): import from ../../src/rail — Data writes src/rail.ts with exactly this code (Audit 4, Appendix B).
// It isn't on this branch yet, so here is the same code, byte for byte, until the merge swaps this block for:
//   export { STATIONS, amtrakUrl } from "../../src/rail";
// ---- Appendix B: src/rail.ts ------------------------------------------------------------------------------
export const STATIONS = [
  { code: "NYP", city: "New York", state: "NY" }, { code: "PHL", city: "Philadelphia", state: "PA" },
  { code: "BOS", city: "Boston", state: "MA" }, { code: "BAL", city: "Baltimore", state: "MD" },
  { code: "BWI", city: "BWI Airport", state: "MD" }, { code: "WIL", city: "Wilmington", state: "DE" },
  { code: "NWK", city: "Newark", state: "NJ" }, { code: "MET", city: "Metropark", state: "NJ" },
  { code: "STM", city: "Stamford", state: "CT" }, { code: "NHV", city: "New Haven", state: "CT" },
  { code: "PVD", city: "Providence", state: "RI" }, { code: "RVR", city: "Richmond", state: "VA" },
  { code: "NFK", city: "Norfolk", state: "VA" }, { code: "RGH", city: "Raleigh", state: "NC" },
  { code: "CLT", city: "Charlotte", state: "NC" }, { code: "HAR", city: "Harrisburg", state: "PA" },
] as const;

/** Amtrak's own pre-filled search. One direction, one traveler: the page ignores a second date and a passenger count. */
export function amtrakUrl(from: string, to: string, date: string): string | null {
  const known = (c: string) => c === "WAS" || STATIONS.some((s) => s.code === c);
  if (from === to || !known(from) || !known(to) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const list = (v: string) => JSON.stringify([v]);
  return `https://www.amtrak.com/tickets/departure.html?${new URLSearchParams({
    service_date: list(date), from_ticketing_stop_time_id: list(from), to_ticketing_stop_time_id: list(to) })}`;
}
// ---- end of Appendix B ------------------------------------------------------------------------------------

export type Station = (typeof STATIONS)[number];
/** The ten states whose cards get `By train` rows, in Amtrak's order up the corridor and down to the Carolinas. */
export const TRAIN_STATES = ["NY", "PA", "MA", "NJ", "CT", "RI", "DE", "MD", "VA", "NC"] as const;
/** Amtrak's page of recent fares from Washington (Audit 4, 2.1). A link only: its terms ban copying it. */
export const AMTRAK_RECENT = "https://www.amtrak.com/trains-from-washington-dc";
export const UNION_STATION = "rail:WAS";

/** `rail:NYP`. A station never travels as a bare code, because 13 of 16 are flight codes too (BAL is in Turkey). */
export const railKey = (code: string) => `rail:${code}`;
/** The bare Amtrak code from a `rail:` key, or null for anything else (a flight code never passes). */
export const railCode = (key: string): string | null => (/^rail:[A-Z]{3}$/.test(key) ? key.slice(5) : null);
export const stationsIn = (st: string): Station[] => STATIONS.filter((s) => s.state === st);
export const hasTrains = (st: string | null | undefined) => !!st && (TRAIN_STATES as readonly string[]).includes(st);

/** Stations by the city name a planner leg uses ("New York", "Philadelphia", "Boston", ...). */
export function stationForCity(name: string): Station | null {
  const n = name.trim().toLowerCase();
  return STATIONS.find((s) => s.city.toLowerCase() === n) ?? null;
}

/** One station's links: out from Union Station on `out`, and `home` on `back` as its own link (a round trip is two). */
export function trainLinks(code: string, out: string | null, back: string | null): { out: string | null; home: string | null } {
  return {
    out: out ? amtrakUrl("WAS", code, out) : null,
    home: back ? amtrakUrl(code, "WAS", back) : null,
  };
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Sun, Feb 7" for 2027-02-07 (a calendar day, no time zone). */
export function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${WD[t.getUTCDay()]}, ${MO[m - 1]} ${d}`;
}

const link = (href: string | null, label: string, cls = "") =>
  href ? `<a class="train-link${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : "";
export const trainBadge = () => `<span class="train-badge">Train</span>`;

/** One station's lines: the way out, and the way home on its own line with its own link. No price, ever. */
export function stationHtml(s: Station, out: string | null, back: string | null): string {
  const l = trainLinks(s.code, out, back);
  const name = s.city === "BWI Airport" ? "BWI Airport station" : s.city === "New York" ? "New York Penn" : s.city;
  const dates = out
    ? `<div class="train-day"><span class="time">${esc(dayLabel(out))}</span>${link(l.out, "Amtrak ↗")}</div>${
        back ? `<div class="train-day"><span class="time">${esc(dayLabel(back))}, home</span>${link(l.home, "Amtrak ↗")}</div>` : ""
      }`
    : `<div class="train-day"><button type="button" class="link train-pick" data-action="pick-dates">Pick a date</button></div>`;
  return `<li class="train-row" data-rail="${esc(railKey(s.code))}"><div class="train-route">Union Station → ${esc(name)}</div>${dates}</li>`;
}

/** The `By train` block under a card's flights, for a state on the corridor. "" for any other state. */
export function byTrainHtml(st: string | null | undefined, out: string | null, back: string | null): string {
  if (!hasTrains(st)) return "";
  const rows = stationsIn(st!).map((s) => stationHtml(s, out, back)).join("");
  return `<section class="by-train" aria-label="By train"><div class="train-head"><span class="caption">By train</span>${trainBadge()}</div><ol class="train-list">${rows}</ol>${recentLinkHtml()}</section>`;
}

/** `Amtrak's recent fares from Washington ↗`, under every `By train` list. */
export const recentLinkHtml = () =>
  `<div class="train-recent"><a class="train-link" href="${AMTRAK_RECENT}" target="_blank" rel="noopener noreferrer">Amtrak's recent fares from Washington ↗</a></div>`;

/** The `Everywhere` chip's `By train from Union Station` list: the ten states, never a price, never ranked by one. */
export function trainListHtml(stateName: (st: string) => string, out: string | null, back: string | null): string {
  const blocks = TRAIN_STATES.map(
    (st) => `<li class="train-state"><button type="button" class="row row-compact" data-action="state" data-st="${st}"><span class="main"><span class="name">${esc(stateName(st))}</span><span class="sub">${stationsIn(st).length} ${stationsIn(st).length === 1 ? "station" : "stations"}</span></span><span class="right">${trainBadge()}</span></button><ol class="train-list">${stationsIn(st).map((s) => stationHtml(s, out, back)).join("")}</ol></li>`,
  ).join("");
  return `<div class="caption">By train from Union Station</div><div class="footnote muted">Amtrak's own search, with your stations and date filled in. Prices are on Amtrak's site.</div><ol class="train-states">${blocks}</ol>${recentLinkHtml()}`;
}

/** `Or by train` under a Trip Builder flight between DC and a station city (DC to New York, Philadelphia, Boston...). */
export function orByTrainHtml(fromCity: string, toCity: string, date: string | null): string {
  const dc = (c: string) => /^(washington|dc|washington,? dc)$/i.test(c.trim());
  const there = dc(fromCity) ? stationForCity(toCity) : dc(toCity) ? stationForCity(fromCity) : null;
  if (!there) return "";
  const href = date ? (dc(fromCity) ? amtrakUrl("WAS", there.code, date) : amtrakUrl(there.code, "WAS", date)) : null;
  const dir = dc(fromCity) ? `Union Station → ${there.city}` : `${there.city} → Union Station`;
  return `<div class="or-train"><span class="caption">Or by train</span>${trainBadge()}<span class="train-route">${esc(dir)}</span>${
    href ? link(href, "Amtrak ↗") : `<span class="muted">Pick a date</span>`
  }</div>`;
}
