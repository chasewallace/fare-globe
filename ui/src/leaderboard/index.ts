// Countries-per-dollar leaderboard: state and loading. main.ts only forwards clicks and asks for HTML.
import { api, usingFixtures } from "../api";
import { loadPlaces, placeSync } from "../geo";
import type { GlobeResponse } from "../types";
import { collectSnapshot, fetchJson, snapshotReaders, type Readers } from "./load";
import { allTrips, type Entry, type PlaceLookup } from "./rank";
import { boardEntryHtml, boardHtml, emptyBoard, type BoardSort } from "./view";

const place: PlaceLookup = (code) => {
  const p = placeSync(code);
  return p ? [p[0], p[1]] : null;
};

function readers(globe: GlobeResponse): Readers {
  if (!usingFixtures()) return snapshotReaders(globe, fetchJson);
  return {
    country: async (cc) => (await api.country(cc, null)).data,
  };
}

export function createLeaderboard(render: () => void) {
  const m = emptyBoard();
  let seq = 0;

  async function load(globe: GlobeResponse) {
    const my = ++seq;
    m.status = "loading";
    render();
    try {
      const [snap] = await Promise.all([collectSnapshot(globe, readers(globe)), loadPlaces()]);
      if (my !== seq) return;
      m.entries = allTrips(snap, place);
      m.failed = snap.failed;
      m.status = "ready";
    } catch {
      if (my !== seq) return;
      m.status = "error";
    }
    if (m.open) render();
  }

  return {
    get open() {
      return m.open;
    },
    entryHtml: boardEntryHtml,
    html: (keep?: (e: Entry) => boolean, nothingFits?: string, sort?: BoardSort) => boardHtml(m, keep, nothingFits, sort),
    /** Opens the board; loads the snapshot the first time (or after an error). */
    show(globe: GlobeResponse | null) {
      m.open = true;
      if (globe && (m.status === "idle" || m.status === "error")) void load(globe);
      else render();
    },
    hide() {
      m.open = false;
      render();
    },
    showAll() {
      m.showAll = true;
      render();
    },
    retry(globe: GlobeResponse | null) {
      if (globe) void load(globe);
    },
    /** New snapshot (home reloaded): rank again, now if the board is open, else next time it opens. */
    reset(globe: GlobeResponse | null) {
      seq++;
      Object.assign(m, { ...emptyBoard(), open: m.open });
      if (m.open && globe) void load(globe);
    },
  };
}
