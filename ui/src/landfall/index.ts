// Landfall controller (FLAGS.landfall): owns the day's game state and draws picks and answers on the globe
// through the host. main.ts routes globe taps here while the game is open and forwards lf-* button actions.
import "./landfall.css";
import type { RouteDraw } from "../globe";
import type { Fare } from "../types";
import { answerOf, nearestCity, puzzleFor, rng, hash32, ROUNDS, scoreGuess, shareText, todayInDC, type Guess, type Puzzle } from "./game";
import { loadSaved, saveGuesses, statsOf, type Saved } from "./store";
import { isDone, landfallChipText, landfallHtml } from "./view";

export interface LandfallHost {
  storage(): Pick<Storage, "getItem" | "setItem"> | null;
  render(): void;
  toast(text: string): void;
  draw(route: RouteDraw | null): void;
  fit(points: [number, number][]): void;
  flyTo(lat: number, lng: number): void;
  fareFor(cc: string): Fare | null;
  countryAt(lat: number, lng: number): string | null;
  /** navigator.share, else the clipboard; resolves to what happened */
  share(text: string): Promise<"shared" | "copied" | "failed">;
  now?(): Date;
}

/** Midnight in Washington, as ms from `now` (DST-safe: steps forward until the DC calendar day changes). */
export function msToNextDay(now: Date): number {
  const today = todayInDC(now);
  let lo = now.getTime();
  let hi = lo + 26 * 3_600_000;
  while (hi - lo > 30_000) {
    const mid = Math.floor((lo + hi) / 2);
    if (todayInDC(new Date(mid)) === today) lo = mid;
    else hi = mid;
  }
  return hi - now.getTime();
}

export function createLandfall(host: LandfallHost) {
  const now = () => host.now?.() ?? new Date();
  let saved: Saved = loadSaved(host.storage());
  let puzzle: Puzzle = puzzleFor(todayInDC(now()));
  let guesses: Guess[] = [];
  let pick: { lat: number; lng: number } | null = null;
  let revealed = false;
  let isOpen = false;

  const pt = (p: { lat: number; lng: number }): [number, number] => [p.lat, p.lng];

  /** Start of a round: no marks, the globe turned to a different spot each round so it gives nothing away. */
  function aim() {
    host.draw(null);
    const r = rng(hash32(`${puzzle.date}|view|${guesses.length}`));
    host.flyTo(-10 + r() * 50, -180 + r() * 360);
  }

  function drawPick() {
    host.draw(pick ? { arcs: [], ground: [], nodes: [{ lat: pick.lat, lng: pick.lng, label: "Your pick", cls: "node-you" }] } : null);
  }

  function drawAnswer(i: number) {
    const r = puzzle.rounds[i];
    const g = guesses[i];
    const a = answerOf(r);
    const label = r.kind === "antipode" ? `Opposite ${r.city.name}` : r.city.name;
    const nodes: RouteDraw["nodes"] = [
      { lat: g.lat, lng: g.lng, label: "You", cls: "node-you" },
      { lat: a.lat, lng: a.lng, label, cls: "node-answer" },
    ];
    host.draw({ arcs: [], ground: g.km > 30 ? [{ from: pt(g), to: pt(a) }] : [], nodes });
    host.fit([pt(g), pt(a)]);
  }

  /** Every answer of the day at once, for the summary. */
  function drawDay() {
    const nodes: RouteDraw["nodes"] = puzzle.rounds.map((r, i) => {
      const a = answerOf(r);
      return { lat: a.lat, lng: a.lng, n: i + 1, label: r.kind === "antipode" ? `Opposite ${r.city.name}` : r.city.name };
    });
    host.draw({ arcs: [], ground: [], nodes });
    host.fit(nodes.map((n) => [n.lat, n.lng] as [number, number]));
  }

  function model() {
    const anti = puzzle.rounds[ROUNDS - 1];
    const target = anti.kind === "antipode" ? anti.target : answerOf(anti);
    return {
      puzzle,
      guesses,
      pick,
      revealed,
      stats: statsOf(saved, puzzle.date),
      fareFor: host.fareFor,
      antipodeLand: host.countryAt(target.lat, target.lng),
      antipodeNear: nearestCity(target),
      msToNext: msToNextDay(now()),
      // Left open past midnight: this puzzle is yesterday's, and today's is waiting.
      newDayReady: puzzle.date < todayInDC(now()),
    };
  }

  return {
    get open() {
      return isOpen;
    },
    /** Open today's game, resuming where it was left. A new day starts a new puzzle. */
    show() {
      isOpen = true;
      saved = loadSaved(host.storage());
      const today = todayInDC(now());
      if (puzzle.date !== today) puzzle = puzzleFor(today);
      guesses = saved.days[today] ?? [];
      pick = null;
      revealed = false;
      if (isDone({ guesses })) drawDay();
      else aim();
      host.render();
    },
    hide() {
      isOpen = false;
      pick = null;
      revealed = false;
      host.draw(null);
    },
    /** A tap on the globe while the game is open. */
    tap(lat: number, lng: number) {
      if (!isOpen || revealed || isDone({ guesses })) return;
      pick = { lat, lng };
      drawPick();
      host.render();
    },
    /** Returns true when it handled the action. */
    onAction(action: string | undefined): boolean {
      switch (action) {
        case "lf-lock": {
          if (!pick || revealed || isDone({ guesses })) return true;
          const r = puzzle.rounds[guesses.length];
          guesses = [...guesses, scoreGuess(r, pick)];
          saved = saveGuesses(host.storage(), saved, puzzle.date, guesses);
          pick = null;
          revealed = true;
          drawAnswer(guesses.length - 1);
          host.render();
          return true;
        }
        case "lf-next":
          revealed = false;
          if (isDone({ guesses })) drawDay();
          else aim();
          host.render();
          return true;
        case "lf-today":
          this.show();
          return true;
        case "lf-share":
          void host.share(shareText(puzzle, guesses)).then((r) => {
            if (r === "copied") host.toast("Result copied");
            else if (r === "failed") host.toast("Couldn't share the result");
          });
          return true;
      }
      return false;
    },
    html: () => landfallHtml(model()),
    /** Text for the home entry chip. */
    chipText: () => landfallChipText(loadSaved(host.storage()).days[todayInDC(now())]),
  };
}
export type Landfall = ReturnType<typeof createLandfall>;
