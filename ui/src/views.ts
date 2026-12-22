// Sheet content: the home list (Anywhere / Country / Dates), the country card and the antipode card.
// Every price is a complete trip from DC back to DC, from real observed fares only (no estimates).
// Render functions return HTML strings; main.ts wires the data-action attributes.
import { allCountries, countryInfo, countryName, countryRegion, NOT_A_DESTINATION } from "./countries";
import { esc, extLink } from "./dom";
import {
  asOfText,
  bestMonthsText,
  checkLinks,
  fetchedText,
  formatDateRange,
  formatDelta,
  googleFlightsLink,
  formatPopulation,
  formatPrice,
  isSeenOld,
  joinLanguages,
  monthShort,
  nights,
  nightsLabel,
  optionCheckLiveUrl,
  provenanceText,
  seenTag,
} from "./format";
import { AIRPORT_COORDS, formatKmToGo, kmToGo, ladder } from "./antipode";
import { countryOfAirport, placeSync } from "./geo";
import { countryRef, stateDeptUrl, stopoverPrograms, visaText } from "./ref";
import { optionDelta, pinnedRareFind, rareFindLabel, tagsFor, type Tag } from "./rules";
import { bandFor, colorFor } from "./scale";
import { postcardButtonHtml } from "./postcard";
import { FLAGS } from "../../src/flags";
import { historyFor, historyModel, priceHistoryHtml } from "./history";
import { NO_WAY_HOME, ticketsLabel, type Shown } from "./shown";
import type { DateFilter, Flex } from "./dates";
import type { CountryResponse, Coverage, Fare, GlobeResponse, Option, Structure } from "./types";
import { isVisited } from "./visited";
import { US_STATES, usStateName } from "../../src/us-states";
import { activeMonth, monthChipsHtml, rowLiveHtml, type MonthChip } from "./when";
import { verifyHtml, type VerifyLive } from "./verify-live";
import { fitsPlace, type Filters, type SortPick } from "./filters/model";

// The one flags list lives in src/flags.ts; re-exported here so existing imports keep working.
export { FLAGS };

export type View = "anywhere" | "country" | "dates";


const AIRPORT_NAMES: Record<string, string> = {
  IAD: "Washington Dulles",
  DCA: "Reagan National",
  BWI: "Baltimore/Washington",
};

const STRUCTURE_NAMES: Record<Structure, string> = {
  "round-trip": "Round trip",
  "two-one-ways": "2 tickets: one-way out, one-way home",
};

export function structureName(o: Pick<Option, "structure">): string {
  return STRUCTURE_NAMES[o.structure] ?? o.structure;
}

// ---- shared pieces ----------------------------------------------------------------------------

export function tagHtml(t: Tag): string {
  if (t.kind === "deal") return `<span class="deal"><b>DEAL</b> ${esc(t.text)}</span>`;
  if (t.kind === "stop" && t.country)
    return `<button type="button" class="tag tag-stop" data-action="open" data-cc="${esc(t.country)}">${esc(t.text)}</button>`;
  return `<span class="tag tag-${t.kind}">${esc(t.text)}</span>`;
}

export function fareTags(f: Fare): Tag[] {
  const tags = tagsFor(f, {
    countryOfAirport: FLAGS.layovers ? countryOfAirport : undefined,
    programs: FLAGS.layovers ? stopoverPrograms() : undefined,
  });
  return tags.filter((t) => (t.kind === "deal" ? FLAGS.deals : t.kind === "rare" || t.kind === "unverified" ? FLAGS.rareFind : true));
}

/**
 * "Indicative · as of 2h ago" or "Indicative · seen 3 days ago" (muted), plus a "Check live" link.
 * Old fares are never greyed (spec §8, product rule 1).
 */
export function ageLine(
  asOf: string | null,
  seenDaysAgo: number | null | undefined,
  opts: { url?: string | null; compare?: string | null; extraTags?: Tag[] } = {},
): string {
  const old = isSeenOld(seenDaysAgo);
  const age = old
    ? `<span class="seen">${esc(seenTag(seenDaysAgo ?? 0).replace(/^Seen/, "seen"))}</span>`
    : asOf
      ? `<button type="button" class="age" data-action="age" data-asof="${esc(asOf)}">${esc(asOfText(asOf).replace(/^Indicative · /, ""))}</button>`
      : "";
  const tags = opts.extraTags ?? [];
  return `<div class="ageline"><span>Indicative · </span>${age}${tags.map(tagHtml).join("")}${extLink(
    opts.url,
    "Check live",
    "link checklive",
  )}${extLink(opts.compare, "Compare", "link compare")}</div>`;
}

/** Verify live (FLAGS.verifyLive): the device's checker, set by main.ts once the function says it is set up. */
let liveVerifier: Pick<VerifyLive, "ready" | "state"> | null = null;
export const setLiveVerifier = (v: Pick<VerifyLive, "ready" | "state"> | null) => {
  liveVerifier = v;
};

