// Antipode (repo: fare-globe): app state and wiring between the globe, the sheet and the data.
import "./styles.css";
import "./tripbuilder/tripbuilder.css";
import { applyFlagParam } from "../../src/flags";
import { historyCache } from "./history/cache";
import { loadHistory } from "./history/load";
import { ANTIPODE } from "./antipode";
import { loadProgress } from "./progress/load";
import { progressHtml, progressView } from "./progress/view";
import { api, onModeChange, usingFixtures } from "./api";
import { countryName, countryShort, NOT_A_DESTINATION, toIso2 } from "./countries";
import { $, esc } from "./dom";
import { fetchedText, formatPrice } from "./format";
import { countryAt, loadPlaces, loadWorld, nearestCountry, ORIGIN, placeSync, type World } from "./geo";
import { GlobeView, type GlobeViewOptions, type Pill } from "./globe";
import { createPainter, type CountryStyle, type Painter } from "./paint";
import { fillFor, gameFill, lookFor, MAP_STYLES, outlineFor, readMapStyle, readPriceTint, saveMapStyle, savePriceTint, textureUrl, thumbUrl, type MapStyle } from "./map-style";
import { resolveOfflineFlag, showFreshness, startOffline, stopOffline } from "./offline";
import { isRareFind } from "./rules";
import { datedShown, filteredShown, homeList } from "./selection";
import { cheapCutoff, colorFor, GLOBE_OLD_FARE_DAYS, isDeal } from "./scale";
import { Sheet } from "./sheet";
import { textureWidthFor } from "./texture";
import { createLeaderboard } from "./leaderboard";
import { TripBuilder } from "./tripbuilder/controller";
import { connectRealPlanner } from "./tripbuilder/connect";
import { setTripVerifier } from "./tripbuilder/engine";
import { gridDatesFile, gridSectionHtml, loadGrid, onGridAction, resetGridCache } from "./date-grid";
import { commitReturn, nextTabDates, primeReturn, renderKeepingDateSheet, unprimeReturn } from "./date-sheet";
import { chipText, DEFAULT_FLEX, matches, monthsFor, nothingText, parseFilter, parseFlex, undatedCheapest, writeFilter, type DateFilter, type DatesFile, type Flex } from "./dates";
import { shownFor, shownMap, type Shown } from "./shown";
import { countriesInMonth, monthFilter, upcomingMonths, type MonthChip } from "./when";
import type { Fare, GlobeResponse } from "./types";
import { airportLatLng, antipodeHtml, byKmToGo, countryHtml, FLAGS, homeHtml, ladderRungs, setLiveVerifier, type AntipodeModel, type CountryModel, type View } from "./views";
import { capturePasscode, parseTripAttr, VerifyLive } from "./verify-live";
import type { StatesResponse } from "./types";
import { loadStatesGeo, mergeByPrice, stateAt, stateListFares, stateShown, type StatesGeo } from "./states";
import { stateHtml } from "./state-views";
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
import { beenThereCount, beenThereSet, withBeenThere } from "./twists/been-there";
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
  listInfo: { hiddenByLength: 0, unfiltered: 0, fixes: [] as Fix[] },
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
let painter: Painter | null = null;
let baseImage: CanvasImageSource | null = null;
/** US state shapes, loaded only when FLAGS.usStates is on */
let statesGeo: StatesGeo | null = null;
const statesOn = () => FLAGS.usStates && !!statesGeo;
/** Map style and the "Price colors" switch (ui/src/map-style.ts), read before the first paint so there's no flash. */
let mapStyle: MapStyle = readMapStyle(safeStorage());
let priceTint = readPriceTint(safeStorage());
const look = () => lookFor(mapStyle, priceTint);
document.body.classList.add(`map-${mapStyle}`);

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
let globe = new GlobeView($("#globe")!, globeOptions);
globe.setLook(look());

/** A lost WebGL context that never came back: build a new globe and put everything back on it. */
function rebuildGlobe() {
  const snap = globe.snapshot();
  globe.destroy();
  globe = new GlobeView($("#globe")!, globeOptions);
  globe.restore(snap);
  globe.setLook(look());
  if (painter) globe.setTextureCanvas(painter.canvas);
  console.info("[antipode] WebGL context lost; globe rebuilt");
}

sheet.onChange((d, top) => {
  globe.setSheetTop(top);
  globe.setPaused(d === "full");
  updateRotation();
});

