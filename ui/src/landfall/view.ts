// Landfall sheet HTML. Pure: takes the game model, returns a string; main.ts wires the data-action buttons.
// Fares shown here are the country's real complete trip from DC (the same one the globe shows), never a guess.
import { ageHtml, showable } from "../age";
import { countryName } from "../countries";
import { esc } from "../dom";
import { formatDateRange, formatPrice } from "../format";
import type { Fare } from "../types";
import { formatKm, MAX_POINTS, ROUNDS, tileFor, tileIndex, totalOf, type City, type Guess, type Puzzle, type Round } from "./game";
import type { Stats } from "./store";

export interface LandfallModel {
  puzzle: Puzzle;
  guesses: Guess[];
  /** a spot tapped on the globe but not locked in yet */
  pick: { lat: number; lng: number } | null;
  /** the last locked round is showing its answer */
  revealed: boolean;
  stats: Stats;
  /** the country's real complete trip from DC (the globe's fare), or null */
  fareFor: (cc: string) => Fare | null;
  /** what lies opposite the antipode round's city: a country code, or null for open ocean */
  antipodeLand: string | null;
  /** nearest atlas city to the antipode round's target */
  antipodeNear: { city: City; km: number } | null;
  /** ms until the next puzzle (midnight in Washington) */
  msToNext: number;
  /** the day changed while this puzzle was open: the next one is already out */
  newDayReady?: boolean;
}

const LONG_DAY = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

const pts = (n: number) => n.toLocaleString("en-US");
const place = (c: City) => `${c.name}, ${countryName(c.cc)}`;

export const isDone = (m: Pick<LandfallModel, "guesses">) => m.guesses.length >= ROUNDS;

/** Index of the round on screen: the one being answered, or the one whose answer is showing. */
export function currentIndex(m: Pick<LandfallModel, "guesses" | "revealed">): number {
  return m.revealed ? m.guesses.length - 1 : m.guesses.length;
}

function dotsHtml(m: LandfallModel): string {
  const cur = currentIndex(m);
  return `<div class="lf-dots" aria-hidden="true">${Array.from({ length: ROUNDS }, (_, i) => {
    const g = m.guesses[i];
    const cls = g ? `lf-dot done t${tileIndex(g.km)}` : i === cur ? "lf-dot cur" : "lf-dot";
    return `<i class="${cls}${i === ROUNDS - 1 ? " anti" : ""}"></i>`;
  }).join("")}</div>`;
}

function headHtml(m: LandfallModel): string {
  return `<div class="lf-head"><div><div class="lf-title">Landfall <span class="lf-num">#${m.puzzle.number}</span></div>
    <div class="lf-date">${esc(LONG_DAY(m.puzzle.date))} · daily geography</div></div>
    <button type="button" class="lf-x" data-action="close" aria-label="Close Landfall">×</button></div>${dotsHtml(m)}`;
}

function promptHtml(r: Round, i: number): string {
  if (r.kind === "antipode")
    return `<div class="lf-q"><div class="lf-kicker">Antipode round</div>
      <div class="lf-prompt">Tap the spot exactly opposite <b>${esc(r.city.name)}</b></div>
      <div class="lf-sub">${esc(countryName(r.city.cc))} · flip north and south, then go halfway around</div></div>`;
  return `<div class="lf-q"><div class="lf-kicker">City ${i + 1} of ${ROUNDS - 1}</div>
    <div class="lf-prompt">Where is <b>${esc(r.city.name)}</b>?</div>
    <div class="lf-sub">${esc(countryName(r.city.cc))}</div></div>`;
}

/** "Cheapest whole trip from DC to Namibia: $1,214 · Windhoek · Mar 3 – 17", with a link to the card. */
export function flyHtml(cc: string, fare: Fare | null): string {
  const name = countryName(cc);
  if (!fare) return `<div class="lf-fly muted">No whole trip from DC to ${esc(name)} seen yet.</div>`;
  if (!showable(fare)) return `<div class="lf-fly muted">No price to ${esc(name)} seen in 7 days.</div>`; // C16
  const tickets = fare.trip?.kind === "two-one-ways" ? " · 2 tickets" : "";
  return `<button type="button" class="lf-fly" data-action="open" data-cc="${esc(cc)}">
    <span class="lf-fly-main">Fly there: <b>${esc(formatPrice(fare.price))}</b> whole trip from DC</span>
    <span class="lf-fly-sub">${esc(fare.destCityName)} · ${esc(formatDateRange(fare.depart, fare.return))}${tickets} · ${ageHtml(fare)}</span>
    <span class="lf-chev" aria-hidden="true">›</span></button>`;
}

