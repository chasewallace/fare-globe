// Antipode (repo: fare-globe): app state and wiring between the globe, the sheet and the data.
import "./tokens.css";
import "./styles.css";
import "./screens.css";
import "./readout";
import "./tripbuilder/tripbuilder.css";
import { applyFlagParam } from "../../src/flags";
import { historyCache } from "./history/cache";
import { loadHistory } from "./history/load";
import { ANTIPODE } from "./antipode";
import { loadProgress } from "./progress/load";
import { progressHtml, progressView } from "./progress/view";
import { api, onModeChange, usingFixtures } from "./api";
import { countryInfo, countryName, countryShort, NOT_A_DESTINATION, toIso2 } from "./countries";
import { $, esc } from "./dom";
import { fetchedText, formatPrice } from "./format";
import { countryAt, loadPlaces, loadWorld, nearestCountry, ORIGIN, placeSync, type World } from "./geo";
import { GlobeView, type GlobeViewOptions, type Pill } from "./globe";
import type { GlobeRoute } from "./routes";
import { readMapStyle, saveMapStyle } from "./map-style";
import { startTheme, THEME_CHOICES } from "./theme";
import { resolveOfflineFlag, showFreshness, startOffline, stopOffline } from "./offline";
import { isRareFind } from "./rules";
import { datedShown, filteredShown, homeList } from "./selection";
import { isDeal } from "./scale";
import { Sheet } from "./sheet";
import { createLeaderboard } from "./leaderboard";
import { TripBuilder } from "./tripbuilder/controller";
import { connectRealPlanner } from "./tripbuilder/connect";
import { gridDatesFile, gridSectionHtml, loadGrid, onGridAction, resetGridCache } from "./date-grid";
import { commitReturn, nextTabDates, primeReturn, renderKeepingDateSheet } from "./date-sheet";
import { chipText, DEFAULT_FLEX, matches, monthsFor, nothingText, parseFilter, parseFlex, undatedCheapest, writeFilter, type DateFilter, type DatesFile, type Flex } from "./dates";
import { shownFor, shownMap, type Shown } from "./shown";
import { countriesInMonth, monthFilter, upcomingMonths, type MonthChip } from "./when";
import type { Fare, GlobeResponse } from "./types";
import { airportLatLng, antipodeHtml, byKmToGo, countryHtml, FLAGS, homeHtml, ladderRungs, type AntipodeModel, type CountryModel, type View } from "./views";
import { capturePasscode, DEVICE_KEY, LiveChecker, leftText, postLive, returnsRequest, liveKey, cheapest } from "./live/client";
import { liveCtx, requestFor, setLiveCtx, tripOf, type SheetTrip } from "./fare-sheet";
import { walled, signIn } from "./offline/session";
import { refreshAges, showable, tierOf } from "./age";
import { byFitThenFresh } from "../../src/freshness";
import { trainListHtml } from "./trains";
import { dockChipsHtml, fitsStops, nextPrice, nextStops, STOPS_KEY, readStops, type Stops } from "./dock";
import { filterCount, MAX_PRICES } from "./filters/model";
import { usStateName } from "../../src/us-states";
import { stateHtml, trainDates } from "./state-views";
import { returnProblem, settleReturn } from "./date-sheet";
import type { StatesResponse } from "./types";
import { loadStatesGeo, mergeByPrice, stateAt, stateListFares, stateShown, type StatesGeo } from "./states";
import {
  importVisited,
  isVisited,
  onVisitedChange,
  overlayOn,
  parseVisitedFile,
  setOverlay,
  setVisited,
  shareExport,
  visitedCount,
  visitedSet,
  type VisitedEntry,
} from "./visited";
import { beenThereCount, beenThereSet } from "./twists/been-there";
import { mountTwists } from "./twists/ui";
import { createLandfall } from "./landfall";
import { etDay } from "./et-day";
import { exploreHtml } from "./explore";
import { createDaysOff } from "./daysoff";
import { postcardFilename, postcardSvg, showPostcard, svgToPng } from "./postcard";
import { dialFor, dialHtml, effective, loadBudget, updateDial, within } from "./budget";
import {
  awayMiles,
  centsPerMile,
  changedParts,
  clearPart,
  defaultFilters,
  filterBarHtml,
  fitsCountries,
  fitsPlace,
  fitsTrip,
  formatAway,
  formatCentsPerMile,
  hiddenNoteHtml,
  legsMiles,
  loadFilters,
  loadStarred,
  nothingFitsHtml,
  saveFilters,
  setFilter,
  sortByValue,
  sortLineHtml,
  toggleStarred,
  tripMiles,
  wishCountries,
  type Filters,
  type Fix,
  type Scope,
} from "./filters";
import { loadWishes } from "./tripbuilder/wishlist";
import { setStarred } from "./views";
import type { RowKeep } from "./dates";

// ---- flags (?flags=-visa,-chains) -----------------------------------------------------------------
applyFlagParam(new URLSearchParams(location.search).get("flags"), FLAGS); // one list: src/flags.ts
FLAGS.offline = resolveOfflineFlag(location.search, safeStorage(), FLAGS.offline || import.meta.env.VITE_OFFLINE === "1");
function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// ---- safe areas as px numbers (CSS env() can't be read back from custom properties) ---------------
function measureSafeAreas() {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)";
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  document.documentElement.style.setProperty("--sat", cs.paddingTop);
  document.documentElement.style.setProperty("--sab", cs.paddingBottom);
  probe.remove();
}
measureSafeAreas();
window.addEventListener("resize", measureSafeAreas);

// ---- state -------------------------------------------------------------------------------------
type Card =
  | ({ kind: "country" } & CountryModel)
  | ({ kind: "antipode" } & AntipodeModel)
  | { kind: "state"; st: string }
  | { kind: "trip" }
  | { kind: "game" }
  | null;


const urlParams = new URLSearchParams(location.search);

/** ?v= in the URL: the tab to come back to after a PWA restart (Anywhere when absent). */
const parseView = (v: string | null): View => (v === "dates" || v === "country" ? v : "anywhere");
/** ?m=YYYY-MM: the Anywhere tab's month chip. */
const parseMonth = (m: string | null) => (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? monthFilter(m) : null);

const state = {
  view: parseView(urlParams.get("v")),
  /**
   * Dates, kept per tab (Dec 15: picking dates on the Dates tab used to filter Anywhere and Surprise me too).
   * anywhere = its month chip (?m=), dates = the Dates tab's picker (?d=&r=&flex=), country = never dated.
   */
  tabDates: {
    anywhere: parseMonth(urlParams.get("m")),
    dates: parseFilter(urlParams),
    country: null,
  } as Record<View, DateFilter | null>,
  /** One trip's exact dates while its card is open (Days off, Surprise me, weekend escapes, a grid cell). */
  cardDates: null as DateFilter | null,
  /** Exact / ±3 / Whole month shown before a depart date is picked */
  flex: (parseFilter(urlParams)?.flex ?? DEFAULT_FLEX) as Flex,
  /** loaded public/api/dates/YYYY-MM.json files (null = none for that month) */
  dateFiles: new Map<string, DatesFile | null>(),
  globe: null as GlobeResponse | null, // all dates
  fares: null as Fare[] | null,
  loading: true,
  error: null as string | null,
  cached: false,
  card: null as Card,
  /** US states (FLAGS.usStates): public/api/states.json, null until loaded or when the flag is off */
  statesDoc: null as StatesResponse | null,
  statesLoading: false,
  savedPov: null as { lat: number; lng: number; altitude: number } | null,
  /** Shared filters (ui/src/filters): trip length, price (the budget dial's value), countries tab options. */
  filters: loadFilters(safeStorage(), loadBudget(safeStorage())) as Filters,
  /** the filter bar's chip panel is open */
  filtersOpen: false,
  /** what the filters hide from the Anywhere/Dates list, worked out with it (relist) */
  listInfo: { hiddenByLength: 0, unfiltered: 0, fixes: [] as Fix[], allOld: false },
  /** the dock's `Any stops` chip (kept on this device) */
  stops: readStops(safeStorage()) as Stops,
  /** `Everywhere` set to `By train from Union Station`: the list shows the ten train states (Audit 4, 2.5) */
  trainList: false,
  placeOpen: false,
  /** the dock's search field: places whose name has these letters */
  query: "",
  /** the DC airports picked in the top bar; all three by default (Audit 2, 4.4) */
  origins: readOrigins(safeStorage()),
};
/** Dates in effect right now: an open trip's own dates, else the current tab's. */
function dates(): DateFilter | null {
  if (state.card && state.cardDates) return state.cardDates;
  return state.tabDates[state.view];
}
/** Trip length (shared filters) as a row test; price stays with the budget dial on the lists. */
const nightsKeepFor = (flt: Filters): RowKeep => (r) => fitsTrip({ ...flt, maxPrice: null }, r);
/** Wishlist for the Countries tab: starred countries plus countries named in planner wishes. */
let starred = loadStarred(safeStorage());
setStarred(starred);
function wishSet(): Set<string> {
  return new Set([...starred, ...wishCountries(loadWishes().map((w) => w.sentence))]);
}
/** Airport coordinates (places.json, lazy), for price per mile and distance. */
function placeLatLng(code: string): [number, number] | null {
  const p = placeSync(code);
  return p ? [p[0], p[1]] : null;
}
let loadSeq = 0;
/** Countries-per-dollar leaderboard (FLAGS.leaderboard), shown in place of the home view while open. */
const board = createLeaderboard(() => render());
/** Days-off planner (FLAGS.daysOff), shown in place of the home view while open, like the leaderboard. */
const daysOff = createDaysOff({
  countries: () => Object.keys(state.globe?.countries ?? {}).filter((cc) => !NOT_A_DESTINATION.has(cc)),
  fixtures: () => usingFixtures(),
  storage: safeStorage(),
  render: () => !state.card && render(),
  openTrip: (cc, d, r) => openCountry(cc, { dates: { d, r, flex: 0 } }),
  keep: (t) => fitsTrip(state.filters, t) && fitsPlace(state.filters, { countries: [t.cc] }),
});

// ---- DOM ---------------------------------------------------------------------------------------
const sheetEl = $("#sheet")!;
const bodyEl = $("#sheet-body")!;
const sheet = new Sheet(sheetEl, bodyEl);
const toastEl = $("#toast")!;
const legendEl = $("#legend")!;
const layersBtn = $<HTMLButtonElement>("#btn-layers")!;
const layersPop = $("#layers")!;
const fixtureChip = $("#fixture-chip")!;

