// Antipode (repo: fare-globe): app state and wiring between the globe, the sheet and the data.
import "./styles.css";
import { ANTIPODE } from "./antipode";
import { api, onModeChange, usingFixtures } from "./api";
import { countryName, countryShort, NOT_A_DESTINATION, toIso2 } from "./countries";
import { $, esc } from "./dom";
import { fetchedText, formatPrice } from "./format";
import { countryAt, loadPlaces, loadWorld, nearestCountry, ORIGIN, placeSync, type World } from "./geo";
import { GlobeView, type GlobeViewOptions, type Pill, type RouteDraw } from "./globe";
import { createPainter, type CountryStyle, type Painter } from "./paint";
import { isRareFind } from "./rules";
import { datedShown, homeList } from "./selection";
import { cheapCutoff, colorFor, GLOBE_OLD_FARE_DAYS, isDeal, withAlpha } from "./scale";
import { Sheet } from "./sheet";
import { buildRoute, groundCombos } from "./trip";
import { chipText, DEFAULT_FLEX, matches, monthsFor, nothingText, parseFilter, parseFlex, undatedCheapest, writeFilter, type DateFilter, type DatesFile, type Flex } from "./dates";
import { otherTypeLabel, shownMap, type Shown, type TripType } from "./triptype";
import type { Combo, Fare, GlobeResponse, StatesResponse, Stitched, Structure } from "./types";
import { loadStatesGeo, mergeByPrice, stateAt, stateListFares, stateShown, type StatesGeo } from "./states";
import { stateHtml } from "./state-views";
import {
  airportLatLng,
  antipodeHtml,
  byKmToGo,
  ladderRungs,
  validStitched,
  comboHtml,
  countryHtml,
  currentOption,
  FLAGS,
  homeHtml,
  type AntipodeModel,
  type ComboModel,
  type CountryModel,
  type View,
} from "./views";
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

// ---- flags (?flags=-visa,-chains) -----------------------------------------------------------------
for (const f of (new URLSearchParams(location.search).get("flags") ?? "").split(",")) {
  const name = f.replace(/^[-+]/, "") as keyof typeof FLAGS;
  if (name in FLAGS) FLAGS[name] = !f.startsWith("-");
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
  | ({ kind: "combo"; country: CountryModel } & ComboModel)
  | ({ kind: "antipode" } & AntipodeModel)
  | { kind: "state"; st: string }
  | null;


const urlParams = new URLSearchParams(location.search);

const state = {
  view: "anywhere" as View,
  /** round trip by default; ?trip=ow keeps one-way across a PWA restart */
  trip: (urlParams.get("trip") === "ow" ? "ow" : "rt") as TripType,
  /** date filter (?d=&r=&flex=); null = no dates, everything as before */
  dates: parseFilter(urlParams) as DateFilter | null,
  /** Exact / ±3 / Whole month shown before a depart date is picked */
  flex: (parseFilter(urlParams)?.flex ?? DEFAULT_FLEX) as Flex,
  /** loaded public/api/dates/YYYY-MM.json files (null = none for that month) */
  dateFiles: new Map<string, DatesFile | null>(),
  globe: null as GlobeResponse | null, // all dates
  fares: null as Fare[] | null,
  /** countries with only the other trip type, listed after the ranked fares */
  otherFares: [] as Fare[],
  loading: true,
  error: null as string | null,
  cached: false,
  card: null as Card,
  /** US states (FLAGS.usStates): public/api/states.json, null until loaded or when the flag is off */
  statesDoc: null as StatesResponse | null,
  statesLoading: false,
  savedPov: null as { lat: number; lng: number; altitude: number } | null,
};
let loadSeq = 0;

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
    if (!world) return;
    const st = statesOn() ? stateAt(statesGeo!, lng, lat) : null;
    if (st) return openState(st);
    const cc = countryAt(world, lng, lat) ?? nearestCountry(world, lng, lat, 0.8);
    if (cc) openCountry(cc);
    else if (state.card) closeCard();
  },
  onPillTap: (cc) => (cc.startsWith("US-") ? openState(cc.slice(3)) : openCountry(cc)),
  onAntipode: () => openAntipode(),
  onEdgeChip: () => {
    const pts = routePoints();
    if (pts) globe.fit([[ORIGIN.lat, ORIGIN.lng], ...pts], 900, 1);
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
  if (c.kind === "antipode") return new Set(["AU"]);
  if (c.kind === "state") return new Set();
  const set = new Set([c.combo.countryA, c.combo.countryB]);
  for (const s of c.combo.stops ?? []) set.add(s.country);
  return set;
}

