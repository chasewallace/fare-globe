// Antipode (repo: fare-globe): app state and wiring between the globe, the sheet and the data.
import "./styles.css";
import "./tripbuilder/tripbuilder.css";
import { applyFlagParam } from "../../src/flags";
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
import { resolveOfflineFlag, showFreshness, startOffline, stopOffline } from "./offline";
import { isRareFind } from "./rules";
import { datedShown, homeList } from "./selection";
import { cheapCutoff, colorFor, GLOBE_OLD_FARE_DAYS, isDeal, withAlpha } from "./scale";
import { Sheet } from "./sheet";
import { createLeaderboard } from "./leaderboard";
import { TripBuilder } from "./tripbuilder/controller";
import { connectRealPlanner } from "./tripbuilder/connect";
import { setTripVerifier } from "./tripbuilder/engine";
import { gridDatesFile, gridSectionHtml, loadGrid, onGridAction } from "./date-grid";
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
import { dialFor, dialHtml, effective, loadBudget, saveBudget, updateDial, within } from "./budget";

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

const state = {
  view: "anywhere" as View,
  /** date filter (?d=&r=&flex=); null = no dates, everything as before */
  dates: parseFilter(urlParams) as DateFilter | null,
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
  /** Budget dial (FLAGS.budget): the most to spend on a whole trip, null = any price */
  budget: null as number | null,
};
let loadSeq = 0;
/** Countries-per-dollar leaderboard (FLAGS.leaderboard), shown in place of the home view while open. */
const board = createLeaderboard(() => render());
state.budget = FLAGS.budget ? loadBudget(safeStorage()) : null;
/** Days-off planner (FLAGS.daysOff), shown in place of the home view while open, like the leaderboard. */
const daysOff = createDaysOff({
  countries: () => Object.keys(state.globe?.countries ?? {}).filter((cc) => !NOT_A_DESTINATION.has(cc)),
  fixtures: () => usingFixtures(),
  storage: safeStorage(),
  render: () => !state.card && render(),
  openTrip: (cc, d, r) => {
    setDates({ d, r, flex: 0 });
    openCountry(cc);
  },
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

/** A lost WebGL context that never came back: build a new globe and put everything back on it. */
function rebuildGlobe() {
  const snap = globe.snapshot();
  globe.destroy();
  globe = new GlobeView($("#globe")!, globeOptions);
  globe.restore(snap);
  if (painter) globe.setTextureCanvas(painter.canvas);
  console.info("[antipode] WebGL context lost; globe rebuilt");
}

sheet.onChange((d, top) => {
  globe.setSheetTop(top);
  globe.setPaused(d === "full");
  updateRotation();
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

function textureWidth(): number {
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (mem && mem < 3) return 2048;
  return (window.devicePixelRatio || 1) >= 2 ? 4096 : 2048;
}

let paintQueued = false;
function repaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    if (!painter || !baseImage) return;
    painter.paint(baseImage, styleFor(), statesOn() ? stateStyle() : undefined);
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

/** Each country's cheapest complete trip from DC back to DC (and, with dates, the cheapest that fits). */
function shown(): Map<string, Shown> {
  const f = state.dates;
  if (!f) return shownMap(state.globe);
  // Dated: each country's cheapest matching trip; a country with trips but none in the window is grey.
  const files = monthsFor(f).map((m) => state.dateFiles.get(m) ?? null);
  if (FLAGS.dateGrid) files.push(gridDatesFile()); // grid cells the user can tap, so a tapped cell always matches
  return datedShown(state.globe, files, f);
}

/** Fetch the month files the filter needs (once each), then redraw. */
async function loadDates() {
  const f = state.dates;
  if (!f) return;
  const need = monthsFor(f).filter((m) => !state.dateFiles.has(m));
  if (need.length) {
    const got = await Promise.allSettled(need.map((m) => api.dates(m)));
    got.forEach((r, i) => state.dateFiles.set(need[i], r.status === "fulfilled" ? r.value.data : null));
  }
  if (state.dates !== f) return;
  refreshAll();
}

/**
 * Month chips (FLAGS.monthPicker): load the next 12 month files once, so each chip can show how many countries
 * have a complete trip that month. The same files then serve the month filter itself.
 */
async function loadMonths() {
  if (!FLAGS.monthPicker) return;
  const need = upcomingMonths().filter((m) => !state.dateFiles.has(m));
  if (!need.length) return;
  const got = await Promise.allSettled(need.map((m) => api.dates(m)));
  got.forEach((r, i) => state.dateFiles.set(need[i], r.status === "fulfilled" ? r.value.data : null));
  if (!state.card) render();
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
  state.fares = listFares();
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
  return effective(state.budget, dialFor(dialPrices()));
}
/** Hide list rows over the budget (a tail, since the list is cheapest first) and say how many. */
function applyBudgetToList(b: number | null) {
  // The ranked list itself, not the pinned rare-find row's one-item list that can sit above it.
  const list = bodyEl.querySelector(":scope > .rank-list");
  if (!list) return;
  const fares = state.fares ?? [];
  let over = 0;
  list.querySelectorAll<HTMLElement>(":scope > li").forEach((li, i) => {
    const out = !within(fares[i]?.price, b);
    li.classList.toggle("over-budget", out);
    if (out) over++;
  });
  let more = bodyEl.querySelector(".bd-more");
  if (!over) return void more?.remove();
  if (!more) {
    more = document.createElement("div");
    more.className = "bd-more";
    list.after(more);
  }
  more.textContent = `${over} more over ${formatPrice(b!)}`;
}

/** ?d=&r=&flex= in the URL, so the view survives a PWA restart (an old ?trip= is dropped). */
function syncUrl() {
  const u = new URL(location.href);
  u.searchParams.delete("trip");
  writeFilter(u.searchParams, state.dates);
  history.replaceState(history.state, "", u);
}

function setDates(f: DateFilter | null) {
  state.dates = f;
  if (f) state.flex = f.flex;
  syncUrl();
  if (f) loadDates();
  else refreshAll();
}

const chipEl = document.createElement("div");
chipEl.className = "date-chip hidden";
$(".top")!.appendChild(chipEl);
chipEl.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("[data-chip=clear]")) setDates(null);
});

/** Chip under the header with the date selection and an x that clears it. */
function renderChip() {
  const f = state.dates;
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
  // Landfall: one neutral land colour, so the globe shows borders and nothing else.
  if (mode === "game") return () => ({ fill: withAlpha("#8e9aaf", 0.34), hatch: false, outline: null });
  return (cc) => {
    const fare = NOT_A_DESTINATION.has(cc) ? null : map.get(cc)?.fare ?? null;
    let alpha = fare ? 0.58 : 0.4;
    let outline: CountryStyle["outline"] = fare && fare.seenDaysAgo > GLOBE_OLD_FARE_DAYS && !mode ? "old" : null;
    if (mode === "country") alpha = hl.has(cc) ? 0.82 : fare ? 0.44 : 0.3;
    if (mode === "state") alpha = fare ? 0.44 : 0.3;
    if (mode === "country" && hl.has(cc)) outline = "selected";
    if (fare && !within(fare.price, budget)) return { fill: withAlpha(colorFor(fare.price), 0.13), hatch: false, outline: null }; // over budget: faded
    const isV = visited.has(cc);
    if (isV) alpha *= 0.55;
    else if (cutoff != null && fare && fare.price <= cutoff && !mode) outline = "cheap";
    return { fill: withAlpha(colorFor(fare?.price), alpha), hatch: isV, outline };
  };
}

/** Each US state's shown fare (round trips only; date-matched when dates are set). */
function statesShown(): Map<string, Fare | null> {
  return stateShown(state.statesDoc, state.dates);
}

/** Fill for each state, painted over the US: the fare color, or grey with no real round trip. */
function stateStyle(): (st: string) => CountryStyle {
  const map = statesShown();
  const mode = state.card?.kind ?? null;
  const sel = state.card?.kind === "state" ? state.card.st : null;
  return (st) => {
    const fare = map.get(st) ?? null;
    let alpha = fare ? 0.58 : 0.4;
    if (mode && mode !== "state") alpha = fare ? 0.44 : 0.3;
    if (mode === "state") alpha = st === sel ? 0.82 : fare ? 0.44 : 0.3;
    return { fill: withAlpha(colorFor(fare?.price), alpha), hatch: false, outline: st === sel ? "selected" : null };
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
    .filter(([cc, s]) => s.fare && !NOT_A_DESTINATION.has(cc) && world!.shapes.has(cc) && within(s.fare.price, budget))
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
  if (statesOn()) {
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
  } else if (!c && FLAGS.leaderboard && board.open) {
    bodyEl.innerHTML = board.html();
  } else if (!c) {
    bodyEl.innerHTML = homeHtml({
      view: state.view,
      shown: shown(),
      dates: state.dates,
      flex: state.flex,
      globe: state.globe,
      fares: state.fares,
      states: statesOn() && state.statesDoc ? statesShown() : null,
      months: monthChips(),
      loading: state.loading,
      error: state.error,
      cached: state.cached,
      fixtures: usingFixtures(),
    });
    // Entry chips (Landfall, Countries per dollar) under the source line on the Anywhere list.
    if (state.view === "anywhere") bodyEl.querySelector(".meta")?.insertAdjacentHTML("afterend", exploreHtml({ landfall: FLAGS.landfall ? landfall.chipText() : null, daysOff: FLAGS.daysOff, leaderboard: FLAGS.leaderboard }));
    // Budget dial over the list (Anywhere and Dates).
    if (FLAGS.budget && state.view !== "country") {
      bodyEl.querySelector(":scope > .rank-list")?.insertAdjacentHTML("beforebegin", dialHtml(dialPrices(), state.budget, (p) => colorFor(p)));
      applyBudgetToList(budgetNow());
    }
  } else if (c.kind === "country") {
    const extraHtml = FLAGS.dateGrid ? gridSectionHtml(c.cc, state.dates ? { depart: state.dates.d, return: state.dates.r } : null) : "";
    bodyEl.innerHTML = countryHtml({ ...c, globeFare: globeFareFor(c.cc), noWayHome: noWayHomeFor(c.cc), dated: datedFor(c.cc), extraHtml });
  } else if (c.kind === "state") {
    bodyEl.innerHTML = stateHtml({ st: c.st, doc: state.statesDoc, shown: statesShown().get(c.st) ?? null, filter: state.dates, loading: state.statesLoading });
  } else if (c.kind === "game") {
    bodyEl.innerHTML = landfall.html();
  } else if (c.kind === "trip") {
    bodyEl.innerHTML = `<div class="tb">${tripBuilder.html()}</div>`;
  } else {
    bodyEl.innerHTML = antipodeHtml(c);
  }
  document.body.classList.toggle("card-open", !!c);
  renderLegend();
  fixtureChip.classList.toggle("hidden", !usingFixtures());
}

function anyOld(): boolean {
  const g = state.globe;
  return !!g && [...shown().values()].some((s) => (s.fare?.seenDaysAgo ?? 0) > GLOBE_OLD_FARE_DAYS);
}

function renderLegend() {
  const overlay = FLAGS.visited && overlayOn();
  legendEl.innerHTML = `<div class="lg-cap">Cheapest whole trip from DC · Indicative</div>
    <div class="lg-bars">${["#30D158", "#A4D63C", "#FFD60A", "#FF9F0A", "#FF453A"].map((c) => `<i style="background:${c}"></i>`).join("")}</div>
    <div class="lg-axis"><span>$300</span><span>$800</span><span>$1,100+</span></div>
    <div class="lg-item"><i class="sw none"></i>No fare</div>
    ${anyOld() ? `<div class="lg-item"><i class="sw old"></i>Seen over a week ago</div>` : ""}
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
    state.fares = listFares();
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
 * The Anywhere list (ui/src/selection.ts): every country with a complete trip, ranked cheapest first.
 */
function listFares(): Fare[] {
  if (!state.globe) return [];
  const ranked = homeList(shown());
  if (!statesOn() || !state.statesDoc) return ranked;
  // US states (DC round trips only): ranked with the countries, cheapest first.
  return mergeByPrice(ranked, stateListFares(statesShown()));
}

function globeFareFor(cc: string): Fare | null {
  return shown().get(cc)?.fare ?? null;
}

/** A one-way out was seen but no way home (undated globe). */
function noWayHomeFor(cc: string): boolean {
  return shownFor(state.globe?.countries[cc]).noWayHome;
}

/** Country card with a date filter on: the matching fare, or "Nothing these dates, cheapest in <Month>: $X". */
function datedFor(cc: string) {
  const f = state.dates;
  if (!f) return null;
  const match = globeFareFor(cc);
  return {
    match,
    nothing: match ? null : nothingText(undatedCheapest(state.globe, cc)),
    keep: (x: Fare) => matches(x, f),
  };
}

async function openCountry(cc: string, opts: { fly?: boolean } = {}) {
  cc = toIso2(cc) ?? cc;
  if (state.card?.kind === "game") landfall.hide();
  if (!state.card) state.savedPov = globe.g.pointOfView();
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
  route: (r, fit) => {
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
      state.budget = null;
      saveBudget(safeStorage(), null);
      refreshAll();
      break;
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
      render();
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
      setDates(/^\d{4}-\d{2}$/.test(ym) ? monthFilter(ym) : null);
      break;
    }
    case "flex": {
      const flex: Flex = parseFlex(t.dataset.flex);
      state.flex = flex;
      if (state.dates) setDates({ ...state.dates, flex, r: flex === "month" ? null : state.dates.r });
      else render();
      break;
    }
    case "grid-cell":
    case "grid-month": {
      const got = onGridAction(t);
      if (got === "redraw") render();
      else if (got) {
        setDates({ d: got.d, r: got.r, flex: 0 });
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
  state.budget = updateDial(root, dialPrices(), Number(t.value));
  saveBudget(safeStorage(), state.budget);
  applyBudgetToList(state.budget);
  // Repaint the globe texture only when a country actually crosses the line (a 4K repaint per step is slow on a phone).
  const n = dialPrices().filter((p) => within(p, state.budget)).length;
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
  if (!key) return;
  const v = /^\d{4}-\d{2}-\d{2}$/.test(t.value) ? t.value : null;
  if (key === "d") {
    if (!v) return setDates(null);
    const r = state.dates?.r && state.dates.r >= v ? state.dates.r : null;
    setDates({ d: v, r, flex: state.flex });
  } else if (state.dates) {
    setDates({ ...state.dates, r: v && v >= state.dates.d ? v : null });
  }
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

// ---- layers popover: visited overlay, export / import ---------------------------------------------
let pendingImport: VisitedEntry[] | null = null;
let layersNote = "";

function renderLayers() {
  const on = overlayOn();
  layersPop.innerHTML = `<div class="lp-title">Map</div>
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
  loadDates(); // a date filter from the URL (?d=...) survives a PWA restart
  loadMonths(); // FLAGS.monthPicker only
  setUpVerifyLive(); // FLAGS.verifyLive only
  loadStates(); // FLAGS.usStates only
  loadPlaces().then(() => state.card && render());
  try {
    const [w, img] = await Promise.all([loadWorld(), loadImage("/generated/textures/standard-2048.jpg")]);
    world = w;
    baseImage = img;
    painter = createPainter(w, textureWidth());
    applyStatesOverlay();
    repaint();
    updatePills();
    $("#splash")?.classList.add("gone");
    if (painter.canvas.width > 2048) {
      loadImage("/generated/textures/standard-4096.jpg")
        .then((big) => {
          baseImage = big;
          repaint();
        })
        .catch(() => {});
    }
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
    candidates: () => [...shown()].flatMap(([cc, s]) => (s.fare && !NOT_A_DESTINATION.has(cc) ? [{ cc, fare: s.fare }] : [])),
    visited: () => new Set([...visitedSet(), ...beenThereSet()]),
    loadMonths: async (months) => {
      const got = await Promise.allSettled(months.map((m) => api.dates(m)));
      return got.map((r) => (r.status === "fulfilled" ? r.value.data : null));
    },
    openCountry: (cc) => openCountry(cc),
    openTrip: (cc, d, r) => {
      setDates({ d, r, flex: 0 });
      openCountry(cc);
    },
    toast,
  });
}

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
