// Dates tab: keep the two native <input type="date"> fields mounted across re-renders (iPhone Safari).
//
// iOS Safari ties its native date picker to the <input> element that opened it. The home list used to
// rebuild the whole sheet body with innerHTML after every pick (and again when that day's fares
// loaded), so the Return field the picker was attached to was thrown away mid-pick: the picker flashed,
// closed itself, or reopened in a loop. Here the live `.date-sheet` node stays in the DOM; only what
// changed is patched onto it, and the rest of the body is replaced around it.
//
// Return also opens on the Depart month: its `min` is the Depart day, and while its picker is open an
// empty Return briefly holds the Depart day (iOS opens the picker on the field's value, or on today when
// it is empty). If the picker closes without a pick, the field goes back to empty.
import type { DateFilter, Flex } from "./dates";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);

/**
 * The Dates tab's filter after one of its date fields changes (Audit 1, 5.4; Audit 3, 3.4; C113):
 * - Return on the Depart day is a same-day trip, and is kept.
 * - Depart moved past Return keeps the number of nights and moves Return along.
 * - A Return before Depart is refused (undefined: nothing changes; returnProblem() says why).
 * - A Return with no Depart changes nothing (the field is greyed out until Depart is set).
 */
export function nextTabDates(cur: DateFilter | null, key: "d" | "r", raw: string, flex: Flex): DateFilter | null | undefined {
  const v = ISO_DAY.test(raw) ? raw : null;
  if (key === "d") {
    if (!v) return null;
    let r = cur?.r ?? null;
    if (r && cur && r < v) r = addDays(v, Math.max(0, daysBetween(cur.d, r)));
    return { d: v, r, flex };
  }
  if (!cur) return undefined;
  if (v && v < cur.d) return undefined;
  return { ...cur, r: v };
}
/** Why a Return was refused, for a toast; "" when it wasn't. */
export function returnProblem(cur: DateFilter | null, raw: string): string {
  if (!ISO_DAY.test(raw)) return "";
  if (!cur) return "Pick Depart first";
  return raw < cur.d ? "Return can't be before Depart" : "";
}

/**
 * Put `html` into `body`, keeping a `.date-sheet` that is already there: its date inputs keep their
 * identity (and focus, and any open iOS picker), and are patched to match the new markup.
 */
export function renderKeepingDateSheet(body: HTMLElement, html: string): void {
  const live = [...body.children].find((n) => n.classList.contains("date-sheet")) as HTMLElement | undefined;
  if (!live) {
    body.innerHTML = html;
    return;
  }
  const tpl = body.ownerDocument.createElement("template");
  tpl.innerHTML = html;
  const fresh = [...tpl.content.children].find((n) => n.classList.contains("date-sheet")) as HTMLElement | undefined;
  if (!fresh) {
    body.innerHTML = html;
    return;
  }
  syncDateSheet(live, fresh);
  // Everything else is rebuilt as before; the live sheet never leaves the document.
  for (const n of [...body.childNodes]) if (n !== live) n.remove();
  const before: Node[] = [];
  const after: Node[] = [];
  let seen = false;
  for (const n of [...tpl.content.childNodes]) {
    if (n === fresh) seen = true;
    else (seen ? after : before).push(n);
  }
  live.before(...before);
  live.after(...after);
}

/** Make the live sheet look like `fresh` without replacing its date inputs. */
export function syncDateSheet(live: HTMLElement, fresh: HTMLElement): void {
  const liveRow = live.querySelector<HTMLElement>(".df-row");
  const freshRow = fresh.querySelector<HTMLElement>(".df-row");
  if (!liveRow || !freshRow) {
    live.replaceChildren(...[...fresh.childNodes]);
    return;
  }
  for (const key of ["d", "r"] as const) {
    const want = freshRow.querySelector<HTMLInputElement>(`input[data-date="${key}"]`);
    const have = liveRow.querySelector<HTMLInputElement>(`input[data-date="${key}"]`);
    const wantLabel = want?.closest("label") ?? null;
    const haveLabel = have?.closest("label") ?? null;
    if (want && have && haveLabel && wantLabel) {
      syncField(have, haveLabel, want, wantLabel);
    } else if (want && wantLabel && !have) {
      // Return comes back (leaving Month): it goes after Depart.
      if (key === "r") liveRow.append(wantLabel);
      else liveRow.prepend(wantLabel);
    } else if (!want && haveLabel) {
      haveLabel.remove(); // Month hides Return
    }
  }
  // The flex control and the footnote hold no native picker: take them as rendered.
  for (const n of [...live.childNodes]) if (n !== liveRow) n.remove();
  let seen = false;
  for (const n of [...fresh.childNodes]) {
    if (n === freshRow) {
      seen = true;
      continue;
    }
    if (seen) live.append(n);
    else liveRow.before(n);
  }
}

function syncField(have: HTMLInputElement, haveLabel: Element, want: HTMLInputElement, wantLabel: Element) {
  have.disabled = want.disabled;
  haveLabel.classList.toggle("off", wantLabel.classList.contains("off"));
  const x = wantLabel.querySelector(".df-x"), hx = haveLabel.querySelector(".df-x");
  if (x && !hx) haveLabel.append(x.cloneNode(true));
  else if (!x && hx) hx.remove();
  for (const a of ["min", "max"] as const) {
    const v = want.getAttribute(a);
    if (v == null) have.removeAttribute(a);
    else if (have.getAttribute(a) !== v) have.setAttribute(a, v);
  }
  const value = want.getAttribute("value") ?? "";
  // A Return that is only holding the Depart day while its picker is open stays as it is.
  const primed = !!have.dataset.primed && value === "";
  if (!primed && have.value !== value) have.value = value;
  const wantText = wantLabel.querySelector(".df-label")?.textContent ?? null;
  const haveSpan = haveLabel.querySelector(".df-label");
  if (haveSpan && wantText != null && haveSpan.textContent !== wantText) haveSpan.textContent = wantText;
}

/**
 * About to open Return's picker: with no Return yet, show the Depart day so iOS opens on that month.
 * Called on pointerdown and focus (whichever comes first); does nothing when Return already has a value.
 */
export function primeReturn(ret: HTMLInputElement, departDay: string | null | undefined): void {
  if (ret.dataset.date !== "r" || ret.value || !departDay || !ISO_DAY.test(departDay)) return;
  ret.value = departDay;
  ret.dataset.primed = departDay;
}

/** A real pick happened: the field's value is the user's now. */
export function commitReturn(ret: HTMLInputElement): void {
  delete ret.dataset.primed;
}

/**
 * The picker closed (Audit 1, 5.4): what the field shows is the answer. iOS sends no `change` when you pick the
 * day the field already holds, so picking the Depart day looks exactly like closing the picker: keep it. Returns
 * the day to commit, or null when the field wasn't primed. The picker's own Reset empties it and sends `change`.
 */
export function settleReturn(ret: HTMLInputElement): string | null {
  const held = ret.dataset.primed;
  if (!held) return null;
  delete ret.dataset.primed;
  return ret.value === held ? held : null;
}

/** The picker closed. If nothing was picked, the Depart day it was holding goes away again. (Before Audit 1, 5.4.) */
export function unprimeReturn(ret: HTMLInputElement): void {
  const held = ret.dataset.primed;
  if (!held) return;
  delete ret.dataset.primed;
  if (ret.value === held) ret.value = "";
}