let world: World | null = null;
/** US state shapes, loaded only when FLAGS.usStates is on */
let statesGeo: StatesGeo | null = null;
const statesOn = () => FLAGS.usStates && !!statesGeo;
/** Map style: Globe or Satellite (C82), kept per device. The globe draws it (Globe lane); the old "Prices" and "Calm" read as Globe. */
type GlobeStyle = "globe" | "satellite";
let mapStyle: GlobeStyle = readMapStyle(safeStorage()) === "satellite" ? "satellite" : "globe";
document.body.classList.add(`map-${mapStyle}`);
/** Optional until the Globe lane adds it (cross-lane request): the globe's own Globe / Satellite switch. */
type StyledGlobe = GlobeView & { setMapStyle?: (s: GlobeStyle) => void };

const globeOptions: GlobeViewOptions = {
  onTap: (lat, lng) => {
    if (state.card?.kind === "game") return landfall.tap(lat, lng);
    if (!world) return;
    const st = statesOn() ? stateAt(statesGeo!, lng, lat) : null;
    if (st) return openState(st);
    const cc = countryAt(world, lng, lat) ?? nearestCountry(world, lng, lat, 0.8);
    if (cc) openCountry(cc);
    else if (state.card) closeCard();
  },
  onPillTap: (cc) => (cc.startsWith("US-") ? openState(cc.slice(3)) : openCountry(cc)),
  onAntipode: () => (state.card?.kind === "game" ? landfall.tap(ANTIPODE.lat, ANTIPODE.lng) : openAntipode()),
  onEdgeChip: () => {
    const c = state.card;
    if (c?.kind === "country") flyToCountry(c.cc);
  },
  onContextLost: () => rebuildGlobe(),
};
/** Every call does nothing and every question gets a harmless answer, so nothing else has to check (Audit 3, 2.6). */
const noGlobe = (): GlobeView => {
  const nil: any = new Proxy(() => {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : nil), set: () => true, apply: () => nil });
  return nil;
};
let globeOff = false;
function makeGlobe(): GlobeView {
  try {
    const g = new GlobeView($("#globe")!, globeOptions);
    globeOff = false;
    return g;
  } catch {
    globeOff = true;
    return noGlobe();
  } finally {
    document.body.classList.toggle("no-globe", globeOff); // CSS shows "The globe can't run here. Everything else works."
  }
}
let globe = makeGlobe();
let theme = startTheme(document, safeStorage(), (t) => globe.setTheme(t));
(globe as StyledGlobe).setMapStyle?.(mapStyle);

/** A lost WebGL context that never came back, or none at launch: build a new globe and put everything back on it. */
function rebuildGlobe() {
  const wasOff = globeOff;
  const snap = wasOff ? null : globe.snapshot();
  if (!wasOff) globe.destroy();
  globe = makeGlobe();
  if (globeOff) return void (wasOff || openListFull());
  if (snap) globe.restore(snap);
  globe.setTheme(theme.pref() === "auto" ? (document.documentElement.dataset.theme === "flight-deck" ? "flight-deck" : "atlantic") : theme.pref() as "atlantic" | "flight-deck");
  (globe as StyledGlobe).setMapStyle?.(mapStyle);
  globe.setSheetTop(sheet.top());
  updatePills();
  updateRoutes();
  console.info("[antipode] globe rebuilt");
}
/** No WebGL (C88): the list opens at full, and says why the globe is missing. */
function openListFull() {
  if (!state.card) sheet.snap("full");
}
// iOS can refuse new contexts after losing one until the app is killed: try again each time it comes back.
document.addEventListener("visibilitychange", () => void (!document.hidden && globeOff && rebuildGlobe()));

sheet.onChange((d, top) => {
  globe.setSheetTop(top);
  globe.setPaused(d === "full");
});

// A swipe down on a destination card goes back to the list (the half-height home sheet) instead of
// leaving the card as a sliver at the bottom of the screen.
sheet.onCollapse(() => {
  const k = state.card?.kind;
  if (k !== "country" && k !== "state" && k !== "antipode") return false;
  closeCard();
  return true;
});

/** Routes in the globe's scene (Globe lane, C71 to C74): the home globe's pinned places; a card draws its own one route. */
function updateRoutes() {
  globe.setRoutes(state.card ? [] : homeRoutes());
}
/** Stand-in for the old texture repaint: everything on the globe that follows the prices. */
function repaint() {
  updateRoutes();
}

/** Each country's cheapest complete trip from DC back to DC that fits the trip-length filter (and the dates). */
function shown(): Map<string, Shown> {
  return shownWith(dates());
}
const lengthOn = (flt: Filters) => flt.minNights != null || flt.maxNights != null;
function shownWith(f: DateFilter | null, flt: Filters = state.filters): Map<string, Shown> {
  if (!f) {
    if (!lengthOn(flt)) return shownMap(state.globe);
    // No dates but a trip length: the cheapest stored trip of that length in any month.
    return filteredShown(state.globe, [...state.dateFiles.values()], nightsKeepFor(flt));
  }
  // Dated: each country's cheapest matching trip; a country with trips but none in the window is grey.
  const files = monthsFor(f).map((m) => state.dateFiles.get(m) ?? null);
  if (FLAGS.dateGrid) files.push(gridDatesFile()); // grid cells the user can tap, so a tapped cell always matches
  return datedShown(state.globe, files, f, nightsKeepFor(flt));
}

/** Fetch the month files a date filter needs (once each), then redraw. */
async function loadDates(f: DateFilter | null = dates()) {
  if (!f) return;
  const need = monthsFor(f).filter((m) => !state.dateFiles.has(m));
  if (need.length) {
    const got = await Promise.allSettled(need.map((m) => api.dates(m)));
    got.forEach((r, i) => r.status === "fulfilled" && state.dateFiles.set(need[i], r.value.data)); // a failure isn't remembered
  }
  refreshAll();
}

/**
 * Month chips (FLAGS.monthPicker): load the next 12 month files once, so each chip can show how many countries
 * have a complete trip that month. The same files then serve the month filter itself.
 */
async function loadMonths() {
  // Also what the trip-length filter searches when no dates are set, so it loads with the flag off too.
  const need = upcomingMonths().filter((m) => !state.dateFiles.has(m));
  if (!need.length) return;
  const got = await Promise.allSettled(need.map((m) => api.dates(m)));
  got.forEach((r, i) => r.status === "fulfilled" && state.dateFiles.set(need[i], r.value.data));
  refreshAll();
}

/**
 * Live checks (Audit 4 P0.18): only a tap searches. The passcode is typed once in the layers menu (or arrives in a
 * `#verify=` link in Safari); POST /api/live does the rest. Searches left show in the layers menu.
 */
const live = new LiveChecker(safeStorage(), postLive(walled));
const signedOut = () => !!document.querySelector("#signin-bar:not([hidden])");
setLiveCtx({ checker: live, signedOut, online: () => navigator.onLine, pickedOut: new Map(), pickedHome: new Map(), origins: () => state.origins });
function setUpLive() {
  capturePasscode(location.hash, safeStorage(), () => history.replaceState(null, "", location.pathname + location.search));
}
/** The trip the open card checks live: its cached fare's airport and dates, even when that price is too old to show. */
function cardTrip(): SheetTrip | null {
  const c = state.card;
  if (c?.kind === "country") {
    const d = dates();
    let fares = (c.data?.fares ?? []).filter((f) => !f.oneWay);
    if (d) fares = fares.filter((x) => matches(x, d));
    const f = d ? globeFareFor(c.cc) : fares.reduce<Fare | null>((a, x) => (!a || x.price < a.price ? x : a), null) ?? globeFareFor(c.cc);
    return tripOf(f);
  }
  if (c?.kind === "state") return tripOf(statesShown().get(c.st) ?? null);
  return null;
}
const redrawCard = () => (state.card?.kind === "country" || state.card?.kind === "state") && render();

function monthChips(): MonthChip[] | null {
  if (!FLAGS.monthPicker) return null;
  return upcomingMonths().map((ym) => ({ ym, count: state.dateFiles.has(ym) ? countriesInMonth(state.dateFiles.get(ym)) : null }));
}

function refreshAll() {
  relist();
  repaint();
  updatePills();
  render();
  renderChip();
  if (state.card?.kind === "country") flyToCountry(state.card.cc, false);
  if (state.card?.kind === "state") flyToState(state.card.st, false);
}

/** Trip postcard (FLAGS.postcard): the fare rides on the button's data-*, the land comes from the loaded world. */
async function makePostcard(d: DOMStringMap) {
  const to = airportLatLng(d.dest ?? "") ?? airportLatLng(d.city ?? "");
  if (!to || !d.d || !d.r || !d.price) return toast("Couldn't place this trip on the map");
  const from = airportLatLng(d.o ?? "") ?? ([ORIGIN.lat, ORIGIN.lng] as [number, number]);
  toast("Making your postcard…", 1600);
  try {
    const svg = postcardSvg({
      price: Number(d.price),
      depart: d.d,
      return: d.r,
      originAirport: d.o ?? ORIGIN.code,
      destAirport: d.dest ?? "",
      destName: d.name ?? d.dest ?? "",
      countryName: countryName(d.cc ?? ""),
      twoTickets: d.kind === "2",
      seenDaysAgo: d.seen ? Number(d.seen) : null,
      from,
      to,
      land: world ? [...world.shapes.values()].flatMap((s) => s.features as never[]) : [],
    });
    const png = await svgToPng(svg);
    showPostcard(png, postcardFilename(d.name ?? "trip", d.d), `${d.name}, ${countryName(d.cc ?? "")}`, toast);
  } catch {
    toast("Couldn't make the postcard on this device");
  }
}

/** Prices on the list the dial filters (Anywhere and Dates views). */
const dialPrices = () => (state.fares ?? []).map((f) => f.price);
/** The budget in effect on home right now, or null (flag off, Countries view, a card open, or no limit). */
function budgetNow(): number | null {
  if (!FLAGS.budget || state.view === "country" || state.card) return null;
  return effective(state.filters.maxPrice, dialFor(dialPrices()));
}
/**
 * Rows over the budget: dimmed and moved below a divider ("Over $1,000 · 6"), so a sort other than cheapest
 * first never mixes them in. Rows keep their place in the chosen order on each side; ranks count the rest.
 */
