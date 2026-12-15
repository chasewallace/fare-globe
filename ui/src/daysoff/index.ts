// Days-off planner (FLAGS.daysOff): state and loading. Fetches every country's grid file once (about 100
// small files), then re-ranks in memory as the chips change. main.ts forwards clicks and asks for HTML.
import { gridUrl, type GridFile } from "../date-grid";
import { holidayPicks, pickTrips, tripsFromGrids, type OffCap, type OffSort, type OffTrip } from "./model";
import { daysOffHtml, type OffModel } from "./view";

export { federalHolidays, holidaysBetween } from "./holidays";
export { daysOffFor, holidayPicks, pickTrips, tripsFromGrids } from "./model";
export { daysOffHtml } from "./view";

export interface DaysOffHost {
  /** countries to look up (globe.json keys) */
  countries(): string[];
  fixtures(): boolean;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  render(): void;
  openTrip(cc: string, depart: string, ret: string): void;
  /** the shared filters (ui/src/filters): a trip this returns false for is left out; default keeps all */
  keep?: (t: OffTrip) => boolean;
  fetchImpl?: typeof fetch;
  today?: () => string;
}

const PREFS = "antipode.daysoff.v1";
const CONCURRENCY = 8;

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Fetch grid files with a small worker pool; a missing file (404) is skipped, any other failure throws. */
export async function loadGridFiles(ccs: string[], fetchImpl: typeof fetch, onProgress: (n: number) => void): Promise<GridFile[]> {
  const out: GridFile[] = [];
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < ccs.length) {
      const cc = ccs[next++];
      const res = await fetchImpl(gridUrl(cc), { headers: { accept: "application/json" } });
      if (res.ok) {
        const f = (await res.json()) as GridFile;
        if (Array.isArray(f?.cells)) out.push({ ...f, country: f.country ?? cc });
      } else if (res.status !== 404) throw new Error(`HTTP ${res.status}`);
      onProgress(++done);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ccs.length) }, worker));
  return out;
}

export function createDaysOff(host: DaysOffHost) {
  const prefs = readPrefs(host.storage);
  const m: OffModel = { open: false, status: "idle", loaded: 0, total: 0, trips: [], list: [], picks: [], showAll: false, ...prefs };
  let files: GridFile[] | null = null;
  let seq = 0;
  const today = () => (host.today ?? localToday)();

  function rank() {
    if (!files) return;
    const keep = host.keep ?? (() => true);
    m.trips = tripsFromGrids(files, today(), { leaveAfterWork: m.leaveAfterWork }).filter(keep);
    m.list = pickTrips(m.trips, m.cap, m.sort);
    m.picks = holidayPicks(m.trips, today(), m.cap);
  }
  function save() {
    try {
      host.storage?.setItem(PREFS, JSON.stringify({ cap: m.cap, sort: m.sort, leaveAfterWork: m.leaveAfterWork }));
    } catch {
      /* private mode */
    }
  }
  async function load() {
    if (host.fixtures()) {
      m.status = "unavailable";
      return host.render();
    }
    const my = ++seq;
    const ccs = host.countries();
    Object.assign(m, { status: "loading", loaded: 0, total: ccs.length });
    host.render();
    try {
      let lastPaint = 0;
      const got = await loadGridFiles(ccs, host.fetchImpl ?? fetch.bind(globalThis), (n) => {
        if (my !== seq) return;
        m.loaded = n;
        if (m.open && n - lastPaint >= 20) {
          lastPaint = n;
          host.render();
        }
      });
      if (my !== seq) return;
      files = got;
      rank();
      m.status = "ready";
    } catch {
      if (my !== seq) return;
      m.status = "error";
    }
    if (m.open) host.render();
  }

  return {
    get open() {
      return m.open;
    },
    model: m,
    html: () => daysOffHtml(m),
    /** The shared filters changed: rank again with them. */
    refilter() {
      rank();
      if (m.open) host.render();
    },
    show() {
      m.open = true;
      if (m.status === "idle" || m.status === "error") void load();
      else {
        rank(); // today may have moved on
        host.render();
      }
    },
    hide() {
      m.open = false;
      host.render();
    },
    /** A click inside the planner; true when it was ours. */
    onAction(el: HTMLElement): boolean {
      switch (el.dataset.action) {
        case "do-close":
          this.hide();
          return true;
        case "do-retry":
          void load();
          return true;
        case "do-all":
          m.showAll = true;
          host.render();
          return true;
        case "do-cap":
          m.cap = el.dataset.cap === "any" ? null : Number(el.dataset.cap);
          m.showAll = false;
          break;
        case "do-sort":
          m.sort = (el.dataset.sort as OffSort) ?? "cheapest";
          m.showAll = false;
          break;
        case "do-leave":
          m.leaveAfterWork = (el as HTMLInputElement).checked;
          break;
        case "do-trip": // the planner stays open underneath, so closing the country comes back here
          host.openTrip(el.dataset.cc!, el.dataset.d!, el.dataset.r!);
          return true;
        default:
          return false;
      }
      save();
      rank();
      host.render();
      return true;
    },
  };
}

function readPrefs(s: Pick<Storage, "getItem"> | null): { cap: OffCap; sort: OffSort; leaveAfterWork: boolean } {
  const d = { cap: 2 as OffCap, sort: "cheapest" as OffSort, leaveAfterWork: false };
  try {
    const p = JSON.parse(s?.getItem(PREFS) ?? "null");
    if (!p || typeof p !== "object") return d;
    return {
      cap: p.cap === null || (Number.isInteger(p.cap) && p.cap >= 0 && p.cap <= 30) ? p.cap : d.cap,
      // "longest" (before Dec 15) became "value", nights per day off.
      sort: p.sort === "longest" ? "value" : ["cheapest", "value", "soonest"].includes(p.sort) ? p.sort : d.sort,
      leaveAfterWork: p.leaveAfterWork === true,
    };
  } catch {
    return d;
  }
}
