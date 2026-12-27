// Atlantic Timetable or Flight Deck (build-spec §3, as amended by Audit 2 4.3 and Audit 4 C116 to C121).
// The inline script in index.html sets the first theme before anything paints; this module keeps it right afterwards:
// a pick in the layers menu, and the phone's own light/dark setting while the pick is Auto.
export type ThemePref = "auto" | "atlantic" | "flight-deck";
export type Theme = "atlantic" | "flight-deck";
export const THEME_KEY = "antipode.theme";
/** §3.4: the status bar colour for each theme. Both are dark, so the glyphs stay light. */
export const THEME_COLOR: Record<Theme, string> = { atlantic: "#0A1626", "flight-deck": "#05070B" };
export const THEME_CHOICES: { id: ThemePref; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "atlantic", label: "Atlantic Timetable" },
  { id: "flight-deck", label: "Flight Deck" },
];

type KV = Pick<Storage, "getItem" | "setItem">;
export function readThemePref(store: KV | null): ThemePref {
  let v: string | null = null;
  try {
    v = store?.getItem(THEME_KEY) ?? null;
  } catch {
    /* private mode */
  }
  return v === "atlantic" || v === "flight-deck" ? v : "auto";
}
export const resolveTheme = (pref: ThemePref, dark: boolean): Theme => (pref === "auto" ? (dark ? "flight-deck" : "atlantic") : pref);

/** Put a theme on the page: the attribute the tokens key off, and the status bar colour. No reload, no fade. */
export function applyTheme(doc: Document, pref: ThemePref, dark: boolean): Theme {
  const theme = resolveTheme(pref, dark);
  doc.documentElement.setAttribute("data-theme", theme);
  doc.documentElement.setAttribute("data-theme-pref", pref);
  doc.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  return theme;
}

/**
 * Keep the theme right for the life of the page. `onTheme` runs now and on every change (the globe recolours
 * from it). Returns `set`, which stores a pick from the layers menu.
 */
export function startTheme(doc: Document, store: KV | null, onTheme: (t: Theme) => void): { pref: () => ThemePref; set: (p: ThemePref) => void } {
  const mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  let pref = readThemePref(store);
  let last: Theme | null = null;
  const run = () => {
    const t = applyTheme(doc, pref, !!mq?.matches);
    if (t !== last) onTheme((last = t));
  };
  mq?.addEventListener?.("change", () => pref === "auto" && run());
  run();
  return {
    pref: () => pref,
    set(p) {
      pref = p;
      try {
        store?.setItem(THEME_KEY, p);
      } catch {
        /* private mode: still applies for this visit */
      }
      run();
    },
  };
}
