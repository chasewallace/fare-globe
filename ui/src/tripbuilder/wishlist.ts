// Wishlist: places Chase wants to go, each with the dates that work ("Morocco between Mar 1 and May 31").
// The planner turns them into whole DC-and-back trips from real fares:
//  - each wish on its own (its cheapest real trip in its dates),
//  - two wishes in one trip ("Madrid then Morocco"), when real fares connect them,
//  - a wish plus one more stop anywhere ("Morocco, then somewhere", a hop Antipode has a real fare for).
// Watching a wish saves "<wish> then one more stop" as a trip, so the nightly looks for real routes out of
// it and alerts when a whole multi-stop trip appears. Nothing is summed or estimated: a combination shows
// only when the engine priced the whole trip from real fares.
//
// Wishes live on this device (localStorage), like the saved-trip id list.
import { esc } from "../dom";
import { formatPrice } from "../format";
import { itAge } from "./view";
import type { Itinerary, TripResult, TripSpec } from "../../../src/tripbuilder/types";
import { dayLabel, parseSentence, toSpec, tripLabel, type Chip, type PlaceLookup } from "./parse";

export interface Wish {
  id: string;
  sentence: string;
  addedOn: string;
}

export interface WishStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const KEY = "antipode.wishlist.v1";
export const MAX_WISHES = 8;