// A swipe down on a destination card goes back to the list (the half-height home sheet) instead of
// leaving the card as a sliver at the bottom of the screen.
sheet.onCollapse(() => {
  const k = state.card?.kind;
  if (k !== "country" && k !== "state" && k !== "antipode") return false;
  closeCard();
  return true;
});

function updateRotation() {
  globe.setRotateAllowed(!state.card && sheet.detent !== "full");
}

// ---- texture ------------------------------------------------------------------------------------
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

/** A style's base at 2048 (quick on a phone). A style whose file won't load falls back to the dark base. */
async function loadBase(style: MapStyle): Promise<HTMLImageElement> {
  try {
    return await loadImage(textureUrl(style, 2048));
  } catch (e) {
    if (style === "prices") throw e;
    return loadImage(textureUrl("prices", 2048));
  }
}

/** On a big screen, swap in the 4096 base once it arrives, unless the style changed meanwhile. */
let baseSeq = 0;
function upgradeBase(style: MapStyle) {
  const seq = baseSeq;
  if (!painter || painter.canvas.width <= 2048) return;
  loadImage(textureUrl(style, 4096))
    .then((big) => {
      if (seq !== baseSeq) return;
      baseImage = big;
      repaint();
    })
    .catch(() => {});
}

/** Switch the globe's map style; only the active base stays in memory. */
async function setMapStyle(next: MapStyle) {
  if (next === mapStyle) return;
  document.body.classList.replace(`map-${mapStyle}`, `map-${next}`);
  mapStyle = next;
  saveMapStyle(safeStorage(), next);
  globe.setLook(look());
  renderLegend();
  renderLayers();
  const seq = ++baseSeq;
  if (!painter) return; // boot loads the saved style's base
  const img = await loadBase(next).catch(() => null);
  if (seq !== baseSeq) return;
  if (img) baseImage = img;
  repaint();
  upgradeBase(next);
}

function setPriceTint(on: boolean) {
  priceTint = on;
  savePriceTint(safeStorage(), on);
  renderLegend();
  repaint();
}

function textureWidth(): number {
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return textureWidthFor({ userAgent: navigator.userAgent, devicePixelRatio: window.devicePixelRatio, deviceMemory: mem });
}

let paintQueued = false;
function repaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    if (!painter || !baseImage) return;
    painter.paint(baseImage, styleFor(), statesOn() ? stateStyle() : undefined, look().paint);
    globe.setTextureCanvas(painter.canvas);
  });
}