/** Check live + Compare links for one fare, as ageLine options. */
export const fareLinks = (f: Fare) => {
  const l = checkLinks(f);
  return { url: l.check, compare: l.compare };
};

const placeLatLng = (code: string): [number, number] | null => {
  const p = placeSync(code);
  return p ? [p[0], p[1]] : null;
};

/** "3,625 km to go", or "" when the airport is unknown. */
export function kmLine(f: Fare): string {
  const km = kmToGo(f, placeLatLng);
  return km == null ? "" : `${formatKmToGo(km)} to go`;
}

export const dot = (price: number | null | undefined) => `<span class="band-dot" style="--c:${colorFor(price)}"></span>`;

// ---- home -------------------------------------------------------------------------------------

export interface HomeModel {
  view: View;
  /** each country's complete trip (Country index) */
  shown: Map<string, Shown>;
  /** date filter (null = no dates set) and the segment shown before a depart date is picked */
  dates: DateFilter | null;
  flex: Flex;
  globe: GlobeResponse | null;
  fares: Fare[] | null; // ranked list for Anywhere/Dates
  /** month chips on the Anywhere list (FLAGS.monthPicker); absent = no chips */
  months?: MonthChip[] | null;
  /** each US state's shown fare (FLAGS.usStates on and states.json loaded); listed in the Country index */
  states?: Map<string, Fare | null> | null;
  loading: boolean;
  error: string | null;
  cached: boolean;
  fixtures: boolean;
  /** the shared filter bar's markup (ui/src/filters), shown under the tabs; "" = none */
  filterBar?: string;
  /** an empty list is down to the filters (not the data): say so and offer Reset */
  filtered?: boolean;
  /** Countries tab options from the shared filters */
  index?: IndexOptions;
  /** the active sort's number for a row ("3.1¢/mi"); absent = the default sort, no number */
  metric?: (f: Fare) => string;
  /** "Sorted by …" line over the list when the order isn't the default */
  sortLine?: string;
  /** footnote under the filter bar naming what a filter hides ("10 countries hidden by trip length · Show all") */
  hiddenNote?: string;
  /** the empty state when the filters emptied the list (names the cause and offers fixes) */
  emptyHtml?: string;
}

/** Countries tab: hide countries with no trip that fits, the order, and the wishlist (starred + planner wishes). */
export interface IndexOptions {
  hideUnpriced: boolean;
  /** A–Z, price (either way) or wishlist first */
  sort: SortPick;
  wish: Set<string>;
  /** Where and Regions (shared filters); absent = everywhere */
  place?: Pick<Filters, "where" | "regions">;
  /** the most to spend (shared filters); a dearer trip shows dimmed and counts as no fare for hiding */
  maxPrice: number | null;
}

export function segmented(view: View): string {
  const item = (v: View, label: string) =>
    `<button type="button" role="tab" aria-selected="${view === v}" class="seg-item${view === v ? " on" : ""}" data-action="view" data-view="${v}">${label}</button>`;
  return `<div class="seg" role="tablist" data-view="${view}"><span class="seg-thumb"></span>${item("anywhere", "Anywhere")}${item(
    "country",
    "Country",
  )}${item("dates", "Dates")}</div>`;
}

/** Muted "limited data" tag on a weak price (backend rule in src/coverage.ts). Never hides the fare. */
export const LIMITED_DATA = "limited data";
export function weakTag(f: Pick<Fare, "weak">): string {
  return f.weak ? `<span class="tag tag-limited" title="Only one fare seen, and well above nearby countries">${LIMITED_DATA}</span>` : "";
}

/** Muted "2 tickets" tag on a trip made of a real one-way out and a real one-way home. */
export function ticketsTag(f: Pick<Fare, "trip">): string {
  const t = ticketsLabel(f);
  return t ? `<span class="tag tag-tickets" title="A one-way out and a one-way home, booked separately">${t}</span>` : "";
}