function applyBudgetToList(b: number | null) {
  // The ranked list itself, not the pinned rare-find row's one-item list that can sit above it.
  const list = bodyEl.querySelector(":scope > .rank-list");
  if (!list) return;
  const fares = state.fares ?? [];
  list.querySelector(":scope > .over-divider")?.remove();
  const items = [...list.querySelectorAll<HTMLElement>(":scope > li")];
  items.forEach((li, i) => (li.dataset.i ??= String(i)));
  items.sort((a, b2) => Number(a.dataset.i) - Number(b2.dataset.i));
  const keep: HTMLElement[] = [];
  const over: HTMLElement[] = [];
  for (const li of items) {
    const out = !within(fares[Number(li.dataset.i)]?.price, b);
    li.classList.toggle("over-budget", out);
    (out ? over : keep).push(li);
  }
  keep.forEach((li, i) => {
    const r = li.querySelector(".rank");
    if (r) r.textContent = String(i + 1);
  });
  over.forEach((li) => {
    const r = li.querySelector(".rank");
    if (r) r.textContent = "·";
  });
  const divider = over.length ? Object.assign(document.createElement("li"), { className: "over-divider", textContent: `Over ${formatPrice(b!)} · ${over.length}` }) : null;
  list.append(...keep, ...(divider ? [divider] : []), ...over);
  bodyEl.querySelector(".bd-more")?.remove();
}

/**
 * The tab and each tab's dates in the URL, so they survive a PWA restart (an old ?trip= is dropped):
 * ?v=dates|country, ?m=YYYY-MM (Anywhere's month), ?d=&r=&flex= (the Dates tab). A card's trip dates aren't kept.
 */
function syncUrl() {
  const u = new URL(location.href);
  u.searchParams.delete("trip");
  writeFilter(u.searchParams, state.tabDates.dates);
  const m = state.tabDates.anywhere;
  if (m) u.searchParams.set("m", m.d.slice(0, 7));
  else u.searchParams.delete("m");
  if (state.view === "anywhere") u.searchParams.delete("v");
  else u.searchParams.set("v", state.view);
  history.replaceState(history.state, "", u);
}

/** Set one tab's dates; the other tabs, Surprise me and the lists' trips keep theirs. */
function setTabDates(view: View, f: DateFilter | null) {
  if (view === "country") return;
  state.tabDates[view] = f;
  if (f && view === "dates") state.flex = f.flex;
  syncUrl();
  if (f) loadDates(f);
  else refreshAll();
}

/** Set the open card's own trip dates (a tapped grid cell); cleared when the card closes. */
function setCardDates(f: DateFilter | null) {
  state.cardDates = f;
  if (f) loadDates(f);
  else refreshAll();
}

const chipEl = document.createElement("div");
chipEl.className = "date-chip hidden";
$(".top")!.appendChild(chipEl);
chipEl.addEventListener("click", (e) => {
  if (!(e.target as HTMLElement).closest("[data-chip=clear]")) return;
  if (state.card && state.cardDates) setCardDates(null);
  else setTabDates(state.view, null);
});

/** Chip under the header with the date selection and an x that clears it. */
function renderChip() {
  const f = dates();
  chipEl.classList.toggle("hidden", !f);
  if (f) chipEl.innerHTML = `<span>${esc(chipText(f))}</span><button type="button" class="chip-x" data-chip="clear" aria-label="Clear dates">×</button>`;
}

/** Each US state's shown fare (round trips only; date-matched when dates are set). */
function statesShown(flt: Filters = state.filters): Map<string, Fare | null> {
  const shown = stateShown(state.statesDoc, dates());
  if (!lengthOn(flt)) return shown;
  const nightsKeep = nightsKeepFor(flt);
  // Trip length: the state's cheapest stored round trip that fits (its fares list), else no fare.
  for (const [st, fare] of shown) {
    if (!fare || nightsKeep(fare)) continue;
    const e = state.statesDoc?.states?.[st];
    const f = dates();
    const pool = (e?.fares ?? []).filter((x) => !x.oneWay && x.return && nightsKeep(x) && (!f || matches(x, f)));
    const best = pool.reduce<Fare | null>((a, x) => (!a || x.price < a.price ? x : a), null);
    shown.set(st, best ? { ...best, state: st } : null);
  }
  return shown;
}

// ---- pills ---------------------------------------------------------------------------------------
const PILL_OFFSETS: Record<string, [number, number]> = { IS: [24, -40], MX: [38, 0], GB: [0, 7] };

/** Where a fare's pin goes: its airport (C79), or the country's anchor when the airport isn't placed (C67). */
function pinAt(f: Fare, cc: string): [number, number] | null {
  const ap = airportLatLng(f.destAirport);
  if (ap) return ap;
  const sh = world?.shapes.get(cc);
  return sh ? [sh.anchor[1], sh.anchor[0]] : null;
}
/** The home globe's priced places in pin order (C76): rare, then the cheapest, then C22's order. Only prices seen within 7 days. */
function pinnedFares(): { cc: string; f: Fare }[] {
  const now = Date.now();
  const budget = budgetNow();
  const rare = (f: Fare) => FLAGS.rareFind && (isRareFind(f) || (FLAGS.deals && isDeal(f.pctBelowUsual)));
  const all = [...shown()]
    .filter(([cc, s]) => s.fare && showable(s.fare, now) && fitsOrigin(s.fare) && !NOT_A_DESTINATION.has(cc) && world!.shapes.has(cc) && within(s.fare.price, budget) && fitsPlace(state.filters, { countries: [cc] }))
    .map(([cc, s]) => ({ cc, f: s.fare! }));
  const low = all.reduce<number>((m, x) => Math.min(m, x.f.price), Infinity);
  return all.sort((a, b) => Number(rare(b.f)) - Number(rare(a.f)) || Number(b.f.price === low) - Number(a.f.price === low) || byFitThenFresh(a.f, b.f, now)).slice(0, 60);
}
/** Routes for the home globe: one to each of the first 12 pinned places, rare ones marked (C71 to C74). */
function homeRoutes(): GlobeRoute[] {
  if (!state.globe || !world) return [];
  return pinnedFares()
    .slice(0, 12)
    .flatMap(({ cc, f }) => {
      const to = pinAt(f, cc);
      return to ? [{ key: cc, from: [ORIGIN.lat, ORIGIN.lng] as [number, number], to, kind: (FLAGS.rareFind && isRareFind(f) ? "rare" : "default") as GlobeRoute["kind"] }] : [];
    });
}

type StalePill = Pill & { stale?: boolean }; // dashes for a price seen 3 to 6 days ago (cross-lane: Globe draws the class)
function updatePills() {
  const g = state.globe;
  if (!g || !world || state.card?.kind === "trip" || state.card?.kind === "game") {
    globe.setPills([]);
    return;
  }
  const now = Date.now();
  const selected = state.card?.kind === "country" ? state.card.cc : null;
  const pills: StalePill[] = pinnedFares().map(({ cc, f }, i) => {
    const [lat, lng] = pinAt(f, cc)!;
    const rare = FLAGS.rareFind && (isRareFind(f) || (FLAGS.deals && isDeal(f.pctBelowUsual)));
    const off = PILL_OFFSETS[cc];
    return {
      cc,
      lat,
      lng,
      name: f.destAirport || countryShort(cc),
      price: formatPrice(f.price),
      color: rare ? "var(--pin-tab-rare)" : i === 0 ? "var(--pin-tab-low)" : "var(--pin-tab)",
      kind: cc === selected ? "selected" : rare ? "deal" : "default",
      rank: cc === selected ? -2 : rare ? -1 : i,
      dx: off?.[0],
      dy: off?.[1],
      stale: tierOf(f, now) === 1,
    };
  });
  if (statesOn() && fitsPlace(state.filters, { state: "DC", countries: [] })) {
    const sel = state.card?.kind === "state" ? state.card.st : null;
    // State pills rank after every country pill, so a crowded US never hides a country's price (C77).
    stateListFares(statesShown())
      .filter((f) => showable(f, now))
      .forEach((f, j) => {
        const sh = statesGeo!.shapes.get(f.state!);
        if (!sh) return;
        const [lng, lat] = sh.anchor;
        const me = f.state === sel;
        pills.push({ cc: `US-${f.state}`, lat, lng, name: f.state!, price: formatPrice(f.price), color: "var(--pin-tab)", kind: me ? "selected" : "default", rank: me ? -2 : 1000 + j, stale: tierOf(f, now) === 1 });
      });
    if (sel && !pills.some((p) => p.cc === `US-${sel}`)) {
      // C29: the place you've picked keeps its pin, with its code alone.
      const sh = statesGeo!.shapes.get(sel);
      if (sh) pills.push({ cc: `US-${sel}`, lat: sh.anchor[1], lng: sh.anchor[0], name: sel, price: "", color: "var(--pin-tab)", kind: "selected", rank: -2 });
    }
  }
  if (selected && !pills.some((p) => p.cc === selected) && world.shapes.has(selected)) {
    const [lng, lat] = world.shapes.get(selected)!.anchor;
    pills.push({ cc: selected, lat, lng, name: countryShort(selected), price: "", color: "var(--pin-tab)", kind: "selected", rank: -2 });
  }
  globe.setPills(pills);
}

