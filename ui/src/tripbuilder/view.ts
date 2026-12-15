// Trip builder results: hero total, why line, savings note, ticket timeline, alternatives, region
// ranking, flex grid and the sticky Save bar (Design spec 19 §19.3 with the overrides in
// docs/trip-builder-spec.md §7.1). Nothing here is an estimate: every price is a real observed fare
// from the engine's Itinerary, and a trip that isn't fully priced is never drawn.
import { esc, extLink } from "../dom";
import { aviasalesUrl, formatDateRange, formatPrice, seenText } from "../format";
import type { FlexCell, FlexGrid, Itinerary, MonthCell, RegionRow, TripResult, TripSpec } from "../../../src/tripbuilder/types";
import { dayLabel } from "./parse";
import { verifyRowHtml, type TripQuery, type VerifyLive } from "../verify-live";

export type CityName = (code: string) => string;

const HOME = new Set(["WAS", "BWI", "IAD", "DCA"]);
const isHome = (c: string) => HOME.has(c);

// ---- copy helpers --------------------------------------------------------------------------------

/** "+$58" / "−$12" (true minus). */
export function signed(n: number): string {
  const r = Math.round(n);
  if (r === 0) return "$0";
  return (r > 0 ? "+$" : "−$") + Math.abs(r).toLocaleString("en-US");
}

/** Extra one-way drive, rounded to 5 minutes: 1.3 h -> "1h 20m", 3 h -> "3h", 0.75 h -> "45m" (same as tb-engine). */
export function driveText(hours: number): string {
  const mins = Math.round((hours * 60) / 5) * 5;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

/**
 * The savings note (spec §7.1 canonical copy): "Fly from SAT instead of AUS · save $212 after 1h 20m drive".
 * netUsd is already net of the round-trip drive at $25/h; null below the $100 bar (§5.4). The engine
 * owns the string on Itinerary.savingsNote; this is the same template, for tests and for the engine to match.
 */
export function savingsNote(o: { dir: "from" | "into"; alt: string; preferred: string; netUsd: number; extraDriveHours: number }, minNet = 100): string | null {
  if (o.netUsd < minNet) return null;
  return `Fly ${o.dir} ${o.alt} instead of ${o.preferred} · save $${Math.round(o.netUsd).toLocaleString("en-US")} after ${driveText(o.extraDriveHours)} drive`;
}

/** Stops in order (not home), deduplicated: ["HNL", "OSA"]. */
export function stopsOf(it: Itinerary): string[] {
  const out: string[] = [];
  for (const l of it.legs) if (!isHome(l.to) && out.at(-1) !== l.to) out.push(l.to);
  return out;
}

/** "Hawaii + Osaka": stop names joined by "+", max 2 then "+N" (Design §19.3.1). */
export function titleOf(it: Itinerary, name: CityName): string {
  const names = [...new Set(stopsOf(it).map(name))];
  return names.length > 2 ? `${names.slice(0, 2).join(" + ")} +${names.length - 2}` : names.join(" + ");
}

export function tripDates(it: Itinerary): { start: string; end: string } {
  return { start: it.legs[0].depart, end: it.legs.at(-1)!.depart };
}

export const ticketsText = (n: number) => (n === 1 ? "1 ticket" : `${n} tickets`);

/** "May 1–4 · 1 ticket" (+ " · 2 travelers"). */
export function subLine(it: Itinerary, travelers: number): string {
  const d = tripDates(it);
  const parts = [formatDateRange(d.start, d.end), ticketsText(it.ticketCount)];
  if (travelers > 1) parts.push(`${travelers} travelers`);
  return parts.join(" · ");
}

/** What an alternative changes against the pick, in the trip's own words. */
export function diffLabel(pick: Itinerary, alt: Itinerary, name: CityName): string {
  const a = stopsOf(pick);
  const b = stopsOf(alt);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i] && b[i]) return a[i] ? `${name(b[i])} instead of ${name(a[i])}` : `Adds ${name(b[i])}`;
  }
  const homeA = code(pick.legs[0], "from");
  const homeB = code(alt.legs[0], "from");
  if (homeA !== homeB) return `From ${homeB} instead of ${homeA}`;
  if (pick.legs[0].depart !== alt.legs[0].depart) return `Leave ${dayLabel(alt.legs[0].depart)}`;
  const ea = tripDates(pick).end;
  const eb = tripDates(alt).end;
  if (ea !== eb) return `Home ${dayLabel(eb)}`;
  if (pick.ticketCount !== alt.ticketCount) return ticketsText(alt.ticketCount);
  return "Other flights, same dates";
}