/** Each country's fare for the current trip type (and, later, dates). */
function shown(): Map<string, Shown> {
  const f = state.dates;
  if (!f) return shownMap(state.globe, state.trip);
  // Dated: each country's cheapest matching fare; a country with fares but none in the window is grey.
  return datedShown(state.globe, monthsFor(f).map((m) => state.dateFiles.get(m) ?? null), f, state.trip);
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

function refreshAll() {
  state.fares = listFares();
  repaint();
  updatePills();
  render();
  renderChip();
  if (state.card?.kind === "country") flyToCountry(state.card.cc, false);
  if (state.card?.kind === "state") flyToState(state.card.st, false);
}

/** ?trip= and ?d=&r=&flex= in the URL, so the view survives a PWA restart. */
function syncUrl() {
  const u = new URL(location.href);
  if (state.trip === "ow") u.searchParams.set("trip", "ow");
  else u.searchParams.delete("trip");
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
  if (f) chipEl.innerHTML = `<span>${esc(chipText(f, state.trip))}</span><button type="button" class="chip-x" data-chip="clear" aria-label="Clear dates">×</button>`;
}

function styleFor(): (cc: string) => CountryStyle {
  const map = shown();
  const overlay = FLAGS.visited && overlayOn();
  const visited = overlay ? visitedSet() : new Set<string>();
  const prices = [...map].filter(([cc, s]) => s.fare && !NOT_A_DESTINATION.has(cc)).map(([, s]) => s.fare!.price);
  const cutoff = overlay ? cheapCutoff(prices) : null;
  const hl = highlighted();
  const mode = state.card?.kind ?? null;
  return (cc) => {
    const fare = NOT_A_DESTINATION.has(cc) ? null : map.get(cc)?.fare ?? null;
    let alpha = fare ? 0.58 : 0.4;
    let outline: CountryStyle["outline"] = fare && fare.seenDaysAgo > GLOBE_OLD_FARE_DAYS && !mode ? "old" : null;
    if (mode === "country") alpha = hl.has(cc) ? 0.82 : fare ? 0.44 : 0.3;
    if (mode === "state") alpha = fare ? 0.44 : 0.3;
    if (mode === "combo") alpha = hl.has(cc) ? 0.62 : 0.2;
    if (mode === "country" && hl.has(cc)) outline = "selected";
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
  if (!g || !world || state.card?.kind === "combo") {
    globe.setPills([]);
    return;
  }
  const selected = state.card?.kind === "country" ? state.card.cc : null;
  const fares = [...shown()]
    .filter(([cc, s]) => s.fare && !NOT_A_DESTINATION.has(cc) && world!.shapes.has(cc))
    .map(([cc, s]) => ({ cc, f: s.fare!, other: s.otherType }))
    .sort((a, b) => a.f.price - b.f.price)
    .slice(0, 60);
  const pills: Pill[] = fares.map(({ cc, f, other }, i) => {
    const [lng, lat] = world!.shapes.get(cc)!.anchor;
    const deal = FLAGS.deals && isDeal(f.pctBelowUsual);
    const off = PILL_OFFSETS[cc];
    return {
      cc,
      lat,
      lng,
      name: countryShort(cc),
      price: formatPrice(f.price, f.estimate),
      note: other ? otherTypeLabel(state.trip) : undefined,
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
      pills.push({ cc: `US-${f.state}`, lat, lng, name: f.state!, price: formatPrice(f.price), note: state.trip === "ow" ? otherTypeLabel("ow") : undefined, color: colorFor(f.price), kind: me ? "selected" : "default", rank: me ? -2 : 1000 + j });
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
  if (!c) {
    bodyEl.innerHTML = homeHtml({
      view: state.view,
      trip: state.trip,
      shown: shown(),
      dates: state.dates,
      flex: state.flex,
      globe: state.globe,
      fares: state.fares,
      otherFares: state.otherFares,
      states: statesOn() && state.statesDoc ? statesShown() : null,
      loading: state.loading,
      error: state.error,
      cached: state.cached,
      fixtures: usingFixtures(),
    });
  } else if (c.kind === "country") {
    bodyEl.innerHTML = countryHtml({ ...c, trip: state.trip, globeFare: globeFareFor(c.cc), dated: datedFor(c.cc) });
  } else if (c.kind === "antipode") {
    bodyEl.innerHTML = antipodeHtml(c);
  } else if (c.kind === "state") {
    bodyEl.innerHTML = stateHtml({ st: c.st, doc: state.statesDoc, shown: statesShown().get(c.st) ?? null, trip: state.trip, filter: state.dates, loading: state.statesLoading });
  } else {
    bodyEl.innerHTML = comboHtml(c);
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
  legendEl.innerHTML = `<div class="lg-cap">Cheapest ${state.trip === "rt" ? "round trip" : "one-way"} · Indicative</div>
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
    state.fares = listFares();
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
 * The Anywhere list (ui/src/selection.ts): fares of the selected trip type ranked cheapest first, then every
 * country that only has the other type, unranked, with its label. Every country with a fare appears.
 */
function listFares(): Fare[] {
  if (!state.globe) {
    state.otherFares = [];
    return [];
  }
  const list = homeList(shown());
  state.otherFares = list.otherType;
  if (!statesOn() || !state.statesDoc) return list.ranked;
  // US states (round trips only): ranked with the countries in round-trip view, listed with the
  // other-type countries in one-way view.
  const st = stateListFares(statesShown());
  if (state.trip === "ow") {
    state.otherFares = [...list.otherType, ...st];
    return list.ranked;
  }
  return mergeByPrice(list.ranked, st);
}

function globeFareFor(cc: string): Fare | null {
  return shown().get(cc)?.fare ?? null;
}

function setTrip(trip: TripType) {
  if (trip === state.trip) return;
  state.trip = trip;
  syncUrl();
  refreshAll();
}

/** Country card with a date filter on: the matching fare, or "Nothing these dates, cheapest in <Month>: $X". */
function datedFor(cc: string) {
  const f = state.dates;
  if (!f) return null;
  const match = globeFareFor(cc);
  return {
    match,
    nothing: match ? null : nothingText(undatedCheapest(state.globe, cc, state.trip)),
    keep: (x: Fare) => matches(x, f, x.oneWay ? "ow" : "rt"),
  };
}

async function openCountry(cc: string, opts: { fly?: boolean } = {}) {
  cc = toIso2(cc) ?? cc;
  if (!state.card) state.savedPov = globe.g.pointOfView();
  const model: CountryModel = {
    cc,
    data: null,
    combos: null,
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
  const [country, combos] = await Promise.allSettled([api.country(cc, null), api.combos(cc, null)]);
  const card = state.card as Card;
  if (!card || card.kind !== "country" || card.cc !== cc) return;
  card.loading = false;
  if (country.status === "fulfilled") {
    card.data = country.value.data;
    card.cached = country.value.cached;
  } else card.error = "Couldn't load this country";
  if (combos.status === "fulfilled") {
    card.combos = groundCombos(combos.value.data.combos ?? []);
    card.allFlight = combos.value.data.allFlight ?? null;
  }
  render();
}

/** The antipode pin: Perth's fare if one was seen, otherwise the closest priced fare (docs/antipode-v1.md). */
async function openAntipode() {
  if (!state.card) state.savedPov = globe.g.pointOfView();
  state.card = { kind: "antipode", loading: true, asOf: state.globe?.asOf ?? null, perth: null, closest: null, perthStitched: null, ladder: [] };
  globe.setRoute({ arcs: [{ from: [ORIGIN.lat, ORIGIN.lng], to: [ANTIPODE.lat, ANTIPODE.lng], style: "dotted" }], ground: [], nodes: [] });
  sheet.setHalfHeight(400);
  render();
  sheet.snap("half");
  repaint();
  updatePills();
  updateRotation();
  globe.flyTo(ANTIPODE.lat, ANTIPODE.lng, globe.altitudeForRadius(2600));
  const [au] = await Promise.allSettled([api.country("AU", null), loadPlaces()]);
  const card = state.card as Card;
  if (card?.kind !== "antipode") return;
  const auFares = au.status === "fulfilled" ? au.value.data.fares : [];
  if (au.status === "fulfilled") card.asOf = au.value.data.asOf;
  const perth = auFares.filter((f) => f.destAirport === "PER" || f.destCity === "PER").sort((a, b) => a.price - b.price)[0] ?? null;
  const pool = [
    ...auFares,
    ...(state.fares ?? []),
    ...[...shown().values()].flatMap((s) => (s.fare ? [s.fare] : [])),
  ];
  const stitched = au.status === "fulfilled" ? au.value.data.stitched ?? [] : [];
  const toPerth = validStitched(stitched).filter((x) => x.legs[1].destAirport === "PER" || x.legs[1].destCity === "PER");
  card.perth = perth;
  card.perthStitched = perth ? null : toPerth[0] ?? null;
  card.closest = perth || card.perthStitched ? null : byKmToGo(pool)[0] ?? null;
  card.ladder = ladderRungs(pool, stitched);
  card.loading = false;
  if (card.perthStitched) drawStitchedRoute(card.perthStitched);
  render();
}

/** Two-ticket route: DC to the hub solid, hub onward dashed, so the change of ticket shows. */
function drawStitchedRoute(x: Stitched) {
  const hub = airportLatLng(x.legs[0].destAirport) ?? airportLatLng(x.legs[0].destCity);
  const end = airportLatLng(x.legs[1].destAirport) ?? airportLatLng(x.legs[1].destCity);
  if (!hub || !end) return;
  globe.setRoute({
    arcs: [
      { from: [ORIGIN.lat, ORIGIN.lng], to: hub, style: "solid" },
      { from: hub, to: end, style: "dashed" },
    ],
    ground: [],
    nodes: [],
  });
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

async function openCombo(index: number, structure: Structure | null = null) {
  const c = state.card;
  const country = c?.kind === "country" ? c : c?.kind === "combo" ? c.country : null;
  const combo: Combo | undefined = country?.combos?.[index];
  if (!country || !combo) return;
  await loadPlaces();
  state.card = { kind: "combo", country, cc: country.cc, combo, structure, asOf: country.data?.asOf ?? country.asOf };
  sheet.setHalfHeight(472);
  render();
  sheet.snap("half");
  drawComboRoute(true);
  repaint();
  updatePills();
}

function routePoints(): [number, number][] | null {
  const c = state.card;
  if (c?.kind !== "combo") return null;
  const cities = new Set<string>();
  for (const s of c.combo.stops ?? []) cities.add(s.city);
  cities.add(c.combo.cityA);
  cities.add(c.combo.cityB);
  return [...cities].map((x) => placeSync(x)).filter((p): p is NonNullable<typeof p> => !!p).map((p) => [p[0], p[1]]);
}

function drawComboRoute(fly: boolean) {
  const c = state.card;
  if (c?.kind !== "combo") return;
  const opt = currentOption(c);
  if (!opt) {
    globe.setRoute(null);
    return;
  }
  const route = buildRoute(c.combo, opt);
  const coord = (city: string, home?: boolean): [number, number] | null => {
    if (home) return [ORIGIN.lat, ORIGIN.lng];
    const p = placeSync(city);
    return p ? [p[0], p[1]] : null;
  };
  const draw: RouteDraw = { arcs: [], ground: [], nodes: [] };
  const flights = route.segments.filter((s) => s.kind === "flight");
  route.segments.forEach((s) => {
    const a = coord(s.from.city, s.from.home);
    const b = coord(s.to.city, s.to.home);
    if (!a || !b) return;
    if (s.kind === "ground") draw.ground.push({ from: a, to: b });
    else {
      const idx = flights.indexOf(s);
      const style = idx === 0 ? "solid" : idx === flights.length - 1 ? "dashed" : "dotted";
      draw.arcs.push({ from: a, to: b, style });
    }
  });
  const seen = new Set<string>();
  for (const p of route.places) {
    if (p.home || seen.has(p.city)) continue;
    seen.add(p.city);
    const xy = coord(p.city);
    if (xy) draw.nodes.push({ lat: xy[0], lng: xy[1], label: p.cityName, n: p.stopNumber });
  }
  globe.setRoute(draw);
  if (fly) {
    const pts = routePoints();
    if (pts?.length) globe.fit(pts, 900, 0.9);
  }
}

function closeCard() {
  const c = state.card;
  if (!c) return;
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

function backToCountry() {
  const c = state.card;
  if (c?.kind !== "combo") return;
  state.card = { kind: "country", ...c.country };
  sheet.setHalfHeight(496);
  render();
  sheet.snap("half");
  flyToCountry(c.cc);
  repaint();
  updatePills();
}

// ---- events --------------------------------------------------------------------------------------
bodyEl.addEventListener("click", (e) => {
  const t = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!t) return;
  const a = t.dataset.action;
  switch (a) {
    case "view": {
      const v = t.dataset.view as View;
      if (v === state.view) return;
      state.view = v;
      render();
      break;
    }
    case "trip":
      setTrip(t.dataset.trip === "ow" ? "ow" : "rt");
      break;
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
    case "back":
      backToCountry();
      break;
    case "combo":
      openCombo(Number(t.dataset.index));
      break;
    case "structure": {
      const c = state.card;
      if (c?.kind !== "combo") return;
      c.structure = t.dataset.structure as Structure;
      render();
      drawComboRoute(false);
      break;
    }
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
    case "flex": {
      const flex: Flex = parseFlex(t.dataset.flex);
      state.flex = flex;
      if (state.dates) setDates({ ...state.dates, flex, r: flex === "month" ? null : state.dates.r });
      else render();
      break;
    }
    case "visited": {
      const cc = t.dataset.cc!;
      setVisited(cc, !isVisited(cc));
      break;
    }
  }
});

// Native date fields (iOS shows its own picker; "change" fires when it closes).
bodyEl.addEventListener("change", (e) => {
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
  if (state.card?.kind === "combo") backToCountry();
  else if (state.card) closeCard();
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
    <div class="lp-sub">${visitedCount()} visited · stored on this device</div>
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
  // Deep link: #/country/PT
  const m = location.hash.match(/^#\/country\/([A-Za-z]{2,3})$/);
  if (m) openCountry(m[1]);
}
boot();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("SW registration failed", e));
  });
}

// Debug handle for the console and screenshot tests.
(window as unknown as { antipode: unknown }).antipode = { state, openCountry, openState, openCombo, globe: () => globe, rebuildGlobe, sheet, countryName, isRareFind };