// ---- rendering -----------------------------------------------------------------------------------
function render() {
  const c = state.card;
  if (!c && FLAGS.daysOff && daysOff.open) {
    bodyEl.innerHTML = daysOff.html();
    bodyEl.querySelector(":scope > .card-head")?.insertAdjacentHTML("afterend", filterBar("daysoff"));
  } else if (!c && FLAGS.leaderboard && board.open) {
    const f = state.filters;
    const many = f.countries !== "any" && f.countries !== 1;
    const s = f.boardSort;
    const perMile = (e: { price: number; legs: Fare[] }) => centsPerMile(e.price, legsMiles(e.legs, placeLatLng));
    bodyEl.innerHTML = board.html(
      (e) => fitsTrip(f, { depart: e.depart, return: e.return, price: e.price }) && fitsCountries(f, e.countries.length) && fitsPlace({ where: "all", regions: f.regions }, { countries: e.countries }),
      nothingFitsHtml(many ? `No trip with real fares covers ${f.countries === 3 ? "3 or more" : "2"} countries yet` : "Nothing fits your filters", boardFixes()),
      {
        order: (es) =>
          s.key === "price" ? sortByValue(es, (e) => e.price, s.desc) : s.key === "perMile" ? sortByValue(es, perMile, s.desc, (a, b) => a.price - b.price) : es,
        metric: s.key === "perMile" ? (e) => { const c = perMile(e); return c == null ? "" : formatCentsPerMile(c); } : undefined,
        sortLine: sortLineHtml(f, "board"),
      },
    );
    if (many) bodyEl.querySelector(".fb-empty .empty-title")?.insertAdjacentHTML("afterend", `<div class="muted">A trip through several countries shows up only once every leg between the stops has a real fare.</div>`);
    bodyEl.querySelector(":scope > .card-head")?.insertAdjacentHTML("afterend", filterBar("board"));
  } else if (!c) {
    const fares = state.fares;
    const f = state.filters;
    const info = state.listInfo;
    // The Dates tab's native date fields stay mounted across renders (iOS picker; ui/src/date-sheet.ts).
    renderKeepingDateSheet(bodyEl, homeHtml({
      view: state.view,
      shown: shown(),
      dates: dates(),
      filterBar: state.filtersOpen ? filterBar(state.view) : "",
      filtered: !!fares && !fares.length && info.unfiltered > 0,
      allOld: info.allOld,
      signedOut: signedOut(),
      chips: state.view === "country" ? "" : dockChipsHtml({
        filters: f,
        count: filterCount(f, state.view) - (f.maxPrice != null ? 1 : 0) - (f.where !== "all" ? 1 : 0),
        dates: dates(),
        stops: state.stops,
        place: state.trainList ? "train" : f.where,
        placeOpen: state.placeOpen,
        showing: fares && info.unfiltered > fares.length ? { shown: fares.length, of: info.unfiltered } : null,
      }),
      trains: state.trainList && state.view !== "country" ? trainListHtml(usStateName, trainDays().out, trainDays().back) : "",
      emptyHtml: listEmptyHtml(),
      sortLine: sortLineHtml(f, state.view),
      metric: listMetric(),
      hiddenNote: info.hiddenByLength > 0 ? hiddenNoteHtml(`${info.hiddenByLength} ${info.hiddenByLength === 1 ? "place" : "places"} hidden by trip length`, "anyLength", "Show all lengths") : "",
      index: { hideUnpriced: f.hideUnpriced, sort: f.countrySort, wish: state.view === "country" ? wishSet() : new Set(), maxPrice: f.maxPrice, place: f },
      flex: state.flex,
      globe: state.globe,
      fares: state.fares,
      states: statesOn() && state.statesDoc ? statesShown() : null,
      months: monthChips(),
      loading: state.loading,
      error: state.error,
      cached: state.cached,
      fixtures: usingFixtures(),
    }));
    // Entry chips (Landfall, Countries per dollar) under the source line on the Anywhere list.
    // A2 3.9: one `More ways to pick` row at the end of the list (Landfall, Fewest days off, Countries per dollar).
    if (state.view === "anywhere") {
      const more = exploreHtml({ landfall: FLAGS.landfall ? landfall.chipText() : null, daysOff: FLAGS.daysOff, leaderboard: FLAGS.leaderboard });
      if (more) bodyEl.insertAdjacentHTML("beforeend", `<section class="more-ways"><div class="caption">More ways to pick</div>${more}</section>`);
    }
    // Budget dial over the list (Anywhere and Dates).
    if (FLAGS.budget && state.view !== "country") {
      bodyEl.querySelector(":scope > .rank-list")?.insertAdjacentHTML("beforebegin", dialHtml(dialPrices(), state.filters.maxPrice, () => "var(--link)"));
      applyBudgetToList(budgetNow());
    }
  } else if (c.kind === "country") {
    const d = dates();
    const extraHtml = FLAGS.dateGrid ? gridSectionHtml(c.cc, d ? { depart: d.d, return: d.r } : null) : "";
    bodyEl.innerHTML = countryHtml({ ...c, globeFare: globeFareFor(c.cc), noWayHome: noWayHomeFor(c.cc), dated: datedFor(c.cc), extraHtml });
  } else if (c.kind === "state") {
    bodyEl.innerHTML = stateHtml({ st: c.st, doc: state.statesDoc, shown: statesShown().get(c.st) ?? null, filter: dates(), loading: state.statesLoading });
  } else if (c.kind === "game") {
    bodyEl.innerHTML = landfall.html();
    requestAnimationFrame(fitGameSheet);
  } else if (c.kind === "trip") {
    bodyEl.innerHTML = `<div class="tb">${tripBuilder.html()}</div>`;
  } else {
    bodyEl.innerHTML = antipodeHtml(c);
  }
  document.body.classList.toggle("card-open", !!c);
  renderTop();
  renderChip();
  renderLegend();
  fixtureChip.classList.toggle("hidden", !usingFixtures());
}

/** Train rows fill in a picked day (Exact or ±3), never a month or a window. */
const trainDays = () => trainDates(dates());

/** The shared filter bar for a screen (Scope: anywhere, dates, country, board, daysoff). */
function filterBar(scope: Scope): string {
  const shown = (scope === "anywhere" || (scope === "dates" && dates())) && state.fares ? state.fares.length : null;
  return filterBarHtml(state.filters, scope, state.filtersOpen, { shown });
}

/** The screen the filter bar is on (for a chip's x and what it offers). */
function currentScope(): Scope {
  if (!state.card && FLAGS.daysOff && daysOff.open) return "daysoff";
  if (!state.card && FLAGS.leaderboard && board.open) return "board";
  return state.view;
}

/** Countries a list row covers (a multi-country trip lists each stop's country). */
function rowCountries(f: Fare): string[] {
  const out = new Set([f.countryCode]);
  for (const p of f.trip?.pieces ?? []) {
    const cc = p.countryCode;
    if (cc && !NOT_A_DESTINATION.has(cc)) out.add(cc);
  }
  return [...out];
}

/** The Anywhere/Dates list for some filters: place-filtered, still cheapest first (no sort, no price). */
function listFaresFor(flt: Filters, opts: { old?: boolean } = {}): Fare[] {
  if (!state.globe) return [];
  const now = Date.now();
  const ranked = homeList(shownWith(dates(), flt));
  const all = !statesOn() || !state.statesDoc ? ranked : mergeByPrice(ranked, stateListFares(statesShown(flt)));
  const q = state.query.trim().toLowerCase();
  const named = (f: Fare) => !q || (f.state ? usStateName(f.state) : countryName(f.countryCode)).toLowerCase().includes(q) || (f.destCityName ?? "").toLowerCase().includes(q);
  return all.filter((f) => (opts.old || showable(f, now)) && fitsPlace(flt, { state: f.state, countries: rowCountries(f) }) && fitsStops(f.stops, state.stops) && fitsOrigin(f) && named(f));
}

/** The list in the chosen order. Rows with no number (an airport we can't place) go last. */
function sortList(fares: Fare[], flt: Filters): Fare[] {
  const s = flt.listSort;
  const byPrice = (a: Fare, b: Fare) => a.price - b.price;
  // C22: trips you'd take first, then fresh first; a sort you pick yourself beats it.
  if (s.key === "price" && !s.desc) {
    const now = Date.now();
    return [...fares].sort((a, b) => byFitThenFresh(a, b, now));
  }
  if (s.key === "perMile") return sortByValue(fares, (f) => centsPerMile(f.price, tripMiles(f, placeLatLng)), s.desc, byPrice);
  if (s.key === "distance") return sortByValue(fares, (f) => awayMiles(f, placeLatLng), s.desc, byPrice);
  return s.desc ? sortByValue(fares, (f) => f.price, true) : fares;
}

/** The active sort's number on each row (nothing for price, which every row already shows). */
function listMetric(): ((f: Fare) => string) | undefined {
  const k = state.filters.listSort.key;
  if (k === "perMile")
    return (f) => {
      const c = centsPerMile(f.price, tripMiles(f, placeLatLng));
      return c == null ? "" : formatCentsPerMile(c);
    };
  if (k === "distance")
    return (f) => {
      const m = awayMiles(f, placeLatLng);
      return m == null ? "" : formatAway(m);
    };
  return undefined;
}

/** Recompute the list and what the filters hide from it (one pass per change, not per render). */
function relist() {
  if (!state.globe) return void (state.fares = null); // couldn't load: never an empty list, which reads as "No fares"
  const f = state.filters;
  state.fares = state.globe ? sortList(listFaresFor(f), f) : [];
  const n = state.fares.length;
  const anyLength = { ...f, minNights: null, maxNights: null };
  const lengthHides = lengthOn(f) ? listFaresFor(anyLength).length - n : 0;
  state.listInfo = {
    hiddenByLength: n > 0 && lengthHides > 0 ? lengthHides : 0,
    unfiltered: n > 0 ? n : listFaresFor({ ...anyLength, where: "all", regions: [] }).length,
    fixes: n > 0 ? [] : listFixes(f),
    // C142: nothing left only because every saved price is over 7 days old
    allOld: n === 0 && listFaresFor(defaultFilters(), { old: true }).length > 0 && listFaresFor({ ...defaultFilters(), maxNights: null }).length === 0,
  };
}

/** One-tap ways out of an empty list, each with the real number of places it brings back. */
function listFixes(f: Filters): Fix[] {
  const scope = state.view;
  const out: Fix[] = [];
  const parts = changedParts(f, scope);
  const tries: { key: string; label: string; next: Filters }[] = [];
  for (const p of parts) {
    if (p.key === "regions") tries.push({ key: "regions", label: `Remove ${p.text}`, next: clearPart(f, "regions", scope) });
    if (p.key === "where") tries.push({ key: "where", label: "Show everywhere", next: clearPart(f, "where", scope) });
    if (p.key === "length") tries.push({ key: "length", label: `Remove ${p.text}`, next: clearPart(f, "length", scope) });
  }
  if (lengthOn(f)) tries.push({ key: "anyLength", label: "Any trip length", next: clearPart(f, "anyLength", scope) });
  for (const t of tries) {
    const n = listFaresFor(t.next).length;
    if (n > 0 && !out.some((x) => x.key === t.key)) out.push({ key: t.key, label: `${t.label} · ${n} ${n === 1 ? "place" : "places"}` });
    if (out.length === 2) break;
  }
  return out;
}