function highlighted(): Set<string> {
  const c = state.card;
  if (!c) return new Set();
  if (c.kind === "country") return new Set([c.cc]);
  if (c.kind === "state" || c.kind === "trip" || c.kind === "game") return new Set();
  return new Set(["AU"]);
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
 * Verify live (FLAGS.verifyLive, docs/verify-live.md): take a #verify=<passcode> from the address once, then ask
 * /api/verify whether it is set up. Until it says so, the card shows only "Check live".
 */
let liveVerifier: VerifyLive | null = null;
async function setUpVerifyLive() {
  if (!FLAGS.verifyLive) return;
  const store = safeStorage();
  capturePasscode(location.hash, store, () => history.replaceState(null, "", location.pathname + location.search));
  liveVerifier = new VerifyLive(store, async (body) => {
    const r = await fetch("/api/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  });
  setLiveVerifier(liveVerifier);
  setTripVerifier(liveVerifier); // the trip planner's whole-trip cards use the same checker
  if (await liveVerifier.ping()) render();
}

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

function styleFor(): (cc: string) => CountryStyle {
  const map = shown();
  const overlay = FLAGS.visited && overlayOn();
  const visited = overlay ? withBeenThere(visitedSet(), FLAGS.twists) : new Set<string>();
  const prices = [...map].filter(([cc, s]) => s.fare && !NOT_A_DESTINATION.has(cc)).map(([, s]) => s.fare!.price);
  const cutoff = overlay ? cheapCutoff(prices) : null;
  const hl = highlighted();
  const mode = state.card?.kind ?? null;
  const budget = budgetNow();
  const lk = look();
  // Landfall: one neutral land colour, so the globe shows borders and nothing else.
  if (mode === "game") return () => ({ fill: gameFill(lk), hatch: false, outline: null });
  return (cc) => {
    const fare = NOT_A_DESTINATION.has(cc) ? null : map.get(cc)?.fare ?? null;
    let alpha = fare ? 0.58 : 0.4;
    let outline: CountryStyle["outline"] = fare && fare.seenDaysAgo > GLOBE_OLD_FARE_DAYS && !mode ? "old" : null;
    if (mode === "country") alpha = hl.has(cc) ? 0.82 : fare ? 0.44 : 0.3;
    if (mode === "state") alpha = fare ? 0.44 : 0.3;
    if (mode === "country" && hl.has(cc)) outline = "selected";
    if (fare && !within(fare.price, budget)) return { fill: fillFor(lk, colorFor(fare.price), 0.13), hatch: false, outline: null }; // over budget: faded
    const isV = visited.has(cc);
    if (isV) alpha *= 0.55;
    else if (cutoff != null && fare && fare.price <= cutoff && !mode) outline = "cheap";
    return { fill: fillFor(lk, colorFor(fare?.price), alpha), hatch: isV, outline: outlineFor(lk, outline) };
  };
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

/** Fill for each state, painted over the US: the fare color, or grey with no real round trip. */
function stateStyle(): (st: string) => CountryStyle {
  const map = statesShown();
  const mode = state.card?.kind ?? null;
  const sel = state.card?.kind === "state" ? state.card.st : null;
  const lk = look();
  return (st) => {
    const fare = map.get(st) ?? null;
    let alpha = fare ? 0.58 : 0.4;
    if (mode && mode !== "state") alpha = fare ? 0.44 : 0.3;
    if (mode === "state") alpha = st === sel ? 0.82 : fare ? 0.44 : 0.3;
    return { fill: fillFor(lk, colorFor(fare?.price), alpha), hatch: false, outline: st === sel ? "selected" : null };
  };
}

// ---- pills ---------------------------------------------------------------------------------------
const PILL_OFFSETS: Record<string, [number, number]> = { IS: [24, -40], MX: [38, 0], GB: [0, 7] };

function updatePills() {
  const g = state.globe;
  if (!g || !world || state.card?.kind === "trip" || state.card?.kind === "game") {
    globe.setPills([]);
    return;
  }
  const selected = state.card?.kind === "country" ? state.card.cc : null;
  const budget = budgetNow();
  const fares = [...shown()]
    .filter(([cc, s]) => s.fare && !NOT_A_DESTINATION.has(cc) && world!.shapes.has(cc) && within(s.fare.price, budget) && fitsPlace(state.filters, { countries: [cc] }))
    .map(([cc, s]) => ({ cc, f: s.fare! }))
    .sort((a, b) => a.f.price - b.f.price)
    .slice(0, 60);
  const pills: Pill[] = fares.map(({ cc, f }, i) => {
    const [lng, lat] = world!.shapes.get(cc)!.anchor;
    const deal = FLAGS.deals && isDeal(f.pctBelowUsual);
    const off = PILL_OFFSETS[cc];
    return {
      cc,
      lat,
      lng,
      name: countryShort(cc),
      price: formatPrice(f.price),
      color: colorFor(f.price),
      kind: cc === selected ? "selected" : deal ? "deal" : "default",
      rank: cc === selected ? -2 : deal ? -1 : i,
      dx: off?.[0],
      dy: off?.[1],
    };
  });
  if (statesOn() && fitsPlace(state.filters, { state: "DC", countries: [] })) {
    const sel = state.card?.kind === "state" ? state.card.st : null;
    // State pills rank after every country pill, so a crowded US never hides a country's price.
    stateListFares(statesShown()).forEach((f, j) => {
      const sh = statesGeo!.shapes.get(f.state!);
      if (!sh) return;
      const [lng, lat] = sh.anchor;
      const me = f.state === sel;
      pills.push({ cc: `US-${f.state}`, lat, lng, name: f.state!, price: formatPrice(f.price), color: colorFor(f.price), kind: me ? "selected" : "default", rank: me ? -2 : 1000 + j });
    });
    if (sel && !pills.some((p) => p.cc === `US-${sel}`)) {
      const sh = statesGeo!.shapes.get(sel);
      if (sh) pills.push({ cc: `US-${sel}`, lat: sh.anchor[1], lng: sh.anchor[0], name: sel, price: "No fare", color: colorFor(null), kind: "selected", rank: -2 });
    }
  }
  if (selected && !pills.some((p) => p.cc === selected) && world.shapes.has(selected)) {
    const [lng, lat] = world.shapes.get(selected)!.anchor;
    pills.push({ cc: selected, lat, lng, name: countryShort(selected), price: "No fare", color: colorFor(null), kind: "selected", rank: -2 });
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
      filterBar: filterBar(state.view),
      filtered: !!fares && !fares.length && info.unfiltered > 0,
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
    if (state.view === "anywhere") bodyEl.querySelector(".meta")?.insertAdjacentHTML("afterend", exploreHtml({ landfall: FLAGS.landfall ? landfall.chipText() : null, daysOff: FLAGS.daysOff, leaderboard: FLAGS.leaderboard }));
    // Budget dial over the list (Anywhere and Dates).
    if (FLAGS.budget && state.view !== "country") {
      bodyEl.querySelector(":scope > .rank-list")?.insertAdjacentHTML("beforebegin", dialHtml(dialPrices(), state.filters.maxPrice, (p) => colorFor(p)));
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
  } else if (c.kind === "trip") {
    bodyEl.innerHTML = `<div class="tb">${tripBuilder.html()}</div>`;
  } else {
    bodyEl.innerHTML = antipodeHtml(c);
  }
  document.body.classList.toggle("card-open", !!c);
  renderChip();
  renderLegend();
  fixtureChip.classList.toggle("hidden", !usingFixtures());
}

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
function listFaresFor(flt: Filters): Fare[] {
  if (!state.globe) return [];
  const ranked = homeList(shownWith(dates(), flt));
  const all = !statesOn() || !state.statesDoc ? ranked : mergeByPrice(ranked, stateListFares(statesShown(flt)));
  return all.filter((f) => fitsPlace(flt, { state: f.state, countries: rowCountries(f) }));
}

/** The list in the chosen order. Rows with no number (an airport we can't place) go last. */
function sortList(fares: Fare[], flt: Filters): Fare[] {
  const s = flt.listSort;
  const byPrice = (a: Fare, b: Fare) => a.price - b.price;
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
  const why = parts.length ? `Nothing fits: ${parts.map((p) => p.text).join(", ")}` : `Nothing fits the default trip length (up to 3 weeks)`;
  return nothingFitsHtml(why + (dates() ? ", on these dates" : ""), state.listInfo.fixes);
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

function anyOld(): boolean {
  const g = state.globe;
  return !!g && [...shown().values()].some((s) => (s.fare?.seenDaysAgo ?? 0) > GLOBE_OLD_FARE_DAYS);
}

function renderLegend() {
  const overlay = FLAGS.visited && overlayOn();
  const scale = look().colors
    ? `<div class="lg-bars">${["#30D158", "#A4D63C", "#FFD60A", "#FF9F0A", "#FF453A"].map((c) => `<i style="background:${c}"></i>`).join("")}</div>
    <div class="lg-axis"><span>$300</span><span>$800</span><span>$1,100+</span></div>
    <div class="lg-item"><i class="sw none"></i>No fare</div>
    ${anyOld() ? `<div class="lg-item"><i class="sw old"></i>Seen over a week ago</div>` : ""}`
    : `<div class="lg-item">Prices on the labels · tap a country for its fare</div>`;
  legendEl.innerHTML = `<div class="lg-cap">Cheapest whole trip from DC · Indicative</div>
    ${scale}
    ${overlay ? `<div class="lg-item"><i class="sw hatch"></i>Visited</div><div class="lg-item"><i class="sw outline"></i>Cheap, not visited</div>` : ""}`;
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
  sheet.setHalfHeight(496);
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  updateRotation();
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
  sheet.setHalfHeight(400);
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  updateRotation();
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
  sheet.setHalfHeight(496);
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  updateRotation();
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
  applyStatesOverlay();
  refreshAll();
}

function applyStatesOverlay() {
  if (!painter || !statesGeo) return;
  painter.setOverlay(
    [...statesGeo.shapes.values()].map((s) => ({ id: s.st, features: s.features })),
    statesGeo.borders,
  );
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
  globe.flyTo(lat, lng, Math.max(globe.altitudeForRadius(200), Math.min(globe.g.pointOfView().altitude, globe.defaultAltitude())));
}

function closeCard() {
  const c = state.card;
  if (!c) return;
  if (c.kind === "game") landfall.hide();
  state.card = null;
  state.cardDates = null; // a trip's own dates end with its card
  relist();
  globe.setRoute(null);
  sheet.setHalfHeight(400);
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  updateRotation();
  if (state.savedPov) globe.flyTo(state.savedPov.lat, state.savedPov.lng, state.savedPov.altitude);
  state.savedPov = null;
}

// ---- Landfall, the daily geography game (FLAGS.landfall) ------------------------------------------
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
  sheet.setHalfHeight(340);
  sheet.snap("half");
  repaint();
  updatePills();
  updateRotation();
  landfall.show();
  render();
}

// ---- trip builder (FLAGS.tripBuilder) ------------------------------------------------
const tripBuilder = new TripBuilder({
  body: bodyEl,
  sheet: (px, detent) => {
    sheet.setHalfHeight(px);
    sheet.snap(detent);
  },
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
  updateRotation();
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
      break;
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
    case "verify": {
      // Verify live (FLAGS.verifyLive): one live search for the trip on this card.
      const trip = parseTripAttr(t.dataset.trip);
      if (!FLAGS.verifyLive || !liveVerifier || !trip) return;
      e.preventDefault();
      void liveVerifier.verify(trip, () => {
        if (state.card?.kind === "country") render();
      });
      break;
    }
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
  if (next !== undefined) setTabDates("dates", next);
});
// Return opens on the Depart month: an empty Return holds the Depart day while its picker is open.
const departDay = () => state.tabDates.dates?.d ?? null;
const returnField = (e: Event) => {
  const t = e.target as HTMLInputElement | null;
  return t?.dataset?.date === "r" ? t : null;
};
bodyEl.addEventListener("pointerdown", (e) => void (returnField(e) && primeReturn(returnField(e)!, departDay())), true);
bodyEl.addEventListener("focusin", (e) => void (returnField(e) && primeReturn(returnField(e)!, departDay())));
bodyEl.addEventListener("focusout", (e) => void (returnField(e) && unprimeReturn(returnField(e)!)));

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

// ---- layers popover: visited overlay, export / import ---------------------------------------------
let pendingImport: VisitedEntry[] | null = null;
let layersNote = "";

function renderLayers() {
  const on = overlayOn();
  const tiles = MAP_STYLES.map(
    (m) => `<button type="button" class="lp-style${m.id === mapStyle ? " on" : ""}" role="radio" aria-checked="${m.id === mapStyle}" data-style="${m.id}">
      <img src="${thumbUrl(m.id)}" alt="" width="70" height="50" decoding="async"><span>${m.label}</span></button>`,
  ).join("");
  layersPop.innerHTML = `<div class="lp-title">Map</div>
    <div class="lp-styles" role="radiogroup" aria-label="Map style">${tiles}</div>
    ${
      mapStyle === "prices"
        ? ""
        : `<label class="lp-row"><span>Price colors</span><input type="checkbox" class="switch" data-layer="tint" ${priceTint ? "checked" : ""}></label>`
    }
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
    ${layersNote ? `<div class="lp-sub">${esc(layersNote)}</div>` : ""}`;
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
  if (tile) return void setMapStyle(tile.dataset.style as MapStyle);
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
  }
});
layersPop.addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.layer === "overlay") setOverlay(t.checked);
  if (t.dataset.layer === "tint") setPriceTint(t.checked);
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
  sheet.setHalfHeight(400);
  sheet.snap("half", false);
  render();
  renderChip();
  loadHome();
  loadDates(); // the tab's dates from the URL (?m= / ?d=...) survive a PWA restart
  loadMonths(); // month chips (FLAGS.monthPicker) and the trip-length filter
  setUpVerifyLive(); // FLAGS.verifyLive only
  loadStates(); // FLAGS.usStates only
  // Airports are what price per mile and distance sort on: re-sort once they're in.
  loadPlaces().then(() => (state.card ? render() : state.filters.listSort.key !== "price" ? refreshAll() : undefined));
  try {
    const [w, img] = await Promise.all([loadWorld(), loadBase(mapStyle)]);
    world = w;
    baseImage = img;
    painter = createPainter(w, textureWidth());
    applyStatesOverlay();
    repaint();
    updatePills();
    $("#splash")?.classList.add("gone");
    upgradeBase(mapStyle);
  } catch (e) {
    console.error(e);
    toast("Couldn't load the map");
    $("#splash")?.classList.add("gone");
  }
  if (FLAGS.twists) mountTwistsUi();
  // Deep link: #/country/PT
  const m = location.hash.match(/^#\/country\/([A-Za-z]{2,3})$/);
  if (m) openCountry(m[1]);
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
document.addEventListener("visibilitychange", () => (document.hidden ? void (hiddenAt = Date.now()) : void refreshIfStale()));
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