// ---- timeline ------------------------------------------------------------------------------------

/** Airport code for a leg end: the fare's airport when the fare touches that city (a round trip's return
 * leg reverses the fare), else the city code. */
function code(l: Itinerary["legs"][number], side: "from" | "to"): string {
  const city = side === "from" ? l.from : l.to;
  const f = l.fare;
  if (f.from === city && f.fromAirport) return f.fromAirport;
  if (f.to === city && f.toAirport) return f.toAirport;
  return city;
}

function provenance(t: Itinerary["tickets"][number], it: Itinerary): string {
  const f = it.legs[t.legs[0]].fare;
  const parts = [seenText(f.seenDaysAgo)];
  if (f.airline) parts.push(f.airline);
  parts.push(t.kind === "round-trip" ? "round trip" : "one way");
  if (f.stops >= 0) parts.push(f.stops === 0 ? "nonstop" : f.stops === 1 ? "1 stop" : `${f.stops} stops`);
  return parts.filter(Boolean).join(" · ");
}

function ticketRow(it: Itinerary, ti: number, travelers: number): string {
  const t = it.tickets[ti];
  const first = it.legs[t.legs[0]];
  const codes =
    t.kind === "round-trip"
      ? `${esc(code(first, "from"))} ⇄ ${esc(code(first, "to"))}`
      : t.legs.map((li, k) => (k === 0 ? `${esc(code(it.legs[li], "from"))} → ${esc(code(it.legs[li], "to"))}` : ` → ${esc(code(it.legs[li], "to"))}`)).join("");
  const av = aviasalesUrl(first.fare.link);
  const links = `${extLink(av ?? first.checkLiveUrl, "Check live ↗", "link small")}${av ? extLink(first.checkLiveUrl, "Compare ↗", "link small compare") : ""}`;
  const shown = t.priceUsd * travelers;
  const old = first.fare.seenDaysAgo >= 1;
  return `<li class="tb-ticket" data-tb="leg" data-ti="${ti}">
    <span class="tb-tl"><span class="tb-codes">${codes}</span><span class="tb-prov${old ? " old" : ""}">${esc(provenance(t, it))}</span></span>
    <span class="tb-tr"><span class="tb-lprice">${esc(formatPrice(shown))}</span>${links}</span>
  </li>`;
}

function nodeRow(label: string, date: string, kind: "home" | "stop" | "explore", note = ""): string {
  return `<li class="tb-node-row ${kind}"><span class="tb-ring" aria-hidden="true"></span><span class="tb-place">${esc(label)}</span><span class="tb-ndate">${esc(date)}${
    note ? ` · ${esc(note)}` : ""
  }</span></li>`;
}

/**
 * The rail: Home, then each leg in order. A ticket row sits where its first leg is (one row per ticket,
 * a round trip is one row); a later leg of the same ticket gets a slim "on ticket N" line.
 * Self-transfers get their overnight line.
 */
export function timelineHtml(it: Itinerary, travelers: number, name: CityName): string {
  const rows: string[] = [];
  rows.push(nodeRow(`Home · ${code(it.legs[0], "from")}`, dayLabel(it.legs[0].depart), "home"));
  const seenTicket = new Set<number>();
  it.legs.forEach((l, i) => {
    if (!seenTicket.has(l.ticket)) {
      seenTicket.add(l.ticket);
      rows.push(ticketRow(it, l.ticket, travelers));
    } else {
      rows.push(`<li class="tb-cont"><span class="tb-codes small">${esc(code(l, "from"))} → ${esc(code(l, "to"))}</span><span class="tb-ndate">${esc(dayLabel(l.depart))} · on ticket ${l.ticket + 1}</span></li>`);
    }
    for (const x of it.selfTransfers.filter((s) => s.afterLeg === i)) rows.push(`<li class="tb-transfer">${esc(x.note)}</li>`);
    const next = it.legs[i + 1];
    if (isHome(l.to)) {
      rows.push(nodeRow(`Home · ${code(l, "to")}`, dayLabel(l.depart), "home"));
    } else {
      const stay = next ? nightsBetween(l.depart, next.depart) : null;
      rows.push(nodeRow(`${name(l.to)} · ${l.to}`, dayLabel(l.depart), "stop", stay != null ? `${stay} ${stay === 1 ? "night" : "nights"}` : ""));
    }
  });
  return `<ol class="tb-timeline">${rows.join("")}</ol>`;
}