/** The empty list's message: the cause in words, the fixes, Reset all. */
function listEmptyHtml(): string {
  const parts = changedParts(state.filters, state.view).filter((p) => p.key !== "sort");
  // C30: `No fares match these filters.` and `Clear filters`, with the one-tap fixes that bring places back.
  const why = parts.length ? parts.map((p) => p.text).join(", ") : "the default trip length (up to 3 weeks)";
  return nothingFitsHtml("No fares match these filters.", state.listInfo.fixes, `${why}${dates() ? ", on these dates" : ""}`);
}

/** Fixes for an empty board (counts come from the board itself, so only the labels here). */
function boardFixes(): Fix[] {
  const parts = changedParts(state.filters, "board").filter((p) => p.key !== "sort" && p.key !== "countries");
  return parts.slice(0, 2).map((p) => ({ key: p.key, label: `Remove ${p.text}` }));
}


/** A filter chip, Reset or the dial changed the shared filters: keep them and redraw every list. */
function applyFilters(next: Filters) {
  const lengthChanged = next.minNights !== state.filters.minNights || next.maxNights !== state.filters.maxNights;
  state.filters = next;
  saveFilters(safeStorage(), next);
  daysOff.refilter();
  if (lengthChanged) loadMonths(); // no-op once the month files are in
  refreshAll();
}

/** The legend lives in the layers menu now (build-spec §3.2 as amended): no price colours, so it's three swatches. */
function renderLegend() {
  legendEl.innerHTML = "";
}

let toastTimer = 0;
function toast(text: string, ms = 2200) {
  toastEl.textContent = text;
  toastEl.classList.add("on");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("on"), ms);
}

// ---- data ----------------------------------------------------------------------------------------
async function loadHome() {
  const seq = ++loadSeq;
  state.loading = true;
  state.error = null;
  render();
  try {
    const g = await api.globe(null);
    if (seq !== loadSeq) return;
    state.globe = g.data;
    state.cached = g.cached;
    board.reset(g.data);
    relist();
    if (FLAGS.offline) showFreshness(g.data, g.cached, usingFixtures());
  } catch (e) {
    if (seq !== loadSeq) return;
    state.error = navigator.onLine ? "The fare service didn't answer." : "You're offline.";
  } finally {
    if (seq === loadSeq) {
      state.loading = false;
      repaint();
      updatePills();
      if (!state.card) render();
    }
  }
}

/**
 * The Anywhere list (ui/src/selection.ts): every country with a complete trip (and US states, DC round trips
 * only, merged by price), then the shared filters' place and sort (relist).
 */

function globeFareFor(cc: string): Fare | null {
  return shown().get(cc)?.fare ?? null;
}

/** A one-way out was seen but no way home (undated globe). */
function noWayHomeFor(cc: string): boolean {
  return shownFor(state.globe?.countries[cc]).noWayHome;
}

/** Country card with a date filter on: the matching fare, or "Nothing these dates, cheapest in <Month>: $X". */
function datedFor(cc: string) {
  const f = dates();
  if (!f) return null;
  const match = globeFareFor(cc);
  return {
    match,
    nothing: match ? null : nothingText(undatedCheapest(state.globe, cc)),
    keep: (x: Fare) => matches(x, f),
  };
}

/** Open a country's card; `dates` = one trip's exact dates for this card only (the tabs keep theirs). */
async function openCountry(cc: string, opts: { fly?: boolean; dates?: DateFilter | null } = {}) {
  cc = toIso2(cc) ?? cc;
  if (state.card?.kind === "game") landfall.hide();
  if (!state.card) state.savedPov = globe.g.pointOfView();
  state.cardDates = opts.dates ?? null;
  if (state.cardDates) void loadDates(state.cardDates);
  state.card = { kind: "country", cc } as Card; // so dates() and globeFareFor() see this card's trip dates
  const model: CountryModel = {
    cc,
    data: null,
    globeFare: globeFareFor(cc),
    asOf: state.globe?.asOf ?? null,
    loading: true,
    error: null,
    cached: false,
    moreOpen: false,
  };
  state.card = { kind: "country", ...model };
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  if (opts.fly !== false) flyToCountry(cc);
  if (FLAGS.priceHistory)
    void loadHistory(cc).then(() => {
      const c = state.card as Card;
      if (c && c.kind === "country" && c.cc === cc) render();
    });
  if (FLAGS.dateGrid) {
    loadGrid(cc, { fixtures: usingFixtures() }).then(() => {
      if (state.card?.kind === "country" && state.card.cc === cc) render();
    });
  }
  const [country] = await Promise.allSettled([api.country(cc, null)]);
  const card = state.card as Card;
  if (!card || card.kind !== "country" || card.cc !== cc) return;
  card.loading = false;
  if (country.status === "fulfilled") {
    card.data = country.value.data;
    card.cached = country.value.cached;
  } else card.error = "Couldn't load this country";
  render();
}

/** The antipode pin: Perth's fare if one was seen, otherwise the closest priced fare (docs/antipode-v1.md). */
async function openAntipode() {
  if (!state.card) state.savedPov = globe.g.pointOfView();
  state.cardDates = null;
  state.card = { kind: "antipode", loading: true, asOf: state.globe?.asOf ?? null, perth: null, closest: null, ladder: [] };
  globe.setRoute({ arcs: [{ from: [ORIGIN.lat, ORIGIN.lng], to: [ANTIPODE.lat, ANTIPODE.lng], style: "dotted" }], ground: [], nodes: [] });
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  globe.flyTo(ANTIPODE.lat, ANTIPODE.lng, globe.altitudeForRadius(2600));
  const [au, , progress] = await Promise.allSettled([
    api.country("AU", null),
    loadPlaces(),
    FLAGS.antipodeProgress ? loadProgress() : Promise.resolve(null),
  ]);
  const card = state.card as Card;
  if (card?.kind !== "antipode") return;
  const auFares = au.status === "fulfilled" ? au.value.data.fares.filter((f) => !f.oneWay) : [];
  if (au.status === "fulfilled") card.asOf = au.value.data.asOf;
  const perth = auFares.filter((f) => (f.destAirport === "PER" || f.destCity === "PER")).sort((a, b) => a.price - b.price)[0] ?? null;
  // No estimates on the antipode card (Chase, Dec 13): only real observed fares, and two-ticket rungs whose
  // tickets are both real.
  const pool = [
    ...auFares,
    ...(state.fares ?? []),
    ...[...shown().values()].flatMap((s) => (s.fare ? [s.fare] : [])),
  ];
  card.perth = perth;
  card.closest = perth ? null : byKmToGo(pool)[0] ?? null;
  card.ladder = ladderRungs(pool);
  if (FLAGS.antipodeProgress) {
    const doc = progress.status === "fulfilled" ? progress.value : null;
    card.progressHtml = progressHtml(progressView(doc, pool, airportLatLng));
  }
  card.loading = false;
  render();
}

/** US state card (FLAGS.usStates). */
function openState(st: string) {
  if (!statesOn()) return;
  if (!state.card) state.savedPov = globe.g.pointOfView();
  state.cardDates = null;
  state.card = { kind: "state", st };
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  flyToState(st);
}

function flyToState(st: string, fly = true) {
  const sh = statesGeo?.shapes.get(st);
  if (!sh) return;
  const [lng, lat] = sh.anchor;
  const fare = statesShown().get(st) ?? null;
  globe.setRoute(fare ? { arcs: [{ from: [ORIGIN.lat, ORIGIN.lng], to: [lat, lng], style: "solid" }], ground: [], nodes: [] } : null);
  if (!fly) return;
  globe.flyTo(lat, lng, Math.max(globe.altitudeForRadius(200), Math.min(globe.g.pointOfView().altitude, globe.defaultAltitude())));
}

/** FLAGS.usStates: load the state shapes and fares, then put them on the globe and in the list. */
async function loadStates() {
  if (!FLAGS.usStates) return;
  state.statesLoading = true;
  const [geo, doc] = await Promise.allSettled([loadStatesGeo(), api.states()]);
  state.statesLoading = false;
  if (geo.status === "fulfilled") statesGeo = geo.value;
  else console.warn("[antipode] US states shapes didn't load", geo.reason);
  if (doc.status === "fulfilled") state.statesDoc = doc.value.data;
  refreshAll();
}

function flyToCountry(cc: string, fly = true) {
  if (!world) return;
  const shape = world.shapes.get(cc);
  if (!shape) return;
  const [lng, lat] = shape.anchor;
  const fare = globeFareFor(cc);
  globe.setRoute(
    fare && !NOT_A_DESTINATION.has(cc)
      ? { arcs: [{ from: [ORIGIN.lat, ORIGIN.lng], to: [lat, lng], style: "solid" }], ground: [], nodes: [] }
      : null,
  );
  if (!fly) return;
  // C87: with a route, both ends in view up to 120 degrees apart, else the destination centred
  if (fare && !NOT_A_DESTINATION.has(cc)) return void globe.frameRoute([lat, lng]);
  globe.flyTo(lat, lng, Math.max(globe.altitudeForRadius(200), Math.min(globe.g.pointOfView().altitude, globe.defaultAltitude())));
}

function closeCard() {
  const c = state.card;
  if (!c) return;
  if (c.kind === "game") {
    landfall.hide();
    sheet.setHalfHeight(null); // undo Landfall's own height (the only caller, C104)
  }
  state.card = null;
  state.cardDates = null; // a trip's own dates end with its card
  relist();
  globe.setRoute(null);
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  if (state.savedPov) globe.flyBack(state.savedPov); // C86: 320 ms back
  state.savedPov = null;
}