function antipodeFact(r: Extract<Round, { kind: "antipode" }>, m: LandfallModel): string {
  const near = m.antipodeNear;
  const nearText = near ? `${formatKm(near.km)} from ${place(near.city)}` : "";
  if (m.antipodeLand) return `Opposite ${esc(r.city.name)} is ${esc(countryName(m.antipodeLand))}${near ? `, ${esc(nearText)}` : ""}.`;
  return `Opposite ${esc(r.city.name)} is open ocean${near ? `, ${esc(nearText)}` : ""}.`;
}

function roundHtml(m: LandfallModel): string {
  const i = currentIndex(m);
  const r = m.puzzle.rounds[i];
  if (!m.revealed) {
    const hint = m.pick ? "Tap again to move it, or lock it in." : "Spin the globe and tap where you think it is.";
    return `${promptHtml(r, i)}<div class="lf-hint">${hint}</div>
      <button type="button" class="lf-btn primary" data-action="lf-lock"${m.pick ? "" : " disabled"}>Lock it in</button>`;
  }
  const g = m.guesses[i];
  const last = i === ROUNDS - 1;
  const fact = r.kind === "antipode" ? antipodeFact(r, m) : `${esc(place(r.city))}.`;
  return `${promptHtml(r, i)}
    <div class="lf-result"><span class="lf-tile" aria-hidden="true">${tileFor(g.km)}</span>
      <div><div class="lf-km">${g.km < 1 ? "Spot on" : `${esc(formatKm(g.km))} off`}</div><div class="lf-pts">+${pts(g.points)} points</div></div>
      <button type="button" class="lf-btn primary lf-next" data-action="lf-next">${last ? "See your score" : "Next"}</button></div>
    <div class="lf-fact">${fact}</div>
    ${flyHtml(r.city.cc, m.fareFor(r.city.cc))}`;
}

function untilText(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(min / 60);
  return h ? `${h} h ${min % 60} min` : `${min} min`;
}

function summaryHtml(m: LandfallModel): string {
  const total = totalOf(m.guesses);
  const rows = m.puzzle.rounds
    .map((r, i) => {
      const g = m.guesses[i];
      const what = r.kind === "antipode" ? `Opposite ${r.city.name}` : r.city.name;
      return `<li><span class="lf-tile" aria-hidden="true">${tileFor(g.km)}</span><span class="lf-sum-name">${esc(what)}</span><span class="lf-sum-km">${esc(
        formatKm(g.km),
      )}</span><span class="lf-sum-pts">${pts(g.points)}</span></li>`;
    })
    .join("");
  const ccs = [...new Set(m.puzzle.rounds.map((r) => r.city.cc))];
  const fares = ccs
    .map((cc) => ({ cc, f: m.fareFor(cc) }))
    .filter((x): x is { cc: string; f: Fare } => !!x.f)
    .sort((a, b) => a.f.price - b.f.price);
  const s = m.stats;
  return `<div class="lf-total">${pts(total)}<span>/${pts(ROUNDS * MAX_POINTS)}</span></div>
    <ol class="lf-sum">${rows}</ol>
    <div class="lf-stats"><div><b>${s.streak}</b><span>day streak</span></div><div><b>${s.played}</b><span>played</span></div><div><b>${pts(s.best)}</b><span>best</span></div></div>
    <button type="button" class="lf-btn primary" data-action="lf-share">Share result</button>
    ${
      m.newDayReady
        ? `<button type="button" class="lf-btn" data-action="lf-today">Play today's Landfall</button>`
        : `<div class="lf-next-in">Next Landfall in ${untilText(m.msToNext)}</div>`
    }
    ${
      fares.length
        ? `<div class="lf-cap">Today's places you can fly to from DC</div>${fares.map(({ cc, f }) => flyHtml(cc, f)).join("")}`
        : ""
    }`;
}

export function landfallHtml(m: LandfallModel): string {
  const body = isDone(m) && !m.revealed ? summaryHtml(m) : roundHtml(m);
  return `<div class="lf">${headHtml(m)}${body}</div>`;
}

/** The home entry chip: "Landfall" with today's score once played. */
export function landfallChipText(today: Guess[] | undefined): string {
  return today && today.length >= ROUNDS ? `Landfall ✓ ${pts(totalOf(today))}` : "Landfall · daily game";
}