export function homeHtml(m: HomeModel): string {
  const asOf = m.globe?.asOf ?? null;
  const meta = `<div class="meta"><span class="from">From DCA · IAD · BWI</span>${
    asOf
      ? `<button type="button" class="age" data-action="age" data-asof="${esc(asOf)}">${esc(asOfText(asOf))}</button>`
      : ""
  }</div>${
    m.cached && asOf
      ? `<div class="warn"><span class="warn-dot"></span>Couldn't refresh · showing ${esc(asOfText(asOf).replace("Indicative · ", ""))}</div>`
      : ""
  }`;
  let body = "";
  if (m.view === "dates") body += dateSheet(m.dates, m.flex);
  if (m.view === "anywhere" && FLAGS.monthPicker && m.months) body += monthChipsHtml(m.months, activeMonth(m.dates));
  if (m.error && !m.fares) {
    body += `<div class="empty"><div class="empty-title">Couldn't load fares</div><div class="empty-sub">${esc(
      m.error,
    )}</div><button type="button" class="link" data-action="retry">Try again</button></div>`;
  } else if (m.view === "country") {
    body += countryIndex(m.shown, m.globe?.coverage, m.index) + (m.states ? stateIndex(m.states, m.index) : "");
  } else if (m.loading && !m.fares) {
    body += `<div class="footnote">Loading fares…</div>` + skeletonRows(6);
  } else if (m.view === "dates" && !m.dates) {
    body += `<div class="footnote muted">Pick a departure date. Fares are matched on the dates seen in the last snapshot.</div>`;
  } else if (m.fares && !m.fares.length && m.filtered) {
    body +=
      m.emptyHtml ??
      `<div class="empty fb-empty"><div class="empty-title">Nothing fits your filters${m.dates ? " on these dates" : ""}</div><button type="button" class="link" data-action="fb-reset">Reset filters</button></div>`;
  } else if (m.fares && !m.fares.length) {
    body += `<div class="empty"><div class="empty-title">${m.dates ? "Nothing seen for these dates" : "No fares"}</div><div class="empty-sub">${m.dates ? "Try a wider window or another month" : ""}</div></div>`;
  } else if (m.fares) {
    const rare = FLAGS.rareFind ? pinnedRareFind(m.fares) : null;
    if (rare && !m.sortLine) body += rareSlotHtml(rare);
    body += (m.sortLine ?? "") + `<ol class="rank-list">${m.fares.map((f, i) => rowHtml(f, i + 1, m.metric?.(f))).join("")}</ol>`;
  }
  const lists = m.view !== "country" && !(m.view === "dates" && !m.dates);
  return segmented(m.view) + meta + tripEntry() + (m.filterBar ?? "") + (lists ? m.hiddenNote ?? "" : "") + body;
}

/** "Plan a trip" and "Trips" on home, only with the tripBuilder flag on. */
export function tripEntry(): string {
  if (!FLAGS.tripBuilder) return "";
  return `<div class="tb-entry"><button type="button" class="tb-plan" data-action="plan-trip"><span class="tb-mag" aria-hidden="true"></span>Plan a trip</button><button type="button" class="link small" data-action="wishlist">Wishlist</button><button type="button" class="link small" data-action="saved-trips">Trips</button></div>`;
}

function skeletonRows(n: number) {
  return `<div class="skeleton">${Array.from({ length: n }, () => `<div class="sk-row"><i></i><i></i><i></i></div>`).join("")}</div>`;
}

export function rowHtml(f: Fare, rank: number | null, metric = ""): string {
  const tags = fareTags(f).slice(0, 2);
  const sub = `${esc(f.originAirport)} · ${esc(formatDateRange(f.depart, f.return))}`;
  // A US state row (FLAGS.usStates) opens the state card; everything else opens a country.
  const target = f.state ? `data-action="state" data-st="${esc(f.state)}"` : `data-action="open" data-cc="${esc(f.countryCode)}"`;
  // liveCheck: the fare's age on the row, and a live search for the same trip and dates under it (a link
  // can't sit inside the row's button, so it follows it in the same list item).
  const live = FLAGS.liveCheck ? rowLiveHtml(f) : { age: "", link: "" };
  return `<li${live.link ? ` class="has-live"` : ""}><button type="button" class="row" ${target}>
    <span class="rank">${rank ?? "·"}</span>
    <span class="main"><span class="name">${esc(f.state ? usStateName(f.state) : countryName(f.countryCode))}</span><span class="sub">${tags
      .filter((t) => t.kind === "deal")
      .map(tagHtml)
      .join("")}<span>${sub}</span>${tags
      .filter((t) => t.kind !== "deal")
      .map((t) => `<span class="tag tag-${t.kind}">${esc(t.text)}</span>`)
      .join("")}${ticketsTag(f)}${weakTag(f)}${live.age}${metric ? `<span class="metric">${esc(metric)}</span>` : ""}</span></span>
    <span class="right">${dot(f.price)}<span class="price">${esc(formatPrice(f.price))}</span></span>
  </button>${live.link}</li>`;
}

/** The one rare-find row above the ranked list: set apart, no rank number. */
function rareSlotHtml(f: Fare): string {
  const sub = `${esc(f.originAirport)} · ${esc(formatDateRange(f.depart, f.return))}`;
  return `<div class="rare-slot"><div class="caption">${esc(rareFindLabel(f))}</div><ol class="rank-list"><li><button type="button" class="row" data-action="open" data-cc="${esc(
    f.countryCode,
  )}">
    <span class="main"><span class="name">${esc(countryName(f.countryCode))}</span><span class="sub"><span>${sub}</span></span></span>
    <span class="right">${dot(f.price)}<span class="price">${esc(formatPrice(f.price))}</span></span>
  </button></li></ol></div>`;
}

/** Country view: every destination A–Z, with its cheapest complete trip or "No fare". */
/** "Complete trips for 103 of 226 countries with an airport" (coverage is never measured against all 242). */
export function coverageText(c: Coverage | undefined): string {
  if (!c || !c.countriesWithCommercialAirport) return "";
  const n = c.withCompleteTrip ?? c.withRoundTrip;
  return `Complete trips for ${n} of ${c.countriesWithCommercialAirport} countries with an airport`;
}

const priceSort = (a: number | null, b: number | null) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : a - b);

/** Order and hide rows for the Countries tab (pure; tested in filters.test.ts). */
export function indexOrder<T extends { code: string; name: string; price: number | null }>(rows: T[], o?: IndexOptions): T[] {
  if (!o) return rows.slice().sort((a, b) => a.name.localeCompare(b.name));
  const fits = (r: T) => r.price != null && (o.maxPrice == null || r.price <= o.maxPrice);
  let out = o.hideUnpriced ? rows.filter(fits) : rows.slice();
  const p = (r: T) => (fits(r) ? r.price : null);
  const az = (a: T, b: T) => a.name.localeCompare(b.name);
  // No price always goes last, whichever way prices run.
  const byPrice = (a: T, b: T) => (p(a) != null && p(b) != null && o.sort.desc ? p(b)! - p(a)! : priceSort(p(a), p(b)));
  if (o.sort.key === "price") out = out.sort((a, b) => byPrice(a, b) || az(a, b));
  else if (o.sort.key === "wishlist") out = out.sort((a, b) => Number(o.wish.has(b.code)) - Number(o.wish.has(a.code)) || priceSort(p(a), p(b)) || az(a, b));
  else out = out.sort(az);
  return out;
}

function indexPrice(f: Fare | null, o?: IndexOptions): string {
  if (!f) return `<span class="price none">No fare</span>`;
  const over = o?.maxPrice != null && f.price > o.maxPrice;
  return `<span class="price${over ? " over" : ""}"${over ? ` title="Over your price filter"` : ""}>${esc(formatPrice(f.price))}</span>`;
}

function countryIndex(shown: Map<string, Shown>, coverage?: Coverage, o?: IndexOptions): string {
  if (o?.place?.where === "us") return "";
  const list = allCountries()
    .filter((c) => !NOT_A_DESTINATION.has(c.cc) && (!o?.place || fitsPlace(o.place, { countries: [c.cc] })))
    .map((c) => ({ code: c.cc, name: c.name, price: shown.get(c.cc)?.fare?.price ?? null }));
  const ordered = indexOrder(list, o);
  const rows = ordered
    .map((c) => {
      const s = shown.get(c.code);
      const f = s?.fare ?? null;
      const label = f ? ticketsTag(f) + weakTag(f) : s?.noWayHome ? `<span class="tag tag-limited">no way home yet</span>` : "";
      const star = o?.wish.has(c.code) ? `<span class="star-dot" aria-label="On your wishlist">★</span>` : "";
      return `<li><button type="button" class="row row-compact" data-action="open" data-cc="${c.code}">
        <span class="main"><span class="name">${esc(c.name)}${star}</span>${label ? `<span class="sub">${label}</span>` : ""}</span>
        <span class="right">${dot(f?.price)}${indexPrice(f, o)}</span>
      </button></li>`;
    })
    .join("");
  const cov = coverageText(coverage);
  const hidden = list.length - ordered.length;
  const note = hidden ? `<div class="footnote muted">${hidden} ${hidden === 1 ? "country" : "countries"} with no trip that fits your filters hidden</div>` : "";
  const regionNote = o?.place?.regions.length ? `<div class="footnote muted">${list.length} ${list.length === 1 ? "country" : "countries"} in your regions</div>` : "";
  return `<div class="caption">Tap a country on the globe, or pick one</div>${cov && !regionNote ? `<div class="footnote muted">${esc(cov)}</div>` : ""}${regionNote}${note}${
    ordered.length ? `<ol class="rank-list index">${rows}</ol>` : `<div class="empty fb-empty"><div class="empty-title">No country has a trip that fits your filters</div><button type="button" class="link" data-action="fb-reset">Reset filters</button></div>`
  }`;
}

/** US states under the countries (FLAGS.usStates): each state's real round trip or "No fare", same order and hiding. */
function stateIndex(states: Map<string, Fare | null>, o?: IndexOptions): string {
  if (o?.place && !fitsPlace(o.place, { state: "DC", countries: [] })) return "";
  const list = US_STATES.map((st) => ({ code: st.code, name: st.name, price: states.get(st.code)?.price ?? null }));
  const ordered = indexOrder(list, o && { ...o, wish: new Set(), sort: o.sort.key === "wishlist" ? { key: "az", desc: false } : o.sort });
  const rows = ordered
    .map((st) => {
      const f = states.get(st.code) ?? null;
      return `<li><button type="button" class="row row-compact" data-action="state" data-st="${st.code}">
        <span class="main"><span class="name">${esc(st.name)}</span></span>
        <span class="right">${dot(f?.price)}${indexPrice(f, o)}</span>
      </button></li>`;
    })
    .join("");
  const n = [...states.values()].filter(Boolean).length;
  return `<div class="caption">US states</div><div class="footnote muted">Round-trip fares for ${n} of ${US_STATES.length} states</div>${ordered.length ? `<ol class="rank-list index">${rows}</ol>` : ""}`;
}

/**
 * Dates sheet: two native date fields (iOS shows its own picker) and Exact / ±3 days / Whole month / Window.
 * Return is hidden for a whole month, which takes any return. In Window the two fields are From / To: a
 * complete trip leaving on or after From and back by To.
 */
export function dateSheet(f: DateFilter | null, pendingFlex: Flex): string {
  const today = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const min = iso(today);
  const max = iso(new Date(today.getFullYear() + 1, today.getMonth() + 1, 0));
  const flex = f?.flex ?? pendingFlex;
  const field = (key: "d" | "r", label: string, value: string, lo: string) =>
    `<label class="df"><span class="df-label">${label}</span><input type="date" class="df-input" data-date="${key}" value="${esc(value)}" min="${lo}" max="${max}"></label>`;
  const win = flex === "window";
  const showReturn = win || flex !== "month";
  const item = (v: Flex, label: string) =>
    `<button type="button" role="radio" aria-checked="${flex === v}" class="seg-item${flex === v ? " on" : ""}" data-action="flex" data-flex="${v}">${label}</button>`;
  return `<div class="date-sheet"><div class="df-row">${field("d", win ? "From" : "Depart", f?.d ?? "", min)}${
    showReturn ? field("r", win ? "To" : "Return", f?.r ?? "", f?.d ?? min) : ""
  }</div>
    <div class="seg seg-flex" role="radiogroup" aria-label="Date flexibility" data-flex="${flex}"><span class="seg-thumb"></span>${item(0, "Exact")}${item(3, "±3 days")}${item(
      "month",
      "Month",
    )}${item("window", "Window")}</div>${
      win ? `<div class="footnote muted">Leaving on or after From, back by To.</div>` : ""
    }</div>`;
}

// ---- country card -----------------------------------------------------------------------------

export interface CountryModel {
  cc: string;
  /** set when a date filter is on: the cheapest matching fare, the no-match line, and a filter for other rows */
  dated?: { match: Fare | null; nothing: string | null; keep: (f: Fare) => boolean } | null;
  data: CountryResponse | null;
  globeFare: Fare | null; // shown immediately while /api/country loads
  /** a one-way out was seen but no way home (from the globe, until /api/country loads) */
  noWayHome?: boolean;
  asOf: string | null;
  loading: boolean;
  error: string | null;
  cached: boolean;
  moreOpen: boolean;
  /** extra section under the fare and reference rows (the date grid when FLAGS.dateGrid is on) */
  extraHtml?: string;
}

/** Starred countries (ui/src/filters/starred.ts), set by main.ts; the card header shows a ☆/★ toggle. */
let starredNow: Set<string> = new Set();
export const setStarred = (s: Set<string>) => void (starredNow = s);

export function cardHeader(title: string, sub: string, cc: string | null, closeAction = "close"): string {
  const visitedBtn =
    cc && FLAGS.visited && !NOT_A_DESTINATION.has(cc)
      ? `<button type="button" class="visited-toggle${isVisited(cc) ? " on" : ""}" data-action="visited" data-cc="${esc(cc)}" aria-pressed="${isVisited(
          cc,
        )}"><span class="vt-circle"></span>Visited</button>`
      : "";
  const starBtn =
    cc && !NOT_A_DESTINATION.has(cc)
      ? `<button type="button" class="star-toggle${starredNow.has(cc) ? " on" : ""}" data-action="star" data-cc="${esc(cc)}" aria-pressed="${starredNow.has(cc)}" aria-label="Wishlist">${
          starredNow.has(cc) ? "★" : "☆"
        }</button>`
      : "";
  return `<header class="card-head"><div class="titles"><h2>${esc(title)}</h2><div class="sub">${esc(sub)}</div></div>${starBtn}${visitedBtn}<button type="button" class="close card-close" data-action="${closeAction}" aria-label="Close and go back to the list"><span class="cc-x" aria-hidden="true">×</span>Close</button></header>`;
}

