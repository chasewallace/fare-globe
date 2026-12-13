// Sheet content: the home list (Anywhere / Country / Dates), the country card and the combo card.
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
  formatKm,
  formatPopulation,
  formatPrice,
  googleFlightsMultiCity,
  isSeenOld,
  joinLanguages,
  monthShort,
  nights,
  nightsLabel,
  optionCheckLiveUrl,
  provenanceText,
  seenTag,
} from "./format";
import { AIRPORT_COORDS, formatKmToGo, isNested, kmToGo, ladder } from "./antipode";
import { countryOfAirport, placeSync } from "./geo";
import { countryRef, stateDeptUrl, stopoverPrograms, visaText } from "./ref";
import {
  FOUR_STRUCTURES,
  optionDelta,
  pinnedRareFind,
  positioningText,
  rareFindLabel,
  showPositioning,
  tagsFor,
  type Tag,
} from "./rules";
import { bandFor, colorFor } from "./scale";
import { buildRoute, comboTitle, headlineOf, savingsText, sortOptions, ticketCount, type Route } from "./trip";
import { GROUND } from "../../src/config";
import { faresForTrip, otherTypeLabel, type Shown, type TripType } from "./triptype";
import type { DateFilter, Flex } from "./dates";
import type { Combo, CountryResponse, Coverage, Fare, GlobeResponse, Option, Stitched, Structure } from "./types";
import { isVisited } from "./visited";
import { US_STATES, usStateName } from "../../src/us-states";

export type View = "anywhere" | "country" | "dates";

export const FLAGS = {
  // v1 additions; each can be switched off without breaking the rest (?flags=-visa,-chains ...)
  visited: true,
  visa: true,
  bestMonths: true,
  layovers: true,
  chains: true,
  positioning: true,
  deals: true,
  stitched: true,
  ladder: true,
  // US states as tappable regions with domestic round-trip fares (ui/src/states.ts). Off by default:
  // ?flags=usStates turns it on.
  usStates: false,
};

const AIRPORT_NAMES: Record<string, string> = {
  IAD: "Washington Dulles",
  DCA: "Reagan National",
  BWI: "Baltimore/Washington",
};

const STRUCTURE_NAMES: Record<Structure, string> = {
  "open-jaw-estimate": "Open-jaw ticket",
  "two-one-ways": "Two one-ways",
  "rt-a-ground-back": "Round trip to A + ground back",
  "rt-b-ground-start": "Round trip to B + ground first",
  "round-trip": "Round trip",
  "three-city-chain": "3-city trip",
};

const MODE_LABEL = { bus: "Bus", train: "Train", ferry: "Ferry" } as const;

export function structureName(o: Pick<Option, "structure">, c?: Combo): string {
  if (!c) return STRUCTURE_NAMES[o.structure];
  const mode = c.groundMode ? MODE_LABEL[c.groundMode].toLowerCase() : "ground";
  switch (o.structure) {
    case "rt-a-ground-back":
      return `Round trip to ${c.cityA} + ${mode} back`;
    case "rt-b-ground-start":
      return `Round trip to ${c.cityB} + ${mode} first`;
    case "open-jaw-estimate":
      return `Open-jaw into ${c.cityA}, home from ${c.cityB}`;
    case "two-one-ways":
      return `Two one-ways: ${c.cityA} in, ${c.cityB} home`;
    case "three-city-chain":
      return (c.stops ?? []).map((s) => s.city).join(" → ") || STRUCTURE_NAMES[o.structure];
    default:
      return STRUCTURE_NAMES[o.structure];
  }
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
  return tags.filter((t) => (t.kind === "deal" ? FLAGS.deals : true));
}

/**
 * "Indicative · as of 2h ago" or "Indicative · seen 3 days ago" (muted), plus an Estimate tag and a
 * "Check live" link. Old fares are never greyed (spec §8, product rule 1).
 */
export function ageLine(
  asOf: string | null,
  seenDaysAgo: number | null | undefined,
  opts: { estimate?: boolean; url?: string | null; compare?: string | null; extraTags?: Tag[] } = {},
): string {
  const old = isSeenOld(seenDaysAgo) || (opts.estimate && seenDaysAgo != null);
  const age = old
    ? `<span class="seen">${esc(seenTag(seenDaysAgo ?? 0).replace(/^Seen/, "seen"))}</span>`
    : asOf
      ? `<button type="button" class="age" data-action="age" data-asof="${esc(asOf)}">${esc(asOfText(asOf).replace(/^Indicative · /, ""))}</button>`
      : "";
  const tags = [...(opts.estimate ? [{ kind: "estimate", text: "Estimate" } as Tag] : []), ...(opts.extraTags ?? [])];
  return `<div class="ageline"><span>Indicative · </span>${age}${tags.map(tagHtml).join("")}${extLink(
    opts.url,
    "Check live",
    "link checklive",
  )}${extLink(opts.compare, "Compare", "link compare")}</div>`;
}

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
  trip: TripType;
  /** each country's fare for the trip type (Country index) */
  shown: Map<string, Shown>;
  /** date filter (null = no dates set) and the segment shown before a depart date is picked */
  dates: DateFilter | null;
  flex: Flex;
  globe: GlobeResponse | null;
  fares: Fare[] | null; // ranked list for Anywhere/Dates
  /** countries with only the other trip type, listed after the ranked fares with their label */
  otherFares?: Fare[];
  /** each US state's shown fare (FLAGS.usStates on and states.json loaded); listed in the Country index */
  states?: Map<string, Fare | null> | null;
  loading: boolean;
  error: string | null;
  cached: boolean;
  fixtures: boolean;
}