// ---- Landfall, the daily geography game (FLAGS.landfall) ------------------------------------------
/** Audit 1, 5.2: size Landfall's sheet to what it shows, so Next is always on screen. The day over: full if it needs it. */
function fitGameSheet() {
  if (state.card?.kind !== "game") return;
  const last = bodyEl.lastElementChild;
  if (!last) return;
  const need = Math.ceil(last.getBoundingClientRect().bottom - sheet.el.getBoundingClientRect().top + bodyEl.scrollTop) + 12;
  if (!(need > 0)) return;
  const finished = !bodyEl.querySelector("[data-action=lf-lock],[data-action=lf-next]");
  sheet.setHalfHeight(need); // C104: Landfall is the only caller left
  sheet.snap(finished && need > sheet.heightOf("half") ? "full" : "half");
}
const landfall = createLandfall({
  storage: safeStorage,
  render: () => state.card?.kind === "game" && render(),
  toast: (t) => toast(t),
  draw: (r) => globe.setRoute(r),
  fit: (pts) => globe.fit(pts, 900, 1.15),
  flyTo: (lat, lng) => globe.flyTo(lat, lng, globe.defaultAltitude()),
  fareFor: (cc) => shownFor(state.globe?.countries[cc]).fare,
  countryAt: (lat, lng) => (world ? countryAt(world, lng, lat) : null),
  share: async (text) => {
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return "shared";
      }
    } catch (e) {
      if ((e as DOMException)?.name === "AbortError") return "shared";
    }
    try {
      await navigator.clipboard.writeText(text);
      return "copied";
    } catch {
      return "failed";
    }
  },
});

function openLandfall() {
  if (!FLAGS.landfall) return;
  if (state.card?.kind === "game") return;
  if (!state.card) state.savedPov = globe.g.pointOfView();
  else globe.setRoute(null);
  state.cardDates = null;
  state.card = { kind: "game" };
  sheet.snap("half");
  repaint();
  updatePills();
  landfall.show();
  render();
}

// ---- trip builder (FLAGS.tripBuilder) ------------------------------------------------
const tripBuilder = new TripBuilder({
  body: bodyEl,
  sheet: (_px, detent) => sheet.snap(detent), // C92, C104: heights live in sheet.ts; only Landfall sets one
  open: () => state.card?.kind === "trip",
  route: (r, fit) => {
    if (r && state.card?.kind !== "trip") return;
    globe.setRoute(r);
    if (fit && fit.length > 1) globe.fit(fit, 900, 0.9);
  },
  coords: (code) => {
    const p = placeSync(code);
    return p ? [p[0], p[1]] : null;
  },
  origin: [ORIGIN.lat, ORIGIN.lng],
  close: () => closeCard(),
  toast: (text) => toast(text),
  today: () => etDay(),
  openUrl: (url) => void window.open(url, "_blank", "noopener"),
  online: () => navigator.onLine,
});

function openTripBuilder(screen: "builder" | "trips" | "wishes") {
  if (!state.card) state.savedPov = globe.g.pointOfView();
  state.cardDates = null;
  state.card = { kind: "trip" };
  document.body.classList.add("card-open");
  loadPlaces().catch(() => {});
  const ready = usingFixtures() ? Promise.resolve(null) : connectRealPlanner();
  void ready.then((real) => real && tripBuilder.placesChanged());
  if (screen === "trips") void tripBuilder.openTrips();
  // The wishlist parses every wish, so it waits for real places (Morocco, Lisbon) before it opens.
  else if (screen === "wishes") void ready.then(() => tripBuilder.openWishes());
  else tripBuilder.openBuilder();
  updatePills();
}

// ---- events --------------------------------------------------------------------------------------
bodyEl.addEventListener("click", (e) => {
  if (state.card?.kind === "trip" && tripBuilder.onClick(e)) return;
  const t = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!t) return;
  const a = t.dataset.action;
  if (state.card?.kind === "game" && landfall.onAction(a)) return;
  if (a?.startsWith("do-") && !state.card && daysOff.open && daysOff.onAction(t)) return;
  switch (a) {
    case "landfall":
      openLandfall();
      break;
    case "postcard":
      void makePostcard(t.dataset);
      break;
    case "budget-clear":
      applyFilters({ ...state.filters, maxPrice: null });
      break;
    case "fb-toggle":
      state.filtersOpen = !state.filtersOpen;
      render();
      if (state.filtersOpen) sheet.snap("full");
      break;
    case "chip-dates":
      // `Any dates` opens the date panel (A2 4.4): exact, ±3 days, a month or a window.
      if (state.view !== "dates") {
        state.view = "dates";
        syncUrl();
        if (dates()) void loadDates();
        else refreshAll();
      }
      sheet.snap("full");
      break;
    case "chip-stops":
      state.stops = nextStops(state.stops);
      try {
        if (state.stops == null) safeStorage()?.removeItem(STOPS_KEY);
        else safeStorage()?.setItem(STOPS_KEY, String(state.stops));
      } catch {
        /* private mode */
      }
      refreshAll();
      break;
    case "chip-price":
      applyFilters({ ...state.filters, maxPrice: nextPrice(state.filters.maxPrice, MAX_PRICES) });
      break;
    case "chip-where":
      state.placeOpen = !state.placeOpen;
      render();
      break;
    case "set-place": {
      const p = t.dataset.place;
      state.placeOpen = false;
      state.trainList = p === "train";
      // US states come after countries when Everywhere shows both, and alone when it's set to US (C77).
      applyFilters(setFilter(state.filters, "where", p === "intl" || p === "us" ? p : "all"));
      break;
    }
    case "fb-set":
      applyFilters(setFilter(state.filters, t.dataset.key ?? "", t.dataset.val));
      break;
    case "fb-clear":
      applyFilters(clearPart(state.filters, t.dataset.key ?? "", currentScope()));
      break;
    case "fb-reset":
      state.filtersOpen = false;
      applyFilters(defaultFilters());
      toast("Filters reset: everywhere, up to 3 weeks, any price");
      break;
    case "star": {
      const cc = t.dataset.cc!;
      starred = toggleStarred(safeStorage(), cc);
      setStarred(starred);
      toast(starred.has(cc) ? `${countryName(cc)} added to your wishlist` : `${countryName(cc)} removed from your wishlist`);
      render();
      break;
    }
    case "days-off":
      daysOff.show();
      break;
    case "plan-trip":
    case "saved-trips":
    case "wishlist":
      if (!FLAGS.tripBuilder) return;
      openTripBuilder(a === "saved-trips" ? "trips" : a === "wishlist" ? "wishes" : "builder");
      break;
    case "view": {
      const v = t.dataset.view as View;
      if (v === state.view) return;
      state.view = v;
      syncUrl();
      if (dates()) loadDates();
      else refreshAll(); // each tab has its own dates, so the globe and the list change with the tab
      break;
    }
    case "open":
      e.preventDefault();
      openCountry(t.dataset.cc!);
      break;
    case "state":
      e.preventDefault();
      openState(t.dataset.st!);
      break;
    case "close":
      closeCard();
      break;
    case "more": {
      const c = state.card;
      if (c?.kind !== "country") return;
      c.moreOpen = true;
      render();
      sheet.snap("full");
      break;
    }
    case "age":
      if (t.dataset.asof) toast(fetchedText(t.dataset.asof));
      break;
    case "retry":
      loadHome();
      break;
    case "check-live": {
      const trip = cardTrip();
      if (!trip) return;
      e.preventDefault();
      void live.check(requestFor(trip), redrawCard);
      break;
    }
    case "live-hide": {
      const trip = cardTrip();
      if (trip) live.hide(requestFor(trip));
      render();
      break;
    }
    case "live-pick-out":
    case "live-pick-home": {
      const trip = cardTrip();
      const lc = liveCtx();
      if (!trip || !lc) return;
      const req = requestFor(trip);
      const i = Number(t.dataset.i ?? 0);
      if (a === "live-pick-out") {
        lc.pickedOut.set(liveKey(req), i);
        render();
        sheet.snap("half");
      } else {
        const out = live.fresh(req);
        const flights = (out?.flights ?? []).filter((x) => x.price > 0).sort((x, y) => x.price - y.price);
        const chosen = flights[Math.min(lc.pickedOut.get(liveKey(req)) ?? 0, flights.length - 1)];
        if (chosen?.next) lc.pickedHome.set(liveKey(returnsRequest(req, chosen.next)), i);
        render();
      }
      break;
    }
    case "live-home": {
      // A round trip's second search: the flights home for the flight out you picked (A2 4.7).
      const trip = cardTrip();
      const lc = liveCtx();
      if (!trip || !lc) return;
      const req = requestFor(trip);
      const out = live.fresh(req);
      const flights = (out?.flights ?? []).filter((x) => x.price > 0).sort((x, y) => x.price - y.price);
      const chosen = flights[Math.min(lc.pickedOut.get(liveKey(req)) ?? 0, flights.length - 1)] ?? cheapest(out);
      if (chosen?.next) void live.check(returnsRequest(req, chosen.next), redrawCard);
      break;
    }
    case "sign-in":
      signIn();
      break;
    case "open-layers":
      openLayers();
      break;
    case "pick-dates":
      // `Pick a date` on a train row, `Change dates` after a live check: the date panel (Dates tab).
      if (state.card) closeCard();
      state.view = "dates";
      syncUrl();
      render();
      sheet.snap("full");
      break;
    case "clear-return":
      if (state.tabDates.dates) setTabDates("dates", { ...state.tabDates.dates, r: null });
      break;
    case "when-month": {
      // Anywhere by month (FLAGS.monthPicker): "" = any time (clears the filter), else the whole month.
      if (!FLAGS.monthPicker) return;
      const ym = t.dataset.ym ?? "";
      setTabDates("anywhere", /^\d{4}-\d{2}$/.test(ym) ? monthFilter(ym) : null);
      break;
    }
    case "flex": {
      const flex: Flex = parseFlex(t.dataset.flex);
      state.flex = flex;
      const cur = state.tabDates.dates;
      if (cur) setTabDates("dates", { ...cur, flex, r: flex === "month" ? null : cur.r });
      else render();
      break;
    }
    case "grid-cell":
    case "grid-month": {
      const got = onGridAction(t);
      if (got === "redraw") render();
      else if (got) {
        setCardDates({ d: got.d, r: got.r, flex: 0 }); // this card's trip only; the tabs keep their dates
      }
      break;
    }
    case "visited": {
      const cc = t.dataset.cc!;
      setVisited(cc, !isVisited(cc));
      break;
    }
    case "leaderboard":
      board.show(state.globe);
      break;
    case "leaderboard-close":
      board.hide();
      break;
    case "leaderboard-all":
      board.showAll();
      break;
    case "leaderboard-retry":
      board.retry(state.globe);
      break;
  }
});