function cheapestOf(fares: Fare[]): Fare | null {
  return fares.reduce<Fare | null>((a, f) => (!a || f.price < a.price ? f : a), null);
}

export function countryHtml(m: CountryModel): string {
  const cc = m.cc;
  const info = countryInfo(cc);
  const name = m.data?.country.name || info?.name || cc;
  const facts = m.data?.facts ?? null;
  const flag = facts?.flagEmoji ? `${facts.flagEmoji} ` : "";
  let html = cardHeader(`${flag}${name}`, countryRegion(cc), cc);
  const dated = m.dated ?? null;
  // complete trips only (an older snapshot's bare one-way rows are never a price)
  let fares = (m.data?.fares ?? []).filter((f) => !f.oneWay);
  if (dated) fares = fares.filter(dated.keep);
  const fare = dated ? dated.match : cheapestOf(fares) ?? m.globeFare;
  const asOf = m.data?.asOf ?? m.asOf;

  if (NOT_A_DESTINATION.has(cc)) {
    html += `<div class="nofare"><div class="nofare-title">Home</div><div class="sub">Fares start from Washington (DCA · IAD · BWI)</div></div>`;
    return html;
  }

  if (fare) {
    html += routeLine(fare);
    const n = nights(fare.depart, fare.return);
    const band = bandFor(fare.price);
    html += `<div class="price-row"><div class="pr-left"><div class="dates">${esc(formatDateRange(fare.depart, fare.return, true))}</div><div class="nights">${ticketsTag(fare)}${esc(nightsLabel(n))}${fare.airline ? ` · ${esc(fare.airline)}` : ""}${fare.stops < 0 ? "" : fare.stops ? ` · ${fare.stops} stop${fare.stops > 1 ? "s" : ""}` : " · nonstop"}</div></div>
      <div class="pr-right"><div class="hero-price">${esc(formatPrice(fare.price))}</div><div class="band">${dot(fare.price)}${esc(
        band?.label ?? "",
      )}</div></div></div>`;
    html += ageLine(asOf, fare.seenDaysAgo, fareLinks(fare));
    html += verifyHtml(fare, liveVerifier, FLAGS.verifyLive); // FLAGS.verifyLive only; "" until it is set up
    const km = kmLine(fare);
    html += `<div class="prov">${weakTag(fare)}${esc(provenanceText(fare))}${km ? ` · <span class="kmgo">${esc(km)}</span>` : ""}</div>`;
    if (FLAGS.postcard && !fare.oneWay) html += postcardButtonHtml(fare);
    if (fare.unusual) html += `<div class="soft-flag">Unusually cheap, check live before you plan around it</div>`;
    const tags = fareTags(fare);
    if (tags.length) html += `<div class="tags">${tags.map(tagHtml).join("")}</div>`;
    if (FLAGS.priceHistory) html += priceHistoryHtml(historyModel(historyFor(cc) ?? null, fare, !!dated));
    html += piecesHtml(fare, asOf);
  } else if (dated?.nothing) {
    html += `<div class="nofare"><div class="nofare-title">${esc(dated.nothing)}</div><div class="sub">Clear the dates to see it, or widen the window.</div></div>`;
  } else if (m.loading) {
    html += `<div class="skeleton card-sk"><div class="sk-row"><i></i><i></i></div><div class="sk-row"><i></i><i></i></div></div>`;
  } else if (m.data?.noWayHome ?? m.noWayHome) {
    html += `<div class="nofare"><div class="nofare-title">${esc(NO_WAY_HOME)}</div><div class="sub">A price needs a real fare home to Washington too. Nothing is estimated.</div></div>`;
  } else {
    html += `<div class="nofare"><div class="nofare-title">No recent fare</div><div class="sub">No complete trip from Washington seen lately. The facts below still apply.</div></div>`;
  }
  if (m.cached || (m.error && m.data)) {
    html += `<div class="warn"><span class="warn-dot"></span>Couldn't refresh${asOf ? ` · showing ${esc(asOfText(asOf).replace("Indicative · ", ""))}` : ""}</div>`;
  }

  html += refRows(cc);
  if (m.extraHtml) html += m.extraHtml;

  if (facts) {
    if (facts.summary) html += `<section class="block"><div class="caption">About ${esc(name)}</div><p class="blurb">${esc(facts.summary)}</p></section>`;
    const rows: [string, string][] = [
      ["Capital", facts.capital ?? "—"],
      ["Currency", facts.currency ?? "—"],
      ["Languages", joinLanguages(facts.languages) || "—"],
      ["Population", formatPopulation(facts.population) || "—"],
    ];
    html += `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
  } else if (!m.loading) {
    html += `<div class="footnote muted">No facts for ${esc(name)} yet.</div>`;
  }

  const others = fares.filter((f) => f !== fare && !(fare && f.destAirport === fare.destAirport && f.depart === fare.depart && f.price === fare.price));
  if (others.length || facts?.wikiUrl || fare?.options?.length) {
    if (!m.moreOpen) {
      html += `<button type="button" class="link more" data-action="more">More facts ›</button>`;
    } else {
      html += `<section class="block">`;
      if (fare?.options?.length) html += optionsList(fare.options, asOf);
      if (others.length) {
        html += `<div class="caption">Other cities</div><ol class="rank-list">${others
          .map(
            (f) => `<li class="row static"><span class="main"><span class="name">${esc(f.destCityName)} <span class="code">${esc(f.destAirport)}</span></span><span class="sub">${esc(
              f.originAirport,
            )} · ${esc(formatDateRange(f.depart, f.return))}${ticketsTag(f) ? ` · ${ticketsTag(f)}` : ""}</span>${ageLine(asOf, f.seenDaysAgo, fareLinks(f))}</span><span class="right">${dot(
              f.price,
            )}<span class="price">${esc(formatPrice(f.price))}</span></span></li>`,
          )
          .join("")}</ol>`;
      }
      if (facts?.wikiUrl) html += `<div class="footnote">${extLink(facts.wikiUrl, "Wikipedia ›")}</div>`;
      html += `</section>`;
    }
  }
  return html;
}

function optionsList(options: Option[], asOf: string | null): string {
  const sorted = [...options].sort((a, b) => a.total - b.total);
  const head = sorted[0] ?? null;
  return `<div class="caption">Ticket options</div><ol class="opt-list">${sorted
    .map((o) => {
      const delta = optionDelta(o, head);
      return `<li class="opt"><div class="opt-main"><div class="opt-name">${esc(structureName(o))}</div>${ageLine(asOf, maxSeen(o), {
        url: optionCheckLiveUrl(o),
      })}</div><div class="opt-right"><span class="opt-total">${esc(formatPrice(o.total))}</span>${
        delta != null ? `<span class="delta">${esc(formatDelta(delta))}</span>` : ""
      }</div></li>`;
    })
    .join("")}</ol>`;
}

const maxSeen = (o: Option) => (o.legs.length ? Math.max(...o.legs.map((l) => l.seenDaysAgo ?? 0)) : null);

/**
 * The tickets a "2 tickets" trip is made of: the one-way out and the one-way home, each a real observed
 * fare with its own Check live. A round trip is one ticket, already shown above.
 */
export function piecesHtml(f: Fare, asOf: string | null): string {
  if (f.trip?.kind !== "two-one-ways" || f.trip.pieces.length < 2) return "";
  const ticket = (n: number, p: Fare) =>
    `<li class="ticket"><div class="t-row"><span class="t-n">Ticket ${n}</span><span>${esc(p.originAirport)} → ${esc(p.destAirport)} · ${esc(
      formatDateRange(p.depart, null),
    )}</span><span class="price">${esc(formatPrice(p.price))}</span></div>${ageLine(asOf, p.seenDaysAgo, {
      url: aviasalesOr(p),
    })}</li>`;
  const sum = f.trip.pieces.map((p) => formatPrice(p.price)).join(" + ");
  return `<section class="block pieces"><div class="caption">2 tickets · ${esc(sum)}</div><ol class="tickets">${f.trip.pieces
    .map((p, i) => ticket(i + 1, p))
    .join("")}</ol><div class="footnote muted">Two separate one-way tickets: if the first is late, the second airline doesn't have to rebook you.</div></section>`;
}

/** One ticket's Check live: its Aviasales link when it has one, else a one-way Google Flights search. */
const aviasalesOr = (p: Fare) => checkLinks({ ...p, trip: undefined }).check ?? googleFlightsLink(p);

export function routeLine(f: Fare): string {
  return `<div class="route-line"><div class="rl-end"><div class="code">${esc(f.originAirport)}</div><div class="rl-name">${esc(
    AIRPORT_NAMES[f.originAirport] ?? "Washington",
  )}</div></div><div class="rl-mid"><span class="rl-plane">✈</span></div><div class="rl-end right"><div class="code">${esc(
    f.destAirport,
  )}</div><div class="rl-name">${esc(f.destCityName)}</div></div></div>`;
}

function refRows(cc: string): string {
  const r = countryRef(cc);
  let out = "";
  if (FLAGS.visa) {
    const v = r?.visa;
    const src = v
      ? `<span class="src">US passport · ${extLink(v.url, v.source, "src-link")} · checked ${esc(formatCheckedOn(v.checkedOn))} · ${extLink(
          stateDeptUrl(countryName(cc)),
          "State Dept ›",
          "src-link",
        )}</span>`
      : `<span class="src">US passport · not in our table yet · ${extLink(stateDeptUrl(countryName(cc)), "State Dept ›", "src-link")}</span>`;
    out += `<div><dt>Visa</dt><dd><span class="tag${v ? "" : " tag-unknown"}">${esc(visaText(v))}</span>${
      v?.note ? `<span class="src">${esc(v.note)}</span>` : ""
    }${src}</dd></div>`;
  }
  if (FLAGS.bestMonths) {
    const bm = r?.bestMonths;
    if (bm?.months.length) {
      const set = new Set(bm.months);
      const letters = "JFMAMJJASOND";
      const strip = Array.from(
        { length: 12 },
        (_, i) => `<span class="bm${set.has(i + 1) ? " on" : ""}"><i></i><b>${letters[i]}</b></span>`,
      ).join("");
      const label = bestMonthsText(bm.months.map((m) => m - 1));
      out += `<div><dt>Best months</dt><dd><span class="bm-strip" role="img" aria-label="Best months: ${esc(label)}">${strip}</span><span class="bm-text">Best: ${esc(
        label,
      )}</span><span class="src">${extLink(bm.url, bm.source, "src-link")} · checked ${esc(formatCheckedOn(bm.checkedOn))}</span></dd></div>`;
    } else {
      out += `<div><dt>Best months</dt><dd><span class="tag tag-unknown">Unknown</span></dd></div>`;
    }
  }
  return out ? `<dl class="facts ref">${out}</dl>` : "";
}

/** "2026-12-07" -> "Dec 7, 2026" */
function formatCheckedOn(d: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  return m ? `${monthShort(+m[2] - 1)} ${+m[3]}, ${m[1]}` : d;
}

export function fetchedToast(asOf: string) {
  return fetchedText(asOf);
}

// ---- antipode card ------------------------------------------------------------------------------

export interface AntipodeModel {
  loading: boolean;
  asOf: string | null;
  /** Cheapest fare that lands in Perth, if any */
  perth: Fare | null;
  /** Closest-to-the-antipode priced fare among what is loaded, when there is no Perth fare */
  closest: Fare | null;
  /** Antipode Ladder rungs, cheapest first */
  ladder: LadderRung[];
  /** Antipode progress block (ui/src/progress/), shown under the header when FLAGS.antipodeProgress is on */
  progressHtml?: string;
}

export interface LadderRung {
  price: number;
  km: number;
  name: string; // city name
  cc: string;
  tickets: 1 | 2;
}

/** Fares sorted by km to go (unknown km last). */
export function byKmToGo(fares: Fare[]): Fare[] {
  const km = (f: Fare) => kmToGo(f, placeLatLng) ?? Infinity;
  return [...fares].sort((a, b) => km(a) - km(b) || a.price - b.price);
}

/** Where an airport is: the airport table first (city coordinates are too coarse for the antipode), then places. */
export function airportLatLng(code: string): [number, number] | null {
  return AIRPORT_COORDS[code] ?? placeLatLng(code);
}

/** Antipode Ladder rungs from complete trips: each rung is cheaper or closer than everything else. */
export function ladderRungs(fares: Fare[]): LadderRung[] {
  const pts: LadderRung[] = [];
  for (const f of fares) {
    if (f.oneWay) continue; // a bare one-way is never a price
    const km = kmToGo(f, placeLatLng);
    if (km != null) pts.push({ price: f.price, km, name: f.destCityName, cc: f.countryCode, tickets: f.trip?.kind === "two-one-ways" ? 2 : 1 });
  }
  return ladder(pts);
}

const PERTH = { destAirport: "PER", destCity: "PER" };

export function antipodeHtml(m: AntipodeModel): string {
  let html = cardHeader("Antipode", "38.907° S, 102.963° E · Indian Ocean", null);
  if (FLAGS.antipodeProgress && m.progressHtml) html += m.progressHtml;
  const perthKm = kmToGo(PERTH, placeLatLng);
  const perthKmText = perthKm != null ? `${formatKmToGo(perthKm)} from the antipode` : "";
  if (m.perth) {
    const f = m.perth;
    html += `<div class="price-row"><div class="pr-left"><div class="dates">Perth · ${esc(perthKmText)}</div><div class="nights">${esc(
      formatDateRange(f.depart, f.return, true),
    )} · ${esc(f.airline)}</div></div><div class="pr-right"><div class="hero-price">${esc(formatPrice(f.price))}</div></div></div>`;
    html += ageLine(m.asOf, f.seenDaysAgo, fareLinks(f));
    html += `<div class="prov">${esc(provenanceText(f))}</div>`;
    html += piecesHtml(f, m.asOf);
  } else if (m.loading) {
    html += `<div class="skeleton card-sk"><div class="sk-row"><i></i><i></i></div></div>`;
  } else {
    html += `<div class="nofare"><div class="nofare-title">Perth${perthKmText ? ` · ${esc(perthKmText)}` : ""}</div><div class="sub">No fare seen yet</div></div>`;
    const c = m.closest;
    if (c) {
      const km = kmLine(c);
      html += `<button type="button" class="row closest" data-action="open" data-cc="${esc(c.countryCode)}"><span class="main"><span class="sub">Closest priced</span><span class="name">${esc(
        c.destCityName,
      )} ${esc(formatPrice(c.price))} ${esc(ticketsLabel(c) || "round trip")}${km ? ` · ${esc(km)}` : ""}</span></span></button>`;
      html += ageLine(m.asOf, c.seenDaysAgo, fareLinks(c));
    }
  }
  if (FLAGS.ladder && m.ladder.length > 1) html += ladderHtml(m.ladder);
  html += `<p class="blurb muted">The point on Earth opposite Washington, in the Indian Ocean southwest of Perth. Perth is the closest city with an airport.</p>`;
  return html;
}

/** Antipode Ladder: each rung costs more and gets closer. */
function ladderHtml(rungs: LadderRung[]): string {
  return `<section class="block"><div class="caption">Antipode Ladder</div><ol class="rank-list ladder">${rungs
    .map(
      (r) => `<li><button type="button" class="row" data-action="open" data-cc="${esc(r.cc)}"><span class="main"><span class="name">${esc(r.name)}${
        r.tickets === 2 ? ` <span class="tag">2 tickets</span>` : ""
      }</span><span class="sub">${esc(formatKmToGo(r.km))} to go</span></span><span class="right">${dot(r.price)}<span class="price">${esc(
        formatPrice(r.price),
      )}</span></span></button></li>`,
    )
    .join("")}</ol></section>`;
}