function nightsBetween(a: string, b: string): number | null {
  const d = Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(d) && d >= 0 ? d : null;
}

// ---- flex grid -----------------------------------------------------------------------------------

export type Heat = "cheapest" | "h1" | "h2" | "h3" | "h4" | "blank";

/** Design §19.3.6 heat rule: delta from the cheapest cell. */
export function heatOf(total: number | null, cheapest: number | null): Heat {
  if (total == null || cheapest == null) return "blank";
  const d = total - cheapest;
  if (d <= 0) return "cheapest";
  if (d <= 40) return "h1";
  if (d <= 100) return "h2";
  if (d <= 200) return "h3";
  return "h4";
}

/** At most 5 night columns, centred on the pick's column (or the cheapest when there is no pick). */
export function gridWindow(g: FlexGrid, pickKey: string | null): number[] {
  const n = g.nights.length;
  if (n <= 5) return g.nights.map((_, i) => i);
  let center = -1;
  g.cells.forEach((row) => row.forEach((c, j) => (pickKey && c.key === pickKey ? (center = j) : 0)));
  if (center < 0) {
    let best = Infinity;
    g.cells.forEach((row) => row.forEach((c, j) => (c.totalUsd != null && c.totalUsd < best ? ((best = c.totalUsd), (center = j)) : 0)));
  }
  if (center < 0) center = Math.floor(n / 2);
  const start = Math.max(0, Math.min(n - 5, center - 2));
  return [0, 1, 2, 3, 4].map((k) => start + k);
}

const nightsCol = (n: number) => `${n} ${n === 1 ? "night" : "nights"}`;

export interface GridModel {
  grid: FlexGrid;
  pickKey: string | null;
  /** keys the sheet can swap to (best + alternatives) */
  usable: Set<string>;
  preview: { out: string; nights: number } | null;
  pickTotal: number | null;
  travelers: number;
}