export function segmented(view: View): string {
  const item = (v: View, label: string) =>
    `<button type="button" role="tab" aria-selected="${view === v}" class="seg-item${view === v ? " on" : ""}" data-action="view" data-view="${v}">${label}</button>`;
  return `<div class="seg" role="tablist" data-view="${view}"><span class="seg-thumb"></span>${item("anywhere", "Anywhere")}${item(
    "country",
    "Country",
  )}${item("dates", "Dates")}</div>`;
}

/** Round trip / One way: a small two-item segmented control, same look as the view switcher. */
export function tripToggle(trip: TripType): string {
  const item = (t: TripType, label: string) =>
    `<button type="button" role="radio" aria-checked="${trip === t}" class="seg-item${trip === t ? " on" : ""}" data-action="trip" data-trip="${t}">${label}</button>`;
  return `<div class="seg seg-trip" role="radiogroup" aria-label="Trip type" data-trip="${trip}"><span class="seg-thumb"></span>${item("rt", "Round trip")}${item("ow", "One way")}</div>`;
}

/** Muted "limited data" tag on a weak price (backend rule in src/coverage.ts). Never hides the fare. */
export const LIMITED_DATA = "limited data";
export function weakTag(f: Pick<Fare, "weak">): string {
  return f.weak ? `<span class="tag tag-limited" title="Only one fare seen, and well above nearby countries">${LIMITED_DATA}</span>` : "";
}

/** Muted "one-way" / "round trip" label for a fare of the other trip type. */
export function otherTypeTag(f: Fare, trip: TripType): string {
  return f.oneWay !== (trip === "ow") ? `<span class="tag tag-other">${esc(otherTypeLabel(trip))}</span>` : "";
}

