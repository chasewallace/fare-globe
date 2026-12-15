// Countries on Chase's wishlist: the ones he stars on a country card, plus any country named in a trip
// planner wish ("Morocco between Mar 1 and May 31"). Used to sort the Countries tab. On this device only.
import { allCountries, NOT_A_DESTINATION } from "../countries";

export const STARRED_KEY = "antipode.starred.v1";
type Store = Pick<Storage, "getItem" | "setItem">;

export function loadStarred(s: Pick<Storage, "getItem"> | null): Set<string> {
  try {
    const v = JSON.parse(s?.getItem(STARRED_KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string" && /^[A-Z]{2}$/.test(x)) : []);
  } catch {
    return new Set();
  }
}

/** Star or unstar a country; returns the new set. */
export function toggleStarred(s: Store | null, cc: string): Set<string> {
  const set = loadStarred(s);
  if (set.has(cc)) set.delete(cc);
  else set.add(cc);
  try {
    s?.setItem(STARRED_KEY, JSON.stringify([...set].sort()));
  } catch {
    /* private mode */
  }
  return set;
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Countries whose name (or short name) appears as whole words in a wish sentence. */
export function wishCountries(sentences: string[]): Set<string> {
  const out = new Set<string>();
  const text = sentences.join(" \n ").toLowerCase();
  if (!text.trim()) return out;
  for (const c of allCountries()) {
    if (NOT_A_DESTINATION.has(c.cc)) continue;
    for (const name of new Set([c.name, c.short])) {
      if (name.length < 4) continue;
      if (new RegExp(`(^|[^\\p{L}])${escapeRe(name.toLowerCase())}($|[^\\p{L}])`, "u").test(text)) out.add(c.cc);
    }
  }
  return out;
}