export function gridHtml(m: GridModel): string {
  const g = m.grid;
  const cols = gridWindow(g, m.pickKey);
  const all = g.cells.flat().filter((c) => c.totalUsd != null) as (FlexCell & { totalUsd: number })[];
  const head = `<div class="tb-ghead"><div><h2 class="tb-title">Flex dates</h2><div class="tb-hsub">Departure date × nights ${esc(g.stayOf)}</div></div><button type="button" class="close" data-tb="grid-close" aria-label="Close">×</button></div>`;
  if (!all.length) return `<div class="tb-grid-sheet">${head}<div class="empty"><div class="empty-sub">Not enough fares for those dates yet</div></div></div>`;
  const cheapest = Math.min(...all.map((c) => c.totalUsd));
  const cells = g.outDates
    .map((out, i) => {
      const row = cols
        .map((j) => {
          const c = g.cells[i]?.[j];
          const n = g.nights[j];
          if (!c || c.totalUsd == null)
            return `<span class="tb-cell blank" role="gridcell" aria-label="${esc(`${dayLabel(out)}, ${nightsCol(n)}, no complete trip`)}">—</span>`;
          const heat = heatOf(c.totalUsd, cheapest);
          const pick = !!m.pickKey && c.key === m.pickKey;
          const prev = m.preview?.out === out && m.preview.nights === n;
          const vo = `${dayLabel(out)}, ${nightsCol(n)}, ${c.totalUsd.toLocaleString("en-US")} dollars${heat === "cheapest" ? ", cheapest" : ""}${
            m.pickTotal != null && !pick ? `, ${signed(c.totalUsd - m.pickTotal).replace("−", "minus ")} vs your pick` : ""
          }`;
          return `<button type="button" role="gridcell" class="tb-cell ${heat}${pick ? " pick" : ""}${prev ? " preview" : ""}" data-tb="cell" data-out="${out}" data-n="${n}" aria-label="${esc(vo)}">${Math.round(
            c.totalUsd,
          ).toLocaleString("en-US")}</button>`;
        })
        .join("");
      return `<div class="tb-grow" role="row"><span class="tb-rhead">${esc(dayLabel(out))}</span>${row}</div>`;
    })
    .join("");
  const colHead = `<div class="tb-grow tb-chead"><span class="tb-rhead"></span>${cols.map((j) => `<span class="tb-colh">${esc(nightsCol(g.nights[j]))}</span>`).join("")}</div>`;
  const legend = `<div class="tb-legend"><span><i class="sw cheapest"></i>Cheapest</span><span><i class="sw pick"></i>Your pick</span>${
    m.travelers > 1 ? `<span class="tb-lright">Total for ${m.travelers} travelers</span>` : ""
  }</div>`;
  let hint = "";
  if (m.preview) {
    const c = g.cells[g.outDates.indexOf(m.preview.out)]?.[g.nights.indexOf(m.preview.nights)];
    if (c?.totalUsd != null) {
      const delta = m.pickTotal != null ? `${signed(c.totalUsd - m.pickTotal)} vs your pick` : "";
      const use = c.key && m.usable.has(c.key) && c.key !== m.pickKey ? `<button type="button" class="tb-use" data-tb="use" data-key="${esc(c.key)}">Use this</button>` : "";
      hint = `<div class="tb-ghint"><span>${esc(dayLabel(m.preview.out))} · ${esc(nightsCol(m.preview.nights))}</span><b>${esc(formatPrice(c.totalUsd))}</b><span class="muted">${esc(delta)}</span>${use}</div>`;
    }
  }
  return `<div class="tb-grid-sheet">${head}<div class="tb-grid" role="grid">${colHead}${cells}</div>${legend}${hint}</div>`;
}

// ---- region ranking ------------------------------------------------------------------------------

/** Rows shown before "N more" in a long country list (Anywhere covers 200 countries). */
export const REGION_ROWS = 8;

export function regionHtml(rows: RegionRow[], country: (cc: string) => string): string {
  // One country isn't a ranking, and a list of "No complete trip yet" helps nobody: show the priced ones.
  if (rows.length < 2) return "";
  const sorted = [...rows].sort((a, b) => a.rankUsd - b.rankUsd);
  const priced = sorted.filter((r) => r.bestTotalUsd != null);
  if (priced.length < 2) return "";
  const shown = priced.slice(0, REGION_ROWS);
  const more = sorted.length - shown.length;
  const top = sorted.find((r) => r.bestTotalUsd != null)?.bestTotalUsd ?? null;
  return `<div class="caption">By country</div><ol class="tb-region">${shown
    .map((r) => {
      const right =
        r.bestTotalUsd == null
          ? `<span class="muted">No complete trip yet</span>`
          : top != null && r.bestTotalUsd !== top
            ? `<b>${esc(signed(r.bestTotalUsd - top))}</b><span class="muted">${esc(formatPrice(r.bestTotalUsd))}</span>`
            : `<b>${esc(formatPrice(r.bestTotalUsd))}</b>`;
      return `<li${r.key ? ` data-tb="use" data-key="${esc(r.key)}"` : ""}><span>${esc(country(r.country))}</span><span class="tb-rr">${right}</span></li>`;
    })
    .join("")}</ol>${more > 0 ? `<div class="footnote muted">${more} more ${more === 1 ? "country" : "countries"} with no complete trip from real fares yet.</div>` : ""}`;
}