function store(): WishStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadWishes(s: WishStore | null = store()): Wish[] {
  try {
    const v = JSON.parse(s?.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((w) => w && typeof w.id === "string" && typeof w.sentence === "string") : [];
  } catch {
    return [];
  }
}

function write(list: Wish[], s: WishStore | null): Wish[] {
  try {
    s?.setItem(KEY, JSON.stringify(list));
  } catch {
    /* private mode: the list lives for this visit */
  }
  return list;
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

export function addWish(sentence: string, today: string, s: WishStore | null = store(), id = newId()): Wish[] {
  const list = loadWishes(s).filter((w) => w.sentence.trim().toLowerCase() !== sentence.trim().toLowerCase());
  return write([...list, { id, sentence: sentence.trim(), addedOn: today }].slice(-MAX_WISHES), s);
}

export function removeWish(id: string, s: WishStore | null = store()): Wish[] {
  return write(
    loadWishes(s).filter((w) => w.id !== id),
    s,
  );
}

// ---- turning wishes into trips -------------------------------------------------------------------

export interface WishPlan {
  wish: Wish;
  chip: Chip | null;
  spec: TripSpec | null;
  /** why it can't be searched: "Couldn't find “Atlantis”", or one place per wish */
  problem?: string;
}

/** A wish is one place with optional dates and stay: "Morocco between Mar 1 and May 31 for a week". */
export function planWish(w: Wish, places: PlaceLookup, today: string): WishPlan {
  const p = parseSentence(w.sentence, places, today);
  const stops = p.chips.filter((c) => c.kind !== "home");
  if (stops.length !== 1) return { wish: w, chip: null, spec: null, problem: "One place per wish" };
  const chip = stops[0];
  if (chip.state !== "ok") return { wish: w, chip, spec: null, problem: chip.problem ?? "Couldn't read that" };
  const spec = toSpec(p, w.sentence, [], today);
  if (!spec) return { wish: w, chip, spec: null, problem: "Couldn't read that" };
  spec.label = tripLabel(p);
  spec.watch = false;
  return { wish: w, chip, spec };
}

const nameOfChip = (c: Chip) => c.place?.label ?? c.raw;

/** How long the stop is, as the parser reads it back ("a week", "3-5 days"). */
function stayWords(c: Chip): string {
  const s = c.stay ?? { min: 6, max: 8 };
  if (s.min === 6 && s.max === 8) return "a week";
  return s.min === s.max ? `${s.min} days` : `${s.min}-${s.max} days`;
}

export interface ComboPlan {
  kind: "pair" | "plus-one";
  label: string;
  sentence: string;
  spec: TripSpec;
}

/** Days two date windows share, or null when they don't overlap. */
function overlap(a: Chip, b: Chip): { from: string; to: string } | null {
  const wa = a.window ?? (a.date ? { from: a.date, to: a.date } : null);
  const wb = b.window ?? (b.date ? { from: b.date, to: b.date } : null);
  if (!wa || !wb) return wa ?? wb ?? null;
  const from = wa.from > wb.from ? wa.from : wb.from;
  const to = wa.to < wb.to ? wa.to : wb.to;
  return from <= to ? { from, to } : null;
}

/**
 * Trips that hit more than one wish, as sentences the parser reads (so "Edit trip" works on them):
 * "<first wish> then <second place> for <its stay>" for every ordered pair whose dates overlap, and
 * "<wish> then anywhere for 3-7 days" for each wish.
 */
export function comboPlans(plans: WishPlan[], places: PlaceLookup, today: string): ComboPlan[] {
  const ok = plans.filter((p) => p.spec && p.chip);
  const out: ComboPlan[] = [];
  const add = (kind: ComboPlan["kind"], label: string, sentence: string) => {
    const p = parseSentence(sentence, places, today);
    if (p.chips.some((c) => c.state !== "ok")) return;
    const spec = toSpec(p, sentence, [], today);
    if (!spec) return;
    spec.label = label;
    spec.watch = false;
    out.push({ kind, label, sentence, spec });
  };
  for (const a of ok) {
    for (const b of ok) {
      if (a === b || !overlap(a.chip!, b.chip!)) continue;
      add("pair", `${nameOfChip(a.chip!)} then ${nameOfChip(b.chip!)}`, `${a.wish.sentence} then ${nameOfChip(b.chip!)} for ${stayWords(b.chip!)}`);
    }
  }
  for (const a of ok) add("plus-one", `${nameOfChip(a.chip!)} plus one more stop`, `${a.wish.sentence} then anywhere for 3-7 days`);
  return out;
}

/** The spec a watched wish saves: the wish, then one more stop anywhere, so the nightly pulls routes out of it. */
export function watchSpec(plan: WishPlan, places: PlaceLookup, today: string): TripSpec | null {
  if (!plan.spec || !plan.chip) return null;
  const sentence = `${plan.wish.sentence} then anywhere for 3-7 days`;
  const p = parseSentence(sentence, places, today);
  const spec = toSpec(p, sentence, [], today);
  if (!spec) return null;
  spec.label = `${nameOfChip(plan.chip)} plus one more stop`;
  spec.watch = true;
  return spec;
}

// ---- the screen ----------------------------------------------------------------------------------

export type Priced = { state: "loading" } | { state: "done"; result: TripResult | null } | { state: "error" };

export interface WishesModel {
  plans: WishPlan[];
  priced: Record<string, Priced>; // by wish id
  combos: { plan: ComboPlan; priced: Priced }[];
  draft: string;
  name: (code: string) => string;
}

const bestOf = (p: Priced | undefined): Itinerary | null => (p?.state === "done" ? (p.result?.best ?? null) : null);

function whenText(c: Chip | null): string {
  if (!c) return "";
  const when = c.window ? c.window.label : c.date ? dayLabel(c.date) : "Any time";
  return `${when} · ${stayWords(c)}`;
}

function tripLine(it: Itinerary, name: (c: string) => string): string {
  const stops = it.legs.slice(0, -1).map((l) => name(l.to));
  return `${stops.join(" → ")} · ${dayLabel(it.legs[0].depart)}–${dayLabel(it.legs[it.legs.length - 1].depart)}`;
}

export function wishesHtml(m: WishesModel): string {
  const close = `<button type="button" class="close" data-tb="close" aria-label="Close">×</button>`;
  const head = `<div class="tb-head"><div><h2 class="tb-title">Wishlist</h2><div class="tb-hsub">Places you want to go and when. Whole trips from DC, real fares only.</div></div>${close}</div>`;
  const form = `<form class="tb-composer tb-wishform" data-tb="wish-form"><input class="tb-field" data-tb="wish-field" type="text" value="${esc(
    m.draft,
  )}" placeholder="Morocco between Mar 1 and May 31" autocapitalize="sentences" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-label="Add a place and dates"><button type="submit" class="tb-search">Add</button></form>`;
  if (!m.plans.length) {
    return `<div class="tb-wishes">${head}${form}<div class="empty"><div class="empty-title">No wishes yet</div><div class="empty-sub">Add a country or city with the dates that work. Antipode finds whole trips that hit it, and trips that hit two of your wishes at once.</div></div></div>`;
  }
  const rows = m.plans
    .map((p) => {
      const pr = m.priced[p.wish.id];
      const it = bestOf(pr);
      const right = p.problem
        ? `<span class="tb-err-text">${esc(p.problem)}</span>`
        : !pr || pr.state === "loading"
          ? `<span class="muted">Searching…</span>`
          : it && pr.state === "done" && pr.result?.shifted
            ? // The closest real trip falls outside the wish's dates: say so, don't pass it off as a match.
              `<span class="muted">Not in these dates</span><span class="muted">closest ${esc(formatPrice(it.totalUsd))} · ${esc(dayLabel(it.legs[0].depart))}</span>${itAge(it)}`
            : it
              ? `<b>${esc(formatPrice(it.totalUsd))}</b><span class="muted">${esc(dayLabel(it.legs[0].depart))}</span>${itAge(it)}`
              : `<span class="muted">No real trip yet</span>`;
      const name = p.chip ? nameOfChip(p.chip) : p.wish.sentence;
      return `<li class="tb-wish"><button type="button" class="tb-wopen" data-tb="wish-open" data-id="${esc(p.wish.id)}"${p.spec ? "" : ' aria-disabled="true"'}><span class="tb-tmain"><span class="tb-tname">${esc(
        name,
      )}</span><span class="tb-sub">${esc(whenText(p.chip))}</span></span><span class="tb-rr">${right}</span></button><button type="button" class="tb-wdel" data-tb="wish-del" data-id="${esc(
        p.wish.id,
      )}" aria-label="${esc(`Remove ${name}`)}">×</button></li>`;
    })
    .join("");
  const ready = m.combos.filter((c) => c.priced.state !== "loading");
  const found = m.combos
    .map((c, i) => ({ c, i, it: bestOf(c.priced) }))
    .filter((x): x is { c: (typeof m.combos)[number]; i: number; it: Itinerary } => !!x.it)
    .sort((a, b) => a.it.rankUsd - b.it.rankUsd);
  const comboRows = found
    .map(
      ({ c, i, it }) =>
        `<li><button type="button" class="tb-trip" data-tb="combo-open" data-i="${i}"><span class="tb-tmain"><span class="tb-tname">${esc(c.plan.label)}</span><span class="tb-sub">${esc(
          tripLine(it, m.name),
        )}${it.ticketCount > 1 ? ` · ${it.ticketCount} tickets` : ""}</span></span><span class="tb-tprice"><b>${esc(formatPrice(it.totalUsd))}</b>${itAge(it)}</span></button></li>`,
    )
    .join("");
  const searching = ready.length < m.combos.length;
  const combos = m.combos.length
    ? `<div class="tb-altcap"><span class="caption">More than one stop</span></div>${
        comboRows
          ? `<ol class="tb-tlist">${comboRows}</ol>`
          : `<div class="footnote muted">${
              searching
                ? "Looking for real fares that link your wishes…"
                : "No real fares link these places yet. Watch a wish and the nightly looks for routes out of it, then tells you when a whole multi-stop trip appears."
            }</div>`
      }`
    : "";
  const watch = m.plans.some((p) => p.spec)
    ? `<div class="tb-altcap"><span class="caption">Get told when it's possible</span></div><ol class="tb-region">${m.plans
        .filter((p) => p.spec)
        .map(
          (p) =>
            `<li><span>${esc(nameOfChip(p.chip!))} plus one more stop</span><button type="button" class="link small" data-tb="wish-watch" data-id="${esc(p.wish.id)}">Watch</button></li>`,
        )
        .join("")}</ol>`
    : "";
  return `<div class="tb-wishes">${head}${form}<ol class="tb-tlist">${rows}</ol>${combos}${watch}<div class="footnote muted">Fares Antipode has seen. Check live before you book.</div></div>`;
}