// Trip builder: typing, Enter in the composer, form submit (only while its sheet is open).
bodyEl.addEventListener("input", (e) => {
  if (state.card?.kind === "trip") return void tripBuilder.onInput(e);
  const t = e.target as HTMLInputElement;
  if (!t.classList?.contains("bd-range")) return;
  // Budget dial drag: relight in place (a re-render would drop the thumb), then the globe and the list.
  const root = t.closest<HTMLElement>(".budget");
  if (!root) return;
  const b = updateDial(root, dialPrices(), Number(t.value));
  state.filters = { ...state.filters, maxPrice: b };
  saveFilters(safeStorage(), state.filters);
  applyBudgetToList(b);
  // Repaint the globe texture only when a country actually crosses the line (a 4K repaint per step is slow on a phone).
  const n = dialPrices().filter((p) => within(p, b)).length;
  if (n === lastDialCount) return;
  lastDialCount = n;
  repaint();
  updatePills();
});
let lastDialCount = -1;
bodyEl.addEventListener("keydown", (e) => void (state.card?.kind === "trip" && tripBuilder.onKeydown(e)));
bodyEl.addEventListener("submit", (e) => void (state.card?.kind === "trip" && tripBuilder.onSubmit(e)));

// Native date fields (iOS shows its own picker; "change" fires when it closes).
bodyEl.addEventListener("change", (e) => {
  if (state.card?.kind === "trip" && tripBuilder.onChange(e)) return;
  const t = e.target as HTMLInputElement;
  const key = t.dataset?.date;
  if (key !== "d" && key !== "r") return;
  if (key === "r") commitReturn(t);
  const next = nextTabDates(state.tabDates.dates, key, t.value, state.flex);
  if (next !== undefined) return setTabDates("dates", next);
  // A3 3.4: a Return before Depart (or before any Depart) is refused, and says why.
  const why = key === "r" ? returnProblem(state.tabDates.dates, t.value) : "";
  if (why) {
    t.value = state.tabDates.dates?.r ?? "";
    toast(why);
  }
});
// Return opens on the Depart month: an empty Return holds the Depart day while its picker is open.
const departDay = () => state.tabDates.dates?.d ?? null;
const returnField = (e: Event) => {
  const t = e.target as HTMLInputElement | null;
  return t?.dataset?.date === "r" ? t : null;
};
// Audit 1, 5.4: prime on touch only, so tabbing through on a desktop never sets a Return. When the picker closes,
// what the field shows is the answer: picking the Depart day (which sends no `change` on iOS) keeps it.
bodyEl.addEventListener("pointerdown", (e) => {
  const f = returnField(e);
  if (f && (e as PointerEvent).pointerType === "touch") primeReturn(f, departDay());
}, true);
bodyEl.addEventListener("focusout", (e) => {
  const f = returnField(e);
  const day = f && settleReturn(f);
  const next = day ? nextTabDates(state.tabDates.dates, "r", day, state.flex) : undefined;
  if (next !== undefined) setTabDates("dates", next);
});

onVisitedChange(() => {
  repaint();
  render();
  renderLayers();
});
onModeChange(() => render());

$("#btn-recenter")!.addEventListener("click", () => {
  if (state.card) closeCard();
  globe.home();
});

window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (state.card) closeCard();
});

// ---- top bar (Audit 2, 4.4): origins, trip type, layers; on a fare, ← Globe and the route -----------------
const DC3 = ["BWI", "DCA", "IAD"];
/** Hoisted: state reads it before DC3 exists, so it keeps its own list. */
function readOrigins(store: Storage | null): string[] {
  const all = ["BWI", "DCA", "IAD"];
  try {
    const v = JSON.parse(store?.getItem("antipode.origins") ?? "null");
    const ok = Array.isArray(v) ? all.filter((c) => v.includes(c)) : [];
    return ok.length ? ok : all;
  } catch {
    return all;
  }
}
/** A trip from an airport you've picked (a 2-ticket trip leaves from its first ticket's). */
const fitsOrigin = (f: Fare) => state.origins.length === 3 || !f.originAirport || state.origins.includes(f.originAirport);
const topEl = $("#top")!;
const topMenu = $("#top-menu")!;
const milesBetween = (a: [number, number] | null, b: [number, number] | null) => {
  if (!a || !b) return null;
  const r = Math.PI / 180, [la1, lo1] = a, [la2, lo2] = b;
  const h = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return Math.round(3958.8 * 2 * Math.asin(Math.sqrt(h)));
};
function renderTop() {
  const o = topEl.querySelector<HTMLElement>(".top-origins")!, t = topEl.querySelector<HTMLElement>(".top-trip")!;
  const c = state.card;
  const f = c?.kind === "country" ? globeFareFor(c.cc) : c?.kind === "state" ? statesShown().get(c.st) ?? null : null;
  if (c && c.kind !== "trip" && c.kind !== "game") {
    o.textContent = "← Globe";
    o.dataset.top = "back";
    o.setAttribute("aria-label", "Back to the globe");
    const mi = f ? milesBetween(airportLatLng(f.originAirport), airportLatLng(f.destAirport)) : null;
    t.textContent = f && showable(f) ? `${f.originAirport} → ${f.destAirport}${mi ? ` · ${mi.toLocaleString("en-US")} mi` : ""}` : "";
    t.dataset.top = "";
    t.hidden = !t.textContent;
  } else {
    o.textContent = state.origins.length === 3 ? "DC · DCA IAD BWI" : `DC · ${state.origins.join(" ")}`;
    o.dataset.top = "origins";
    o.removeAttribute("aria-label");
    t.textContent = "Round trip";
    t.dataset.top = "trip";
    t.hidden = false;
  }
}
function openTopMenu(kind: "origins" | "trip") {
  if (kind === "origins") {
    topMenu.innerHTML = DC3.map(
      (c) => `<button type="button" role="menuitemcheckbox" class="lp-choice${state.origins.includes(c) ? " on" : ""}" aria-checked="${state.origins.includes(c)}" data-origin="${c}"><span class="lp-tick" aria-hidden="true">${state.origins.includes(c) ? "✓" : ""}</span><span>${c}</span></button>`,
    ).join("");
  } else {
    // Trip type lives here and in the planner, one setting (C112). One way comes with live searches from any airport (P1.2).
    topMenu.innerHTML = `<button type="button" role="menuitemradio" class="lp-choice on" aria-checked="true" data-trip="rt"><span class="lp-tick" aria-hidden="true">✓</span><span>Round trip</span></button><button type="button" role="menuitemradio" class="lp-choice" aria-checked="false" data-trip="multi"><span class="lp-tick" aria-hidden="true"></span><span>Multi-city</span></button>`;
  }
  topMenu.hidden = false;
}
topEl.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-top],[data-origin],[data-trip]");
  if (!b) return;
  e.stopPropagation();
  if (b.dataset.origin) {
    const code = b.dataset.origin;
    const next = state.origins.includes(code) ? state.origins.filter((x) => x !== code) : DC3.filter((x) => x === code || state.origins.includes(x));
    state.origins = next.length ? next : [...DC3]; // at least one airport
    try {
      safeStorage()?.setItem("antipode.origins", JSON.stringify(state.origins));
    } catch {
      /* private mode */
    }
    openTopMenu("origins");
    refreshAll();
    return;
  }
  if (b.dataset.trip) {
    topMenu.hidden = true;
    if (b.dataset.trip === "multi" && FLAGS.tripBuilder) openTripBuilder("builder");
    return;
  }
  const k = b.dataset.top;
  if (k === "back") return closeCard();
  if (k === "origins" || k === "trip") {
    if (!topMenu.hidden && topMenu.dataset.kind === k) return void (topMenu.hidden = true);
    topMenu.dataset.kind = k;
    openTopMenu(k);
  }
});
document.addEventListener("pointerdown", (e) => {
  if (!topMenu.hidden && !topEl.contains(e.target as Node)) topMenu.hidden = true;
});

// The dock's search field (Audit 2, 4.4; C95, C96): tapping it raises the sheet to full, so results sit above the keyboard.
const searchEl = $<HTMLInputElement>("#search")!;
searchEl.addEventListener("focus", () => {
  if (state.card) closeCard();
  sheet.snap("full");
});
searchEl.addEventListener("input", () => {
  state.query = searchEl.value;
  relist();
  render();
});
searchEl.closest("form")!.addEventListener("submit", (e) => {
  e.preventDefault();
  // "Boston to Lisbon" and other sentences go to the planner; a place name just filters the list.
  if (/\bto\b|\bfrom\b/i.test(searchEl.value) && FLAGS.tripBuilder) openTripBuilder("builder");
  searchEl.blur();
});
searchEl.addEventListener("blur", () => window.scrollTo(0, 0)); // A3 3.4: the page can stay shifted after the keyboard

// ---- layers popover: visited overlay, export / import ---------------------------------------------
let pendingImport: VisitedEntry[] | null = null;
let layersNote = "";