/** No whole multi-stop trip yet: each stop on its own, as a whole DC round trip from real fares. */
export function stopsAloneHtml(rows: NonNullable<TripResult["stopsAlone"]>, name: CityName): string {
  return `<div class="tb-altcap"><span class="caption">Each stop on its own, from DC and back</span></div><ol class="tb-region">${rows
    .map((r) => {
      const it = r.best;
      const right = it
        ? `<span class="muted">${esc(name(it.legs[0].to))} · ${esc(dayLabel(it.legs[0].depart))}</span><b>${esc(formatPrice(it.totalUsd))}</b>`
        : `<span class="muted">No complete trip yet</span>`;
      return `<li><span>${esc(r.label)}</span><span class="tb-rr">${right}</span></li>`;
    })
    .join("")}</ol>`;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Cheapest real whole trip per month, as a row of tappable months; tapping one searches that month. */
export function monthsHtml(cells: MonthCell[], loose: boolean, current: string | null): string {
  if (!cells.some((c) => c.bestTotalUsd != null)) return "";
  const low = Math.min(...cells.filter((c) => c.bestTotalUsd != null).map((c) => c.bestTotalUsd!));
  return `<div class="tb-altcap"><span class="caption">Cheapest by month${loose ? " · nearest stay length" : ""}</span></div><ol class="tb-months">${cells
    .map((c) => {
      const name = MONTH_SHORT[+c.month.slice(5, 7) - 1];
      const on = c.month === current ? " on" : "";
      if (c.bestTotalUsd == null) return `<li class="tb-mo none${on}"><span>${name}</span><span>—</span></li>`;
      return `<li><button type="button" class="tb-mo${c.bestTotalUsd === low ? " low" : ""}${on}" data-tb="month" data-month="${esc(c.month)}" aria-label="${esc(
        `${name}: whole trip from ${Math.round(c.bestTotalUsd)} dollars. Search ${name}.`,
      )}"><span>${name}</span><b>${esc(formatPrice(c.bestTotalUsd))}</b></button></li>`;
    })
    .join("")}</ol>`;
}

/** "Nothing real in your dates. The closest real trip leaves 12 days later and is 9 nights." */
export function shiftedText(sh: NonNullable<TripResult["shifted"]>): string {
  const parts: string[] = [];
  if (sh.days !== 0) parts.push(`leaves ${Math.abs(sh.days)} ${Math.abs(sh.days) === 1 ? "day" : "days"} ${sh.days < 0 ? "earlier" : "later"}`);
  if (sh.nights != null) parts.push(`is ${sh.nights} ${sh.nights === 1 ? "night" : "nights"}`);
  const head = sh.days !== 0 ? "Nothing real fits your dates." : "Nothing real fits that stay length.";
  return parts.length ? `${head} The closest real trip ${parts.join(" and ")}.` : head;
}

// ---- the sheet -----------------------------------------------------------------------------------

export interface ResultsModel {
  spec: TripSpec;
  state: "loading" | "ready" | "error";
  result: TripResult | null;
  /** the itinerary on show (best by default, or a swapped-in alternative) */
  chosenKey: string | null;
  saved: "no" | "pending" | "watching";
  whyOpen: boolean;
  error?: string;
  name: CityName;
  country: (cc: string) => string;
  /** Verify live (FLAGS.verifyLive): the device's checker once it says it's set up, else null */
  live?: Pick<VerifyLive, "ready" | "state"> | null;
}

/**
 * The live search that checks a whole planner trip: one round-trip ticket, or "2 tickets" (a one-way out and a
 * one-way home). Null for anything else, and when a fare lacks its airports, because the live check matches
 * exact airports and a city code would read as "gone".
 */
export function itineraryTripQuery(it: Itinerary): TripQuery | null {
  const ap = (l: Itinerary["legs"][number]) => (l.fare.fromAirport && l.fare.toAirport ? { from: l.fare.fromAirport, to: l.fare.toAirport, date: l.depart } : null);
  if (it.tickets.length === 1 && it.tickets[0].kind === "round-trip") {
    const first = it.legs[it.tickets[0].legs[0]];
    const leg = ap(first);
    if (!leg || !first.fare.return) return null;
    return { kind: "rt", legs: [leg], ret: first.fare.return };
  }
  if (it.tickets.length === 2 && it.tickets.every((t) => t.kind === "one-way" && t.legs.length === 1)) {
    const a = ap(it.legs[it.tickets[0].legs[0]]);
    const b = ap(it.legs[it.tickets[1].legs[0]]);
    return a && b ? { kind: "ow2", legs: [a, b] } : null;
  }
  return null;
}

/** "Verify live" under the trip, for one traveller (the live price is per person). */
function verifyBlock(it: Itinerary, m: ResultsModel): string {
  if (!m.live || m.live.ready !== true || m.spec.travelers !== 1) return "";
  const t = itineraryTripQuery(it);
  if (!t) return "";
  const perPerson = it.tickets.reduce((a, x) => a + x.priceUsd, 0);
  return `<div class="tb-verify">${verifyRowHtml(t, perPerson, m.live, 'data-tb="verify"')}</div>`;
}

export function allItineraries(r: TripResult | null): Itinerary[] {
  if (!r?.best) return [];
  const all = [r.best, ...r.alternatives];
  for (const x of r.countryPicks ?? []) if (!all.some((y) => y.key === x.key)) all.push(x);
  return all;
}

export function chosen(m: Pick<ResultsModel, "result" | "chosenKey">): Itinerary | null {
  const all = allItineraries(m.result);
  return all.find((x) => x.key === m.chosenKey) ?? all[0] ?? null;
}

/** "Save it and Antipode pulls HNL → Osaka tonight." */
export function waitingBody(r: TripResult, name: CityName): string {
  // A hop between two stops is what's usually missing on a multi-stop trip, so name that one first.
  const w = r.waitingFor.find((x) => !isHome(x.from) && !isHome(x.to)) ?? r.waitingFor[0];
  if (!w) return "Antipode hasn't seen real fares that make this whole trip yet. Try other dates or a looser stay.";
  return `Antipode hasn't seen a real fare for ${name(w.from)} → ${name(w.to)} yet. Save it and it's priced as soon as one shows up.`;
}

/** Saved trip without a complete price: "Waiting for a real fare on HNL → OSA". */
export function waitingStatus(r: TripResult): string | null {
  if (r.best) return null;
  const w = r.waitingFor[0];
  return w ? `Waiting for a real fare on ${w.from} → ${w.to}` : "Waiting for real fares";
}

function saveBar(m: ResultsModel, total: number | null): string {
  const label = m.saved === "watching" ? "Watching" : m.saved === "pending" ? "Saved · watching from tonight" : "Save trip";
  return `<div class="tb-savebar">${
    total != null ? `<span class="tb-sbtotal"><b>${esc(formatPrice(total))}</b><span>${m.spec.travelers > 1 ? `${m.spec.travelers} travelers` : "total"}</span></span>` : `<span class="tb-sbtotal muted">Not priced yet</span>`
  }<button type="button" class="tb-save${m.saved === "no" ? "" : " done"}" data-tb="save" ${m.saved === "no" ? "" : 'aria-disabled="true"'}>${
    m.saved === "no" ? "" : `<span class="tb-bell" aria-hidden="true"></span>`
  }${esc(label)}</button></div>`;
}

/** "Fares seen Dec 13. Check live before you book." */
export function footerText(r: TripResult | null): string {
  const d = r?.dataAsOf?.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d ?? "") ? `Fares seen ${dayLabel(d!)}. Check live before you book.` : "Fares Antipode saw recently. Check live before you book.";
}

export function resultsHtml(m: ResultsModel): string {
  const close = `<button type="button" class="close" data-tb="close" aria-label="Close">×</button>`;
  if (m.state === "loading") {
    const stops = m.spec.segments.length;
    return `<div class="tb-results loading"><div class="tb-top"><div class="tb-tblock"><h2 class="tb-rtitle">${esc(m.spec.label)}</h2><div class="tb-hsub">Searching real fares</div></div><span class="tb-hero">—</span>${close}</div>
      <div class="skeleton">${Array.from({ length: stops + 1 }, () => `<div class="sk-row"><i></i><i></i><i></i></div>`).join("")}</div></div>`;
  }
  const r = m.result;
  if (m.state === "error" && !r) {
    return `<div class="tb-results"><div class="tb-top"><div class="tb-tblock"><h2 class="tb-rtitle">${esc(m.spec.label)}</h2></div>${close}</div>
      <div class="footnote">${esc(m.error ?? "Couldn't price this trip")} · <button type="button" class="link" data-tb="retry">Retry</button></div></div>`;
  }
  const it = chosen(m);
  if (!r || !it) {
    return `<div class="tb-results none"><div class="tb-top"><div class="tb-tblock"><h2 class="tb-rtitle">No complete trip from real fares yet</h2><div class="tb-body">${esc(
      r ? waitingBody(r, m.name) : "",
    )}</div></div>${close}</div>
      <button type="button" class="link small" data-tb="edit-trip">Edit trip</button>
      ${r?.stopsAlone?.length ? stopsAloneHtml(r.stopsAlone, m.name) : ""}
    ${r?.months ? monthsHtml(r.months, !!r.monthsLoose, null) : ""}
    ${saveBar(m, null)}</div>`;
  }
  const total = it.totalUsd;
  const best = r.best!;
  const why = it.key === best.key ? it.why : `${diffLabel(best, it, m.name)}: ${signed(it.totalUsd - best.totalUsd)} vs the pick`;
  const alts = allItineraries(r)
    .filter((x) => x.key !== it.key)
    .slice(0, 3);
  const altHtml = alts.length
    ? `<div class="tb-altcap"><span class="caption">Alternatives</span>${r.grid ? `<button type="button" class="tb-flexlink" data-tb="grid">Flex dates ›</button>` : ""}</div>
      <ol class="tb-alts">${alts
        .map((a) => {
          const d = a.totalUsd - total;
          return `<li><button type="button" class="tb-alt" data-tb="use" data-key="${esc(a.key)}"><span class="tb-alabel">${esc(diffLabel(it, a, m.name))}</span><span class="tb-adelta${
            d < 0 ? " down" : ""
          }">${esc(signed(d))}</span><span class="tb-atotal">${esc(formatPrice(a.totalUsd))}</span></button></li>`;
        })
        .join("")}</ol>`
    : r.grid
      ? `<div class="tb-altcap"><span class="caption"></span><button type="button" class="tb-flexlink" data-tb="grid">Flex dates ›</button></div>`
      : "";
  const separate = it.ticketCount > 1 ? `<div class="footnote muted">${esc(ticketsText(it.ticketCount))}, booked separately: if one flight is delayed, the next ticket isn't protected.</div>` : "";
  const notes = r.notes.length ? `<div class="footnote muted">${r.notes.map(esc).join("<br>")}</div>` : "";
  const stale = m.state === "error" ? `<div class="footnote">${esc(m.error ?? "Couldn't refresh")} · <button type="button" class="link" data-tb="retry">Retry</button></div>` : "";
  return `<div class="tb-results">
    <div class="tb-top"><div class="tb-tblock"><h2 class="tb-rtitle">${esc(titleOf(it, m.name))}</h2><div class="tb-hsub">${esc(subLine(it, m.spec.travelers))}</div></div>
      <span class="tb-hero" aria-label="${esc(`Total ${Math.round(total).toLocaleString("en-US")} dollars, ${ticketsText(it.ticketCount)}. Check live before booking.`)}">${esc(formatPrice(total))}</span>${close}</div>
    ${why ? `<button type="button" class="tb-why${m.whyOpen ? " open" : ""}" data-tb="why"><b>Why this pick</b><span>${esc(why)}</span></button>` : ""}
    ${it.savingsNote ? `<button type="button" class="tb-savings" data-tb="savings"><span class="tb-car" aria-hidden="true"></span><span>${esc(it.savingsNote)}</span></button>` : ""}
    ${r.shifted ? `<div class="tb-shifted" role="note">${esc(shiftedText(r.shifted))}</div>` : ""}
    ${timelineHtml(it, m.spec.travelers, m.name)}
    ${verifyBlock(it, m)}
    ${separate}
    ${altHtml}
    ${r.region ? regionHtml(r.region, m.country) : ""}
    ${r.months ? monthsHtml(r.months, !!r.monthsLoose, it.legs[0].depart.slice(0, 7)) : ""}
    ${notes}${stale}
    <div class="footnote muted">${esc(footerText(r))}</div>
    ${saveBar(m, total)}
  </div>`;
}

/** Points for the globe: home, each stop in order, home (numbers on the arcs come from the order). */
export function routeCities(it: Itinerary): string[] {
  const out = [it.legs[0].from];
  for (const l of it.legs) out.push(l.to);
  return out;
}
