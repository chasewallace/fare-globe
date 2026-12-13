// Visited countries, stored on this device only (localStorage). Export/import as JSON:
// { version: 1, exportedAt, visited: [{ iso2, visitedOn? }] } (product, Dec 13). Import merges by default.
import { toIso2 } from "./countries";

export interface VisitedEntry {
  iso2: string;
  visitedOn?: string; // YYYY-MM-DD
}

const KEY = "antipode.visited";
const OVERLAY_KEY = "antipode.visitedOverlay";

/** One-time move from the pre-rename keys (spec 17.1): copy, then delete the old key. */
function migrate() {
  try {
    for (const [from, to] of [
      ["fareGlobe.visited", KEY],
      ["fareGlobe.visitedOverlay", OVERLAY_KEY],
    ]) {
      const old = localStorage.getItem(from);
      if (old != null && localStorage.getItem(to) == null) localStorage.setItem(to, old);
      localStorage.removeItem(from);
    }
  } catch {
    /* storage unavailable */
  }
}
migrate();

function read(): Map<string, VisitedEntry> {
  const out = new Map<string, VisitedEntry>();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    for (const e of parseList(raw)) out.set(e.iso2, e);
  } catch {
    /* storage unavailable or corrupt: start empty */
  }
  return out;
}

let visited = read();
const listeners = new Set<() => void>();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify([...visited.values()]));
  } catch {
    /* private mode: keep in memory for the session */
  }
  listeners.forEach((fn) => fn());
}

export const onVisitedChange = (fn: () => void) => listeners.add(fn);
export const isVisited = (cc: string) => visited.has(cc);
export const visitedCount = () => visited.size;
export const visitedSet = () => new Set(visited.keys());

export function setVisited(cc: string, on: boolean) {
  if (on) visited.set(cc, { iso2: cc, visitedOn: new Date().toISOString().slice(0, 10) });
  else visited.delete(cc);
  save();
}

export function overlayOn(): boolean {
  try {
    return localStorage.getItem(OVERLAY_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setOverlay(on: boolean) {
  try {
    localStorage.setItem(OVERLAY_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn());
}

/** Accepts the export format, a bare array, alpha-2 or alpha-3 codes. Returns null if unreadable. */
export function parseVisitedFile(json: unknown): VisitedEntry[] | null {
  const list = Array.isArray(json) ? json : (json as { visited?: unknown })?.visited;
  if (!Array.isArray(list)) return null;
  const entries = parseList(list);
  return entries.length || list.length === 0 ? entries : null;
}

function parseList(list: unknown): VisitedEntry[] {
  if (!Array.isArray(list)) return [];
  const out: VisitedEntry[] = [];
  for (const item of list) {
    const code =
      typeof item === "string" ? item : (item as any)?.iso2 ?? (item as any)?.iso3 ?? (item as any)?.cc ?? (item as any)?.id;
    const iso2 = typeof code === "string" ? toIso2(code) : null;
    if (!iso2) continue;
    const on = (item as any)?.visitedOn;
    out.push(typeof on === "string" && /^\d{4}-\d{2}-\d{2}/.test(on) ? { iso2, visitedOn: on.slice(0, 10) } : { iso2 });
  }
  return out;
}

export function importVisited(entries: VisitedEntry[], mode: "merge" | "replace") {
  if (mode === "replace") visited = new Map();
  for (const e of entries) {
    const cur = visited.get(e.iso2);
    visited.set(e.iso2, { iso2: e.iso2, visitedOn: e.visitedOn ?? cur?.visitedOn });
  }
  save();
}

export function exportJson(): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      visited: [...visited.values()].sort((a, b) => a.iso2.localeCompare(b.iso2)),
    },
    null,
    2,
  );
}

export async function shareExport(): Promise<"shared" | "downloaded" | "cancelled"> {
  const name = "antipode-visited.json";
  const blob = new Blob([exportJson()], { type: "application/json" });
  const file = new File([blob], name, { type: "application/json" });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: "Visited countries" });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return "downloaded";
}