function renderLayers() {
  const on = overlayOn();
  const tick = (yes: boolean) => `<span class="lp-tick" aria-hidden="true">${yes ? "✓" : ""}</span>`;
  const styleRow = (id: GlobeStyle, label: string) =>
    `<button type="button" class="lp-choice${mapStyle === id ? " on" : ""}" role="radio" aria-checked="${mapStyle === id}" data-style="${id}">${tick(mapStyle === id)}<span>${label}</span></button>`;
  const pref = theme.pref();
  // C121: three rows with a tick; `Atlantic Timetable` doesn't fit a 3-way control at 280 wide.
  const themeRows = THEME_CHOICES.map(
    (c) => `<button type="button" class="lp-choice${pref === c.id ? " on" : ""}" role="radio" aria-checked="${pref === c.id}" data-theme-pick="${c.id}">${tick(pref === c.id)}<span>${c.label}</span></button>`,
  ).join("");
  const left = leftText(live.left.left, live.left.nextAt);
  const store = safeStorage();
  const hasPass = !!live.pass();
  const hasKey = !!store?.getItem(DEVICE_KEY);
  const adults = live.adults();
  layersPop.innerHTML = `<div class="lp-title">Map</div>
    <div class="lp-group" role="radiogroup" aria-label="Map style">${styleRow("globe", "Globe")}${styleRow("satellite", "Satellite")}</div>
    <div class="lp-title">Theme</div>
    <div class="lp-group" role="radiogroup" aria-label="Theme">${themeRows}</div>
    <div class="lp-legend" aria-label="Legend">
      <div class="lg-item"><i class="sw rare"></i>Rare find · check live</div>
      <div class="lg-item"><i class="sw low"></i>Lowest price</div>
      <div class="lg-item"><i class="sw old"></i>Seen 3 to 6 days ago</div>
    </div>
    <div class="lp-title">Live checks</div>
    ${left ? `<div class="lp-sub lp-left">${esc(left)}</div>` : ""}
    <form class="lp-form" data-layer-form="pass">
      <label class="lp-field"><span>Passcode</span><input type="password" name="pass" autocomplete="current-password" placeholder="${hasPass ? "Saved on this phone" : "Five words"}"></label>
      <button type="submit" class="lp-link strong">${hasPass ? "Change" : "Save"}</button>
    </form>
    <div class="lp-row"><span>Travellers</span><span class="lp-step"><button type="button" class="lp-btn" data-layer="adults-" aria-label="One fewer">−</button><b>${adults}</b><button type="button" class="lp-btn" data-layer="adults+" aria-label="One more">+</button></span></div>
    <details class="lp-key"><summary>Device key (optional)</summary>
      <form class="lp-form" data-layer-form="key">
        <label class="lp-field"><span>Vercel bypass secret</span><input type="password" name="key" autocomplete="off" placeholder="${hasKey ? "Saved on this phone" : "Only if Sign in doesn't bring you back"}"></label>
        <button type="submit" class="lp-link strong">${hasKey ? "Change" : "Save"}</button>
        ${hasKey ? `<button type="button" class="lp-link" data-layer="forget-key">Forget it</button>` : ""}
      </form>
      <div class="lp-sub">It renews your sign-in by itself. It opens every deployment of the site, and stays on this phone.</div>
    </details>
    <div class="lp-title">Places you've been</div>
    <label class="lp-row"><span>Visited overlay</span><input type="checkbox" class="switch" data-layer="overlay" ${on ? "checked" : ""} ${
      FLAGS.visited ? "" : "disabled"
    }></label>
    <div class="lp-sub">${visitedCount()} visited · stored on this device${FLAGS.twists && beenThereCount() ? ` · ${beenThereCount()} been there (config)` : ""}</div>
    ${
      pendingImport
        ? `<div class="lp-confirm"><div>Import ${pendingImport.length} ${pendingImport.length === 1 ? "country" : "countries"}?</div>
           <button type="button" class="lp-link strong" data-layer="merge">Merge</button>
           <button type="button" class="lp-link" data-layer="replace">Replace</button>
           <button type="button" class="lp-link" data-layer="cancel">Cancel</button></div>`
        : `<button type="button" class="lp-link" data-layer="export">⬆ Export visited…</button>
           <button type="button" class="lp-link" data-layer="import">⬇ Import visited…</button>`
    }
    ${layersNote ? `<div class="lp-sub" role="status">${esc(layersNote)}</div>` : ""}`;
}
function setMapStyle(next: GlobeStyle) {
  if (next === mapStyle) return;
  document.body.classList.replace(`map-${mapStyle}`, `map-${next}`);
  mapStyle = next;
  saveMapStyle(safeStorage(), next === "satellite" ? "satellite" : "prices");
  (globe as StyledGlobe).setMapStyle?.(next);
  renderLayers();
}
function openLayers() {
  layersPop.classList.add("open");
  layersBtn.classList.add("on");
  renderLayers();
}

const fileInput = document.createElement("input");
fileInput.type = "file";
fileInput.accept = ".json,application/json";
fileInput.hidden = true;
document.body.appendChild(fileInput);
fileInput.addEventListener("change", async () => {
  const f = fileInput.files?.[0];
  fileInput.value = "";
  if (!f) return;
  try {
    const parsed = parseVisitedFile(JSON.parse(await f.text()));
    if (!parsed) throw new Error("bad");
    pendingImport = parsed;
    layersNote = "";
  } catch {
    layersNote = "Couldn't read that file";
  }
  renderLayers();
});

layersPop.addEventListener("click", async (e) => {
  const tile = (e.target as HTMLElement).closest<HTMLElement>("[data-style]");
  if (tile) return void setMapStyle(tile.dataset.style === "satellite" ? "satellite" : "globe");
  const pick = (e.target as HTMLElement).closest<HTMLElement>("[data-theme-pick]");
  if (pick) {
    theme.set(pick.dataset.themePick === "atlantic" || pick.dataset.themePick === "flight-deck" ? pick.dataset.themePick : "auto");
    return void renderLayers();
  }
  const t = (e.target as HTMLElement).closest<HTMLElement>("[data-layer]");
  if (!t) return;
  switch (t.dataset.layer) {
    case "export": {
      const r = await shareExport();
      layersNote = r === "downloaded" ? "Saved antipode-visited.json" : r === "shared" ? "Shared" : "";
      renderLayers();
      break;
    }
    case "import":
      fileInput.click();
      break;
    case "merge":
    case "replace": {
      const n = pendingImport?.length ?? 0;
      if (pendingImport) importVisited(pendingImport, t.dataset.layer);
      pendingImport = null;
      layersNote = `Imported ${n} ${n === 1 ? "country" : "countries"}`;
      renderLayers();
      break;
    }
    case "cancel":
      pendingImport = null;
      renderLayers();
      break;
    case "adults-":
    case "adults+":
      live.setAdults(live.adults() + (t.dataset.layer === "adults+" ? 1 : -1));
      renderLayers();
      redrawCard();
      break;
    case "forget-key":
      safeStorage()?.removeItem(DEVICE_KEY);
      layersNote = "Device key removed from this phone";
      renderLayers();
      break;
  }
});
// The passcode and the device key: typed once, kept on this phone, never shown again (both are password fields).
layersPop.addEventListener("submit", (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const field = form.querySelector("input") as HTMLInputElement | null;
  const v = field?.value.trim() ?? "";
  if (!v) return;
  if (form.dataset.layerForm === "pass") {
    live.setPass(v);
    layersNote = "Passcode saved on this phone";
  } else if (form.dataset.layerForm === "key") {
    safeStorage()?.setItem(DEVICE_KEY, v);
    layersNote = "Device key saved on this phone";
  }
  renderLayers();
  redrawCard();
});
layersPop.addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.layer === "overlay") setOverlay(t.checked);
});

layersBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const open = layersPop.classList.toggle("open");
  layersBtn.classList.toggle("on", open);
  if (open) renderLayers();
});
document.addEventListener("pointerdown", (e) => {
  if (!layersPop.classList.contains("open")) return;
  if (layersPop.contains(e.target as Node) || layersBtn.contains(e.target as Node)) return;
  layersPop.classList.remove("open");
  layersBtn.classList.remove("on");
});

// ---- boot ----------------------------------------------------------------------------------------
async function boot() {
  sheet.snap("half", false);
  render();
  renderChip();
  loadHome();
  loadDates(); // the tab's dates from the URL (?m= / ?d=...) survive a PWA restart
  loadMonths(); // month chips (FLAGS.monthPicker) and the trip-length filter
  setUpLive();
  loadStates(); // FLAGS.usStates only
  // Airports are what price per mile and distance sort on: re-sort once they're in.
  loadPlaces().then(() => (state.card ? render() : state.filters.listSort.key !== "price" ? refreshAll() : undefined));
  try {
    world = await loadWorld(); // country shapes: what a tap on the globe opens (the picture is the globe's own, C83)
    repaint();
    updatePills();
    $("#splash")?.classList.add("gone");
    if (globeOff) openListFull();
  } catch (e) {
    console.error(e);
    toast("Couldn't load the map");
    $("#splash")?.classList.add("gone");
  }
  if (FLAGS.twists) mountTwistsUi();
  // Deep link: #/country/PT
  const m = location.hash.match(/^#\/country\/([A-Za-z]{2,3})$/);
  const deep = m ? toIso2(m[1]) ?? m[1].toUpperCase() : null;
  if (deep && countryInfo(deep)) openCountry(deep); // C113: #/country/ZZ opens nothing
  else if (m) history.replaceState(null, "", location.pathname + location.search);
  else if (location.hash === "#/landfall") openLandfall();
  else if (location.hash === "#/days-off" && FLAGS.daysOff) daysOff.show();
}
/** Backlog twists (FLAGS.twists, off by default): surprise me + weekend escapes buttons. */
function mountTwistsUi() {
  mountTwists({
    // Anywhere's own dates (its month chip) and the shared filters, never the Dates tab's dates.
    candidates: () =>
      [...shownWith(state.tabDates.anywhere)].flatMap(([cc, s]) =>
        s.fare && !NOT_A_DESTINATION.has(cc) && fitsTrip(state.filters, s.fare) && fitsPlace(state.filters, { countries: [cc] }) ? [{ cc, fare: s.fare }] : [],
      ),
    visited: () => new Set([...visitedSet(), ...beenThereSet()]),
    loadMonths: async (months) => {
      const got = await Promise.allSettled(months.map((m) => api.dates(m)));
      return got.map((r) => (r.status === "fulfilled" ? r.value.data : null));
    },
    openCountry: (cc) => openCountry(cc),
    openTrip: (cc, d, r) => openCountry(cc, { dates: { d, r, flex: 0 } }),
    toast,
  });
}

/** iOS doesn't reload a Home Screen app. Back after 15 minutes, on a new day, or signed in again: load everything afresh. */
let loadedOn = etDay(), hiddenAt = 0;
async function refreshIfStale(force = false) {
  if (!force && etDay() === loadedOn && Date.now() - hiddenAt < 15 * 60_000) return;
  loadedOn = etDay();
  state.dateFiles.clear();
  historyCache.clear();
  resetGridCache();
  await loadHome();
  void loadMonths();
  void loadStates();
  if (dates()) void loadDates();
  if (state.card?.kind === "country") void openCountry(state.card.cc, { fly: false, dates: state.cardDates });
  void navigator.serviceWorker?.getRegistration().then((r) => r?.update());
}
document.addEventListener("visibilitychange", () => (document.hidden ? void (hiddenAt = Date.now()) : (refreshAges(document), void refreshIfStale())));
// C143: ages say how old a price is right now, not when the list was drawn.
window.setInterval(() => !document.hidden && refreshAges(document), 60_000);
window.addEventListener("antipode:signed-in", () => void refreshIfStale(true));

boot();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("SW registration failed", e));
  });
}
if (import.meta.env.PROD) {
  if (FLAGS.offline) startOffline();
  else stopOffline();
}

// Debug handle for the console and screenshot tests.
(window as unknown as { antipode: unknown }).antipode = { state, openCountry, openState, globe: () => globe, rebuildGlobe, sheet, countryName, isRareFind };