export function homeHtml(m: HomeModel): string {
  const asOf = m.globe?.asOf ?? null;
  const meta = `<div class="meta"><span class="from">From DCA · IAD · BWI</span>${
    asOf
      ? `<button type="button" class="age" data-action="age" data-asof="${esc(asOf)}">${esc(asOfText(asOf))}</button>`
      : ""
  }</div>${tripToggle(m.trip)}${
    m.cached && asOf
      ? `<div class="warn"><span class="warn-dot"></span>Couldn't refresh · showing ${esc(asOfText(asOf).replace("Indicative · ", ""))}</div>`
      : ""
  }`;
  let body = "";
  if (m.view === "dates") body += dateSheet(m.dates, m.flex, m.trip);
  if (m.error && !m.fares) {
    body += `<div class="empty"><div class="empty-title">Couldn't load fares</div><div class="empty-sub">${esc(
      m.error,
    )}</div><button type="button" class="link" data-action="retry">Try again</button></div>`;
  } else if (m.view === "country") {
    body += countryIndex(m.shown, m.trip, m.globe?.coverage) + (m.states ? stateIndex(m.states, m.trip) : "");
  } else if (m.loading && !m.fares) {
    body += `<div class="footnote">Loading fares…</div>` + skeletonRows(6);
  } else if (m.view === "dates" && !m.dates) {
    body += `<div class="footnote muted">Pick a departure date. Fares are matched on the dates seen in the last snapshot.</div>`;
  } else if (m.fares && !m.fares.length && !m.otherFares?.length) {
    body += `<div class="empty"><div class="empty-title">${m.dates ? "Nothing seen for these dates" : "No fares"}</div><div class="empty-sub">${m.dates ? "Try a wider window or another month" : ""}</div></div>`;
  } else if (m.fares) {
    const rare = pinnedRareFind(m.fares);
    if (rare) body += rareSlotHtml(rare);
    if (m.fares.length) body += `<ol class="rank-list">${m.fares.map((f, i) => rowHtml(f, i + 1, m.trip)).join("")}</ol>`;
    // Countries with only the other trip type: listed, unranked, with their label (never dropped).
    if (m.otherFares?.length) {
      body += `<div class="caption">${m.trip === "rt" ? "Only one-way fares seen" : "Only round-trip fares seen"}</div><ol class="rank-list other-type">${m.otherFares
        .map((f) => rowHtml(f, null, m.trip))
        .join("")}</ol>`;
    }
  }
  return segmented(m.view) + meta + body;
}

function skeletonRows(n: number) {
  return `<div class="skeleton">${Array.from({ length: n }, () => `<div class="sk-row"><i></i><i></i><i></i></div>`).join("")}</div>`;
}

export function rowHtml(f: Fare, rank: number | null, trip: TripType = "rt"): string {
  const tags = fareTags(f).slice(0, 2);
  const sub = `${esc(f.originAirport)} · ${esc(formatDateRange(f.depart, f.return))}`;
  // A US state row (FLAGS.usStates) opens the state card; everything else opens a country.
  const target = f.state ? `data-action="state" data-st="${esc(f.state)}"` : `data-action="open" data-cc="${esc(f.countryCode)}"`;
  return `<li><button type="button" class="row" ${target}>
    <span class="rank">${rank ?? "·"}</span>
    <span class="main"><span class="name">${esc(f.state ? usStateName(f.state) : countryName(f.countryCode))}</span><span class="sub">${tags
      .filter((t) => t.kind === "deal")
      .map(tagHtml)
      .join("")}<span>${sub}</span>${tags
      .filter((t) => t.kind !== "deal")
      .map((t) => `<span class="tag tag-${t.kind}">${esc(t.text)}</span>`)
      .join("")}${otherTypeTag(f, trip)}${weakTag(f)}</span></span>
    <span class="right">${dot(f.price)}<span class="price">${esc(formatPrice(f.price, f.estimate))}</span></span>
  </button></li>`;
}

/** The one rare-find row above the ranked list: set apart, no rank number. */
function rareSlotHtml(f: Fare): string {
  const sub = `${esc(f.originAirport)} · ${esc(formatDateRange(f.depart, f.return))}`;
  return `<div class="rare-slot"><div class="caption">${esc(rareFindLabel(f))}</div><ol class="rank-list"><li><button type="button" class="row" data-action="open" data-cc="${esc(
    f.countryCode,
  )}">
    <span class="main"><span class="name">${esc(countryName(f.countryCode))}</span><span class="sub"><span>${sub}</span></span></span>
    <span class="right">${dot(f.price)}<span class="price">${esc(formatPrice(f.price, f.estimate))}</span></span>
  </button></li></ol></div>`;
}

/** Country view: every destination A–Z, with its cheapest fare or "No fare". */
/** "Round-trip fares for 160 of 226 countries with an airport" (coverage is never measured against all 242). */
export function coverageText(c: Coverage | undefined, trip: TripType): string {
  if (!c || !c.countriesWithCommercialAirport) return "";
  const n = trip === "rt" ? c.withRoundTrip : c.withOneWay;
  return `${trip === "rt" ? "Round-trip" : "One-way"} fares for ${n} of ${c.countriesWithCommercialAirport} countries with an airport`;
}

function countryIndex(shown: Map<string, Shown>, trip: TripType, coverage?: Coverage): string {
  const list = allCountries()
    .filter((c) => !NOT_A_DESTINATION.has(c.cc))
    .sort((a, b) => a.name.localeCompare(b.name));
  const rows = list
    .map((c) => {
      const f = shown.get(c.cc)?.fare ?? null;
      const label = f ? otherTypeTag(f, trip) + weakTag(f) : "";
      return `<li><button type="button" class="row row-compact" data-action="open" data-cc="${c.cc}">
        <span class="main"><span class="name">${esc(c.name)}</span>${label ? `<span class="sub">${label}</span>` : ""}</span>
        <span class="right">${dot(f?.price)}<span class="price${f ? "" : " none"}">${f ? esc(formatPrice(f.price, f.estimate)) : "No fare"}</span></span>
      </button></li>`;
    })
    .join("");
  const cov = coverageText(coverage, trip);
  return `<div class="caption">Tap a country on the globe, or pick one</div>${cov ? `<div class="footnote muted">${esc(cov)}</div>` : ""}<ol class="rank-list index">${rows}</ol>`;
}

/** US states A–Z under the countries (FLAGS.usStates): each state's real round trip or "No fare". */
function stateIndex(states: Map<string, Fare | null>, trip: TripType): string {
  const rows = US_STATES.map((st) => {
    const f = states.get(st.code) ?? null;
    const label = f ? otherTypeTag(f, trip) : "";
    return `<li><button type="button" class="row row-compact" data-action="state" data-st="${st.code}">
        <span class="main"><span class="name">${esc(st.name)}</span>${label ? `<span class="sub">${label}</span>` : ""}</span>
        <span class="right">${dot(f?.price)}<span class="price${f ? "" : " none"}">${f ? esc(formatPrice(f.price)) : "No fare"}</span></span>
      </button></li>`;
  }).join("");
  const n = [...states.values()].filter(Boolean).length;
  return `<div class="caption">US states</div><div class="footnote muted">Round-trip fares for ${n} of ${US_STATES.length} states</div><ol class="rank-list index">${rows}</ol>`;
}

/**
 * Dates sheet: two native date fields (iOS shows its own picker) and Exact / ±3 days / Whole month / Window.
 * Return only shows for round trips (and not for a whole month, which takes any return). In Window the two
 * fields are From / To (any fare departing on or after From and back by To; one-way: departing inside),
 * shown for both trip types.
 */
function dateSheet(f: DateFilter | null, pendingFlex: Flex, trip: TripType): string {
  const today = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const min = iso(today);
  const max = iso(new Date(today.getFullYear() + 1, today.getMonth() + 1, 0));
  const flex = f?.flex ?? pendingFlex;
  const field = (key: "d" | "r", label: string, value: string, lo: string) =>
    `<label class="df"><span class="df-label">${label}</span><input type="date" class="df-input" data-date="${key}" value="${esc(value)}" min="${lo}" max="${max}"></label>`;
  const win = flex === "window";
  const showReturn = win || (trip === "rt" && flex !== "month");
  const item = (v: Flex, label: string) =>
    `<button type="button" role="radio" aria-checked="${flex === v}" class="seg-item${flex === v ? " on" : ""}" data-action="flex" data-flex="${v}">${label}</button>`;
  return `<div class="date-sheet"><div class="df-row">${field("d", win ? "From" : "Depart", f?.d ?? "", min)}${
    showReturn ? field("r", win ? "To" : "Return", f?.r ?? "", f?.d ?? min) : ""
  }</div>
    <div class="seg seg-flex" role="radiogroup" aria-label="Date flexibility" data-flex="${flex}"><span class="seg-thumb"></span>${item(0, "Exact")}${item(3, "±3 days")}${item(
      "month",
      "Month",
    )}${item("window", "Window")}</div>${
      win ? `<div class="footnote muted">${trip === "rt" ? "Leaving on or after From, back by To." : "Leaving between From and To."}</div>` : ""
    }</div>`;
}

// ---- country card -----------------------------------------------------------------------------

export interface CountryModel {
  cc: string;
  /** round trip / one-way (set by main.ts when rendering) */
  trip?: TripType;
  /** set when a date filter is on: the cheapest matching fare, the no-match line, and a filter for other rows */
  dated?: { match: Fare | null; nothing: string | null; keep: (f: Fare) => boolean } | null;
  data: CountryResponse | null;
  combos: Combo[] | null;
  /** cheapest all-flight trip to the country; shown when no ground option saves enough */
  allFlight?: Option | null;
  globeFare: Fare | null; // shown immediately while /api/country loads
  asOf: string | null;
  loading: boolean;
  error: string | null;
  cached: boolean;
  moreOpen: boolean;
}

export function cardHeader(title: string, sub: string, cc: string | null, closeAction = "close"): string {
  const visitedBtn =
    cc && FLAGS.visited && !NOT_A_DESTINATION.has(cc)
      ? `<button type="button" class="visited-toggle${isVisited(cc) ? " on" : ""}" data-action="visited" data-cc="${esc(cc)}" aria-pressed="${isVisited(
          cc,
        )}"><span class="vt-circle"></span>Visited</button>`
      : "";
  return `<header class="card-head"><div class="titles"><h2>${esc(title)}</h2><div class="sub">${esc(sub)}</div></div>${visitedBtn}<button type="button" class="close" data-action="${closeAction}" aria-label="Close">×</button></header>`;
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
  const trip = m.trip ?? "rt";
  const dated = m.dated ?? null;
  let fares = faresForTrip(m.data?.fares ?? [], trip).fares;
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
    html += `<div class="price-row"><div class="pr-left"><div class="dates">${esc(formatDateRange(fare.depart, fare.return, true))}</div><div class="nights">${otherTypeTag(fare, trip)}${esc(
      fare.oneWay ? "One way" : nightsLabel(n),
    )}${fare.airline ? ` · ${esc(fare.airline)}` : ""}${fare.stops < 0 ? "" : fare.stops ? ` · ${fare.stops} stop${fare.stops > 1 ? "s" : ""}` : " · nonstop"}</div></div>
      <div class="pr-right"><div class="hero-price">${esc(formatPrice(fare.price, fare.estimate))}</div><div class="band">${dot(fare.price)}${esc(
        band?.label ?? "",
      )}</div></div></div>`;
    html += ageLine(asOf, fare.seenDaysAgo, { estimate: fare.estimate, ...fareLinks(fare) });
    const km = kmLine(fare);
    html += `<div class="prov">${weakTag(fare)}${esc(provenanceText(fare))}${km ? ` · <span class="kmgo">${esc(km)}</span>` : ""}</div>`;
    if (fare.unusual) html += `<div class="soft-flag">Unusually cheap, check live before you plan around it</div>`;
    const tags = fareTags(fare).filter((t) => t.kind !== "estimate");
    if (tags.length) html += `<div class="tags">${tags.map(tagHtml).join("")}</div>`;
    const pos = FLAGS.positioning ? fare.options?.find((o) => showPositioning(o.positioning, o.total)) : undefined;
    if (pos?.positioning) html += positioningHtml(pos.positioning);
  } else if (dated?.nothing) {
    html += `<div class="nofare"><div class="nofare-title">${esc(dated.nothing)}</div><div class="sub">Clear the dates to see it, or widen the window.</div></div>`;
  } else if (m.loading) {
    html += `<div class="skeleton card-sk"><div class="sk-row"><i></i><i></i></div><div class="sk-row"><i></i><i></i></div></div>`;
  } else {
    html += `<div class="nofare"><div class="nofare-title">No recent fare</div><div class="sub">Nothing seen from Washington lately. The facts below still apply.</div></div>`;
    const via = m.data?.reachable;
    if (via && via.length >= 2) html += `<div class="reachable">Reachable: ${esc(via.join(" → "))}</div>`;
  }
  if (m.cached || (m.error && m.data)) {
    html += `<div class="warn"><span class="warn-dot"></span>Couldn't refresh${asOf ? ` · showing ${esc(asOfText(asOf).replace("Indicative · ", ""))}` : ""}</div>`;
  }

  html += refRows(cc);

  if (m.combos?.length) {
    html += `<section class="block"><div class="caption">Two-city trips</div><ol class="rank-list combos">${m.combos
      .map((c, i) => comboRow(c, i))
      .filter(Boolean)
      .join("")}</ol></section>`;
  } else if (m.allFlight?.total != null) {
    // No ground route saves GROUND.minSavingsUsd here: show the all-flight version instead.
    html += `<section class="block"><div class="caption">Two-city trips</div><div class="footnote muted">Flying is cheapest: ${esc(
      structureName(m.allFlight),
    )} ${esc(formatPrice(m.allFlight.total, m.allFlight.estimate))}. No bus or train route saves $${GROUND.minSavingsUsd} or more.</div></section>`;
  }

  const stitched = validStitched(m.data?.stitched);
  if (FLAGS.stitched && stitched.length) {
    html += `<section class="block"><div class="caption">Two separate tickets</div>${stitched.map((x) => stitchedHtml(x, asOf)).join("")}</section>`;
  }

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

  const others = fares.filter((f) => f !== fare && !(fare && f.destAirport === fare.destAirport && f.depart === fare.depart && f.oneWay === fare.oneWay));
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
            )} · ${esc(formatDateRange(f.depart, f.return))}</span>${ageLine(asOf, f.seenDaysAgo, { estimate: f.estimate, ...fareLinks(f) })}</span><span class="right">${dot(
              f.price,
            )}<span class="price">${esc(formatPrice(f.price, f.estimate))}</span></span></li>`,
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
  return `<div class="caption">Ticket options</div><ol class="opt-list">${sortOptions(options)
    .map(
      (o) => `<li class="opt"><div class="opt-main"><div class="opt-name">${esc(structureName(o))}</div>${ageLine(asOf, maxSeen(o), {
        estimate: o.estimate,
        url: optionCheckLiveUrl(o),
      })}</div><div class="opt-right">${o.total == null ? `<span class="none">No recent fare</span>` : `<span class="opt-total">${esc(formatPrice(o.total, o.estimate))}</span>`}</div></li>`,
    )
    .join("")}</ol>`;
}

export function routeLine(f: Fare): string {
  return `<div class="route-line"><div class="rl-end"><div class="code">${esc(f.originAirport)}</div><div class="rl-name">${esc(
    AIRPORT_NAMES[f.originAirport] ?? "Washington",
  )}</div></div><div class="rl-mid"><span class="rl-plane">✈</span></div><div class="rl-end right"><div class="code">${esc(
    f.destAirport,
  )}</div><div class="rl-name">${esc(f.destCityName)}</div></div></div>`;
}

function positioningHtml(p: NonNullable<Option["positioning"]>): string {
  const t = positioningText(p);
  return `<div class="hint"><span class="hint-icon">🚆</span>${esc(t.lead)} <b>${esc(t.savings)}</b></div>`;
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

function comboRow(c: Combo, i: number): string {
  const isChain = (c.stops?.length ?? 0) > 2;
  if (isChain && !FLAGS.chains) return "";
  const h = headlineOf(c);
  const sub = h ? `${structureName(h, c)} · ${ticketCount(h)} ticket${ticketCount(h) > 1 ? "s" : ""}` : "No recent fare";
  const saves = savingsText(h);
  return `<li><button type="button" class="row" data-action="combo" data-index="${i}">
    <span class="rank">${isChain ? "③" : "⇄"}</span>
    <span class="main"><span class="name">${esc(comboTitle(c, countryName))}</span><span class="sub"><span>${esc(sub)}</span>${
      h?.estimate ? `<span class="tag tag-estimate">Estimate</span>` : ""
    }</span>${saves ? `<span class="sub savings">${esc(saves)}</span>` : ""}</span>
    <span class="right">${dot(h?.total)}<span class="price">${esc(h ? formatPrice(h.total, h.estimate) : "—")}</span></span>
  </button></li>`;
}

const maxSeen = (o: Option) => (o.legs.length ? Math.max(...o.legs.map((l) => l.seenDaysAgo ?? 0)) : null);

// ---- combo / chain card -----------------------------------------------------------------------

export interface ComboModel {
  cc: string;
  combo: Combo;
  structure: Structure | null; // the option shown as headline (null = backend headline)
  asOf: string | null;
}

export function currentOption(m: ComboModel): Option | null {
  if (m.structure) return m.combo.options.find((o) => o.structure === m.structure && o.total != null) ?? headlineOf(m.combo);
  return headlineOf(m.combo);
}

export function comboHtml(m: ComboModel): string {
  const c = m.combo;
  const opt = currentOption(m);
  const isChain = (c.stops?.length ?? 0) > 2;
  const title = comboTitle(c, countryName);
  const sub = opt
    ? `${isChain ? "3-city trip" : structureName(opt, c)} · ${ticketCount(opt)} ticket${ticketCount(opt) > 1 ? "s" : ""}`
    : "No recent fare";
  let html = cardHeader(title, sub, null, "back");
  if (!opt) {
    html += `<div class="nofare"><div class="nofare-title">No recent fare</div><div class="sub">Needs both flights</div>${extLink(
      multiCityFor(c, null),
      "Multi-city ›",
    )}</div>`;
    return html;
  }
  const route = buildRoute(c, opt);
  html += timelineHtml(route, isChain);
  const flights = route.segments.filter((s) => s.kind === "flight").length;
  html += `<div class="total"><div class="t-left"><div class="t-label">Total of ${flights} flights</div>${ageLine(m.asOf, maxSeen(opt), {
    estimate: opt.estimate,
    url: optionCheckLiveUrl(opt),
  })}</div><div class="t-price${isChain ? " chain" : ""}">${esc(opt.total == null ? "—" : formatPrice(opt.total, opt.estimate))}</div></div>`;
  const kms = opt.legs.map((l) => kmToGo(l, placeLatLng)).filter((k): k is number => k != null);
  if (kms.length) html += `<div class="prov"><span class="kmgo">${esc(formatKmToGo(Math.min(...kms)))} to go</span> at the closest stop</div>`;
  if (opt.missingLeg) html += `<div class="footnote">Needs both flights; one leg has no recent fare.</div>`;
  const ground = route.segments.some((s) => s.kind === "ground");
  const saves = savingsText(opt);
  if (saves) html += `<div class="hint savings"><span class="hint-icon">${c.groundMode === "train" ? "🚆" : "🚌"}</span><b>${esc(saves[0].toUpperCase() + saves.slice(1))}</b></div>`;
  if (ground) html += `<div class="footnote muted">The ground leg is unpriced${saves ? " (the saving allows for an estimated fare)" : ""} and not in the total.</div>`;
  if (FLAGS.positioning && opt.positioning && showPositioning(opt.positioning, opt.total)) html += positioningHtml(opt.positioning);

  // Ways to book this trip (spec §16.1): all four structures for a two-city combo.
  html += `<section class="block"><div class="caption">Ways to book this trip</div><ol class="opt-list">${waysRows(m, opt)}</ol></section>`;
  return html;
}

function multiCityFor(c: Combo, opt: Option | null): string {
  const legs = opt?.legs ?? headlineOf(c)?.legs ?? [];
  const out = legs[0]?.depart;
  const back = legs.find((l) => l.return)?.return ?? legs[legs.length - 1]?.depart ?? out;
  if (!out) return googleFlightsMultiCity([{ originAirport: "WAS", destAirport: c.cityA, depart: "" }]).replace(/%20on%20/, "");
  return googleFlightsMultiCity([
    { originAirport: "WAS", destAirport: c.cityA, depart: out },
    { originAirport: c.cityB, destAirport: "WAS", depart: back ?? out },
  ]);
}

function waysRows(m: ComboModel, current: Option): string {
  const c = m.combo;
  const isChain = (c.stops?.length ?? 0) > 2;
  const structures: Structure[] = isChain ? [...new Set(c.options.map((o) => o.structure))] : [...FOUR_STRUCTURES];
  const priced = sortOptions(
    structures.map((s) => c.options.find((o) => o.structure === s && o.total != null)).filter((o): o is Option => !!o),
  );
  // Ground-rule data (options carry `savings`): structures that don't save enough were left out on purpose,
  // so they are not listed as "No recent fare".
  const ruled = c.options.some((o) => o.savings != null);
  const missing = ruled ? [] : structures.filter((s) => !priced.some((o) => o.structure === s));
  const rows: string[] = [];
  for (const o of priced) {
    const isHead = o.structure === current.structure;
    const delta = optionDelta(o, current);
    const subParts = [isHead ? "Shown above" : `${ticketCount(o)} ticket${ticketCount(o) > 1 ? "s" : ""}`];
    if (o.structure === "rt-a-ground-back" || o.structure === "rt-b-ground-start")
      subParts.push(`+ ${c.groundMode ? MODE_LABEL[c.groundMode].toLowerCase() : "ground"} ${c.groundKm ? formatKm(c.groundKm) : ""}`.trim());
    const saves = savingsText(o);
    if (saves) subParts.push(saves);
    rows.push(`<li class="opt${isHead ? " head" : ""}"><button type="button" class="opt-btn" data-action="structure" data-structure="${o.structure}" ${
      isHead ? 'aria-current="true"' : ""
    }><div class="opt-main"><div class="opt-name">${esc(structureName(o, c))}</div><div class="sub">${esc(subParts.join(" · "))}</div></div><div class="opt-right"><span class="opt-total">${esc(
      formatPrice(o.total, o.estimate),
    )}</span>${delta != null ? `<span class="delta">${esc(formatDelta(delta))}</span>` : isHead ? `<span class="delta">Cheapest shown</span>` : ""}</div></button>${ageLine(
      m.asOf,
      maxSeen(o),
      { estimate: o.estimate, url: optionCheckLiveUrl(o) },
    )}</li>`);
  }
  for (const s of missing) {
    rows.push(`<li class="opt"><div class="opt-btn static"><div class="opt-main"><div class="opt-name">${esc(
      structureName({ structure: s }, c),
    )}</div></div><div class="opt-right"><span class="none">No recent fare</span>${extLink(multiCityFor(c, current), "Multi-city ›", "link small")}</div></div></li>`);
  }
  return rows.join("");
}

function timelineHtml(r: Route, chain: boolean): string {
  const rows: string[] = [];
  r.places.forEach((p, i) => {
    const marker = p.home
      ? `<span class="tl-node home"></span>`
      : p.stopNumber && chain
        ? `<span class="tl-node num">${p.stopNumber}</span>`
        : `<span class="tl-node"></span>`;
    rows.push(`<li class="tl-place">${marker}<span class="tl-city">${esc(p.home ? "Washington" : p.cityName)} <span class="code">${esc(
      p.airport ?? p.city,
    )}</span></span><span class="tl-date">${esc(p.date ? formatDateRange(p.date, null) : "")}</span></li>`);
    const s = r.segments[i];
    if (!s) return;
    if (s.kind === "flight") {
      const price = s.returnHalf
        ? `<span class="tl-note">in round trip</span>`
        : s.fare
          ? `<span class="tl-price">${esc(formatPrice(s.fare.price, s.fare.estimate))}</span>`
          : `<span class="tl-note">No recent fare</span>`;
      const tags = s.fare && !s.returnHalf ? fareTags(s.fare).filter((t) => t.kind === "stop" || t.kind === "stopover-program") : [];
      rows.push(`<li class="tl-seg flight"><span class="tl-rail"></span><span class="tl-label">Flight ${s.n}${tags.map(tagHtml).join("")}</span>${price}</li>`);
    } else {
      const mode = s.mode ? MODE_LABEL[s.mode] : "By ground";
      const icon = s.mode === "ferry" ? "⛴" : s.mode === "train" ? "🚆" : "🚌";
      rows.push(`<li class="tl-seg ground"><span class="tl-rail dotted"></span><span class="tl-label">${icon} ${esc(mode)}${
        s.km ? ` · ${esc(formatKm(s.km))}` : ""
      }${s.hint ? `<span class="tl-hint">${esc(s.hint)}</span>` : ""}</span><span class="tl-note">Unpriced</span></li>`);
    }
  });
  return `<ol class="timeline">${rows.join("")}</ol>`;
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
  /** Cheapest two-ticket rung that lands in Perth */
  perthStitched: Stitched | null;
  /** Antipode Ladder rungs, cheapest first */
  ladder: LadderRung[];
}

export interface LadderRung {
  price: number;
  km: number;
  name: string; // city name
  cc: string;
  tickets: 1 | 2;
  estimate: boolean;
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

/** Antipode Ladder rungs from single fares and two-ticket rungs: each rung is cheaper or closer than everything else. */
export function ladderRungs(fares: Fare[], stitched: Stitched[]): LadderRung[] {
  const pts: LadderRung[] = [];
  for (const f of fares) {
    const km = kmToGo(f, placeLatLng);
    if (km != null) pts.push({ price: f.price, km, name: f.destCityName, cc: f.countryCode, tickets: 1, estimate: f.estimate });
  }
  for (const x of validStitched(stitched)) {
    const b = x.legs[1];
    const km = kmToGo(b, placeLatLng);
    if (km != null) pts.push({ price: x.total, km, name: b.destCityName, cc: b.countryCode, tickets: 2, estimate: x.legs[0].estimate || b.estimate });
  }
  return ladder(pts);
}

const PERTH = { destAirport: "PER", destCity: "PER" };

export function antipodeHtml(m: AntipodeModel): string {
  let html = cardHeader("Antipode", "38.907° S, 102.963° E · Indian Ocean", null);
  const perthKm = kmToGo(PERTH, placeLatLng);
  const perthKmText = perthKm != null ? `${formatKmToGo(perthKm)} from the antipode` : "";
  if (m.perth) {
    const f = m.perth;
    html += `<div class="price-row"><div class="pr-left"><div class="dates">Perth · ${esc(perthKmText)}</div><div class="nights">${esc(
      formatDateRange(f.depart, f.return, true),
    )} · ${esc(f.airline)}</div></div><div class="pr-right"><div class="hero-price">${esc(formatPrice(f.price, f.estimate))}</div></div></div>`;
    html += ageLine(m.asOf, f.seenDaysAgo, { estimate: f.estimate, ...fareLinks(f) });
    html += `<div class="prov">${esc(provenanceText(f))}</div>`;
  } else if (m.perthStitched && FLAGS.stitched) {
    html += `<div class="nofare"><div class="nofare-title">Perth${perthKmText ? ` · ${esc(perthKmText)}` : ""}</div><div class="sub">No single ticket seen, but two separate tickets get there</div></div>`;
    html += stitchedHtml(m.perthStitched, m.asOf);
  } else if (m.loading) {
    html += `<div class="skeleton card-sk"><div class="sk-row"><i></i><i></i></div></div>`;
  } else {
    html += `<div class="nofare"><div class="nofare-title">Perth${perthKmText ? ` · ${esc(perthKmText)}` : ""}</div><div class="sub">No fare seen yet</div></div>`;
    const c = m.closest;
    if (c) {
      const km = kmLine(c);
      html += `<button type="button" class="row closest" data-action="open" data-cc="${esc(c.countryCode)}"><span class="main"><span class="sub">Closest priced</span><span class="name">${esc(
        c.destCityName,
      )} ${esc(formatPrice(c.price, c.estimate))} ${c.oneWay ? "OW" : "RT"}${km ? ` · ${esc(km)}` : ""}</span></span></button>`;
      html += ageLine(m.asOf, c.seenDaysAgo, { estimate: c.estimate, ...fareLinks(c) });
    }
  }
  if (FLAGS.ladder && m.ladder.length > 1) html += ladderHtml(m.ladder);
  html += `<p class="blurb muted">The point on Earth opposite Washington, in the Indian Ocean southwest of Perth. Perth is the closest city with an airport.</p>`;
  return html;
}

/** Stitched rungs the UI trusts: dates nest and the total is the sum of the two tickets. */
export function validStitched(list: Stitched[] | undefined): Stitched[] {
  return (list ?? []).filter(
    (x) => x.legs?.length === 2 && isNested(x.legs[0], x.legs[1]) && Math.abs(x.total - (x.legs[0].price + x.legs[1].price)) < 1,
  );
}

/** "2 separate tickets": both tickets, "$1,144 + $288", one Check live per ticket (docs/antipode-v1.md). */
export function stitchedHtml(x: Stitched, asOf: string | null): string {
  const [a, b] = x.legs;
  const km = kmLine(b);
  const est = a.estimate || b.estimate;
  const ticket = (n: number, f: Fare) =>
    `<li class="ticket"><div class="t-row"><span class="t-n">Ticket ${n}</span><span>${esc(f.originAirport)} ⇄ ${esc(f.destAirport)} · ${esc(
      formatDateRange(f.depart, f.return),
    )}</span><span class="price">${esc(formatPrice(f.price, f.estimate))}</span></div>${ageLine(asOf, f.seenDaysAgo, { estimate: f.estimate, ...fareLinks(f) })}</li>`;
  return `<div class="stitched"><div class="st-head"><div><div class="name">${esc(a.destCityName)} → ${esc(b.destCityName)}</div><div class="sub"><span class="tag">2 separate tickets</span> ${esc(
    formatPrice(a.price),
  )} + ${esc(formatPrice(b.price))}${km ? ` · ${esc(km)}` : ""}</div></div><div class="hero-price">${esc(formatPrice(x.total, est))}</div></div>
  <ol class="tickets">${ticket(1, a)}${ticket(2, b)}</ol>
  <div class="footnote muted">Separate tickets: if the first is late, the second airline doesn't have to rebook you.</div></div>`;
}

/** Antipode Ladder: each rung costs more and gets closer. */
function ladderHtml(rungs: LadderRung[]): string {
  return `<section class="block"><div class="caption">Antipode Ladder</div><ol class="rank-list ladder">${rungs
    .map(
      (r) => `<li><button type="button" class="row" data-action="open" data-cc="${esc(r.cc)}"><span class="main"><span class="name">${esc(r.name)}${
        r.tickets === 2 ? ` <span class="tag">2 tickets</span>` : ""
      }</span><span class="sub">${esc(formatKmToGo(r.km))} to go</span></span><span class="right">${dot(r.price)}<span class="price">${esc(
        formatPrice(r.price, r.estimate),
      )}</span></span></button></li>`,
    )
    .join("")}</ol></section>`;
}
