// Trip builder input: chips, airport tokens, composer and the chip edit sheet (Design spec 19 §19.1).
// Pure state changes plus HTML strings; controller.ts wires the data-tb attributes.
import { esc } from "../dom";
import {
  A_WEEK,
  addDays,
  blocking,
  dayLabel,
  FLEX_MAX,
  HOME_TOKENS,
  STAY_MAX,
  statusText,
  stayText,
  type Chip,
  type Parsed,
  type PlaceMatch,
  windowToArrive,
} from "./parse";

// ---- tokens --------------------------------------------------------------------------------------

/** Codes currently on for a chip: regular members not switched off, optional members switched on. */
export function onCodes(c: Chip): string[] {
  const p = c.place;
  if (!p) return [];
  if (p.choices) return p.choices.map((x) => x.code).filter((x) => !c.off.includes(x));
  const opt = new Set(p.optional ?? []);
  return p.codes.filter((x) => (opt.has(x) ? c.on.includes(x) : !c.off.includes(x)));
}

/**
 * Toggle an airport token or a choice-set city. Returns false when it would switch off the last one
 * that is on (Design §19.1.1: the token shakes and stays on).
 */
export function toggleCode(c: Chip, code: string): boolean {
  const p = c.place;
  if (!p) return false;
  const isOn = onCodes(c).includes(code);
  if (isOn && onCodes(c).length <= 1) return false;
  if (p.optional?.includes(code)) {
    c.on = isOn ? c.on.filter((x) => x !== code) : [...c.on, code];
  } else {
    c.off = isOn ? [...c.off, code] : c.off.filter((x) => x !== code);
  }
  return true;
}

export function toggleHome(off: string[], code: string): string[] | null {
  const on = HOME_TOKENS.filter((x) => !off.includes(x));
  if (on.includes(code as (typeof HOME_TOKENS)[number])) return on.length <= 1 ? null : [...off, code];
  return off.filter((x) => x !== code);
}

/** Keep token choices when the sentence is re-parsed and the same place is still there. */
export function carryTokens(prev: Chip[], next: Chip[]): void {
  const key = (c: Chip) => (c.place ? JSON.stringify(c.place.ref) : null);
  const pool = prev.filter((c) => key(c));
  for (const c of next) {
    const k = key(c);
    const i = pool.findIndex((p) => key(p) === k);
    if (k && i >= 0) {
      c.off = [...pool[i].off];
      c.on = [...pool[i].on];
      pool.splice(i, 1);
    }
  }
}

/** Choice-set summary: the first 3 on, then "+N" (Design §19.1.1). */
/** Tappable examples, so the first search is one tap: each one is a real kind of trip the planner reads. */
export const EXAMPLES = [
  "Lisbon in March for a week",
  "Somewhere warm in February for a week",
  "Morocco any time",
  "Anywhere in March for a week",
  "Iceland for a long weekend",
];

export function tipsHtml(): string {
  return `<div class="tb-tips">Type a place and when. You always end at home in DC.<ul class="tb-examples">${EXAMPLES.map(
    (x) => `<li><button type="button" class="tb-ex" data-tb="example" data-s="${esc(x)}">${esc(x)}</button></li>`,
  ).join("")}</ul><button type="button" class="link small" data-tb="wishes">Wishlist ›</button></div>`;
}

export function choiceSummary(c: Chip): string {
  const p = c.place;
  if (!p?.choices) return "";
  const on = p.choices.filter((x) => !c.off.includes(x.code));
  // A big region ("Anywhere", "Europe") reads better as a count of countries than as three random cities.
  const groups = new Set(on.map((x) => x.group));
  if (on.length > 12 && groups.size > 4) return `${groups.size} countries · ${on.length} cities`;
  const head = on.slice(0, 3).map((x) => x.label);
  return on.length > 3 ? `${head.join(" · ")} +${on.length - 3}` : head.join(" · ");
}

// ---- edits ---------------------------------------------------------------------------------------

export type EditField = "date" | "flex" | "stayMin" | "stayMax" | "arrive" | "leave" | "place" | "travelers";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Apply one edit to a chip (or to the trip's travelers). Steps are ±1; dates are YYYY-MM-DD. */
export function applyEdit(p: Parsed, i: number, field: EditField, value: number | string | PlaceMatch): void {
  if (field === "travelers") {
    p.travelers = clamp(p.travelers + Number(value), 1, 9);
    return;
  }
  const c = p.chips[i];
  if (!c) return;
  switch (field) {
    case "date":
      if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        c.date = value;
        c.window = undefined;
      }
      break;
    case "flex": {
      // A loose window ("in March") becomes its middle date ± half its width, then steps from there.
      if (c.window) {
        const a = windowToArrive(c.window, c.stay ?? A_WEEK);
        c.date = a.date;
        c.flex = Math.min(a.flexDays, FLEX_MAX);
        c.window = undefined;
      }
      c.flex = clamp((c.flex ?? 0) + Number(value), 0, FLEX_MAX);
      break;
    }
    case "stayMin": {
      const s = c.stay ?? { ...A_WEEK };
      const min = clamp(s.min + Number(value), 1, STAY_MAX);
      c.stay = { min, max: Math.max(min, s.max) };
      break;
    }
    case "stayMax": {
      const s = c.stay ?? { ...A_WEEK };
      const max = clamp(s.max + Number(value), 1, STAY_MAX);
      c.stay = { min: Math.min(s.min, max), max };
      break;
    }
    case "arrive":
      c.arriveDaysBefore = clamp((c.arriveDaysBefore ?? 1) + Number(value), 0, 3);
      break;
    case "leave":
      c.leaveDaysAfter = clamp((c.leaveDaysAfter ?? 1) + Number(value), 0, 3);
      break;
    case "place":
      if (typeof value === "object") {
        c.place = value;
        c.choices = undefined;
        c.off = [];
        c.on = [];
      }
      break;
  }
  revalidate(c);
}

/** After an edit, a chip whose fields are now complete is no longer in error. */
export function revalidate(c: Chip): void {
  if (c.kind === "unparsed" || c.kind === "home" || !c.place) return;
  const missing = (c.kind === "anchor" && ((!c.date && !c.window) || !c.stay)) || (c.kind === "event" && !c.date) || (c.kind === "explore" && !c.stay);
  if (!missing && c.problem !== "That's before the last stop") {
    c.state = "ok";
    c.problem = undefined;
    c.fix = undefined;
  }
}

/** Re-check the order of fixed dates after an edit. */
export function checkOrder(p: Parsed): void {
  let last: string | null = null;
  for (const c of p.chips) {
    if ((c.kind !== "anchor" && c.kind !== "event") || !c.date) continue;
    if (c.problem === "That's before the last stop") {
      c.state = "ok";
      c.problem = undefined;
      c.fix = undefined;
      revalidate(c);
    }
    if (last && c.date < last) {
      c.state = "error";
      c.problem = "That's before the last stop";
      c.fix = "date";
    } else if (c.state === "ok") last = c.date;
  }
}

// ---- copy ----------------------------------------------------------------------------------------

export function flexText(n: number | undefined): string {
  if (!n) return "Exact date";
  return `±${n} ${n === 1 ? "day" : "days"}`;
}

export function nightsText(s: { min: number; max: number }): string {
  if (s.min === s.max) return `${s.min} ${s.min === 1 ? "night" : "nights"}`;
  return `${s.min}–${s.max} nights`;
}

/** Event sub-line, spec §7: "Arrive by May 1 · leave May 3+". */
export function eventLine(c: Chip): string {
  if (!c.date) return "";
  return `Arrive by ${dayLabel(addDays(c.date, -(c.arriveDaysBefore ?? 1)))} · leave ${dayLabel(addDays(c.date, c.leaveDaysAfter ?? 1))}+`;
}

/** "Searches Jun 12 – Jun 16" under the flexible row. */
export function searchesText(c: Chip): string {
  if (c.window && c.kind === "anchor") {
    const a = windowToArrive(c.window, c.stay ?? A_WEEK);
    return `Arrives ${dayLabel(addDays(a.date, -a.flexDays))} – ${dayLabel(addDays(a.date, a.flexDays))}`;
  }
  if (!c.date) return "";
  const f = c.flex ?? 0;
  if (c.kind === "event") {
    const latest = addDays(c.date, -(c.arriveDaysBefore ?? 1));
    return `Departures ${dayLabel(addDays(latest, -f))} – ${dayLabel(latest)}`;
  }
  return f ? `Searches ${dayLabel(addDays(c.date, -f))} – ${dayLabel(addDays(c.date, f))}` : `Searches ${dayLabel(c.date)}`;
}

/** VoiceOver label for a chip (Design §19.8, no estimate wording). */
export function chipLabel(c: Chip): string {
  const name = c.place?.label ?? c.raw;
  const codes = onCodes(c)
    .map((x) => x.split("").join(" "))
    .join(", ");
  if (c.kind === "anchor")
    return `Anchor, ${name}, ${c.window ? c.window.label : `${c.date ? dayLabel(c.date) : "no date"}, ${flexText(c.flex)}`}${c.stay ? `, ${nightsText(c.stay)}` : ""}${codes ? `, airports ${codes}` : ""}. Double tap to edit.`;
  if (c.kind === "event") return `Wedding, ${name}, ${c.date ? dayLabel(c.date) : "no date"}. ${eventLine(c)}. Double tap to edit.`;
  if (c.kind === "explore") return `Free segment, ${c.stay ? stayText(c.stay) : ""} exploring ${name}. Double tap to edit.`;
  if (c.kind === "home") return "Home, Washington D C";
  return `Not understood: ${c.raw}`;
}

// ---- HTML ----------------------------------------------------------------------------------------

function tokensHtml(c: Chip, i: number): string {
  const p = c.place;
  if (!p || p.choices || !p.codes.length) return "";
  const on = new Set(onCodes(c));
  return `<span class="tb-toks">${p.codes
    .map(
      (code) =>
        `<button type="button" class="tb-tok${on.has(code) ? " on" : ""}" data-tb="tok" data-i="${i}" data-code="${esc(code)}" aria-pressed="${on.has(code)}">${esc(code)}</button>`,
    )
    .join("")}</span>`;
}

function problemHtml(c: Chip, i: number): string {
  if (c.state === "ambiguous" && c.choices)
    return `<span class="tb-problem warn">${esc(c.problem ?? "Which one? Tap to choose")}</span><span class="tb-choices">${c.choices
      .map((m, j) => `<button type="button" class="tb-choice" data-tb="choose" data-i="${i}" data-j="${j}">${esc(m.label)}</button>`)
      .join("")}</span>`;
  if (c.state === "error" && c.problem) {
    const m = /^(.*?)(Pick a (?:date|place|length))$/.exec(c.problem);
    if (m && c.kind !== "unparsed")
      return `<span class="tb-problem err">${esc(m[1])}<button type="button" class="tb-fix" data-tb="edit" data-i="${i}">${esc(m[2])}</button></span>`;
    return `<span class="tb-problem err">${esc(c.problem)}</span>`;
  }
  return "";
}

export function chipHtml(c: Chip, i: number, homeOff: string[] = [], editing = -1): string {
  const cls = ["tb-chip", `tb-${c.kind}`];
  if (c.state === "ambiguous") cls.push("warn");
  if (c.state === "error") cls.push("err");
  if (editing === i) cls.push("editing");
  if (c.kind === "home") {
    const on = HOME_TOKENS.filter((x) => !homeOff.includes(x));
    return `<li class="${cls.join(" ")}" aria-label="${esc(chipLabel(c))}"><span class="tb-node"></span><span class="tb-name">Home</span><span class="tb-toks">${HOME_TOKENS.map(
      (code) =>
        `<button type="button" class="tb-tok${on.includes(code) ? " on" : ""}" data-tb="home-tok" data-code="${code}" aria-pressed="${on.includes(code)}">${code}</button>`,
    ).join("")}</span></li>`;
  }
  const name = c.place?.label ?? (c.kind === "unparsed" ? c.raw : c.raw.split(/\s+/).slice(0, 3).join(" "));
  let left = `<span class="tb-name">${esc(name)}</span>`;
  let right = "";
  if (c.kind === "anchor") {
    left += tokensHtml(c, i) + (c.place?.choices ? `<span class="tb-sub">${esc(choiceSummary(c))}</span>` : "");
    right = c.window
      ? `<span class="tb-big tb-wlabel">${esc(c.window.label)}</span><span class="tb-small">${c.stay ? esc(nightsText(c.stay)) : ""}</span>`
      : `<span class="tb-big">${c.date ? esc(dayLabel(c.date)) : "—"}</span><span class="tb-small">${esc(flexText(c.flex))}${c.stay ? ` · ${esc(nightsText(c.stay))}` : ""}</span>`;
  } else if (c.kind === "event") {
    left += tokensHtml(c, i) + (c.date && c.state === "ok" ? `<span class="tb-sub">${esc(eventLine(c))}</span>` : "");
    right = `<span class="tb-big">${c.date ? esc(dayLabel(c.date)) : "—"}</span><span class="tb-small">wedding · ${esc(flexText(c.flex))}</span>`;
  } else if (c.kind === "explore") {
    left += `<span class="tb-sub">${esc(choiceSummary(c))}</span>`;
    right = `<span class="tb-big">${c.stay ? esc(stayText(c.stay)) : "—"}</span><span class="tb-small">exploring</span>`;
  }
  left += problemHtml(c, i);
  const action = c.kind === "unparsed" ? "" : ` data-tb="edit" data-i="${i}"`;
  return `<li class="${cls.join(" ")}" aria-label="${esc(chipLabel(c))}"${action}><span class="tb-node"></span><span class="tb-left">${left}</span>${
    right ? `<span class="tb-right">${right}</span><span class="tb-chev" aria-hidden="true"></span>` : ""
  }</li>`;
}

export const PLACEHOLDER = "Where and when? e.g. Lisbon in March for a week, Morocco any time, or Hawaii Jun 14 for a week then Japan for 5 days";

export interface BuilderModel {
  sentence: string;
  parsed: Parsed;
  homeOff: string[];
  editing: number;
  searching: boolean;
  offline: boolean;
}

/** The New trip sheet: title, chips on the rail, composer pinned above the keyboard (Design §19.1). */
export function builderHtml(m: BuilderModel): string {
  const chips = m.parsed.chips;
  const blocked = !chips.length || !!blocking(m.parsed);
  const status = m.offline ? "Offline · searches when you're back" : statusText(m.parsed);
  return `<div class="tb-builder">
    <div class="tb-head"><div><h2 class="tb-title">New trip</h2><div class="tb-hsub">Starts and ends in DC · DCA, IAD, BWI${
      m.parsed.travelers > 1 ? ` · ${m.parsed.travelers} travelers` : ""
    }</div></div><button type="button" class="close" data-tb="close" aria-label="Close">×</button></div>
    ${
      chips.length
        ? `<ol class="tb-chips"><li class="tb-origin" aria-hidden="true"><span class="tb-node origin"></span></li>${chips.map((c, i) => chipHtml(c, i, m.homeOff, m.editing)).join("")}</ol>`
        : `${tipsHtml()}`
    }
    <form class="tb-composer" data-tb="form">
      <textarea class="tb-field" data-tb="field" rows="3" placeholder="${esc(PLACEHOLDER)}" autocapitalize="sentences" autocorrect="off" spellcheck="false" enterkeyhint="search" aria-label="Describe the trip">${esc(
        m.sentence,
      )}</textarea>
      <div class="tb-crow"><span class="tb-status" aria-live="polite">${esc(status)}</span><button type="submit" class="tb-search" data-tb="search" ${
        blocked || m.searching ? 'aria-disabled="true"' : ""
      }>${m.searching ? `<span class="tb-spin" aria-hidden="true"></span>` : `<span class="tb-mag" aria-hidden="true"></span>${m.offline ? "Search later" : "Search"}`}</button></div>
    </form>
  </div>`;
}

function stepper(field: EditField, value: string, label: string, sub = "", i: number): string {
  return `<div class="tb-erow"><span class="tb-elabel">${esc(label)}${sub ? `<span class="tb-esub">${esc(sub)}</span>` : ""}</span><span class="tb-evalue">${esc(
    value,
  )}</span><span class="tb-stepper"><button type="button" data-tb="step" data-i="${i}" data-field="${field}" data-d="-1" aria-label="Less ${esc(label)}">−</button><button type="button" data-tb="step" data-i="${i}" data-field="${field}" data-d="1" aria-label="More ${esc(label)}">+</button></span></div>`;
}

/** The chip edit sheet (Design §19.1.3): date, flexibility, stay, travelers, choice set. */
export function editSheetHtml(p: Parsed, i: number): string {
  const c = p.chips[i];
  if (!c) return "";
  const name = c.place?.label ?? c.raw;
  const what = c.fix ?? (c.kind === "explore" ? "days" : "date");
  let body = `<label class="tb-erow tb-place"><span class="tb-elabel">Place</span><input type="search" class="tb-pinput" data-tb="place" data-i="${i}" value="${esc(
    c.place?.label ?? "",
  )}" placeholder="Lisbon, Morocco, Hawaii, TYO…" autocorrect="off" spellcheck="false"></label>`;
  if (c.kind === "anchor" || c.kind === "event") {
    body += `<label class="tb-erow"><span class="tb-elabel">${c.kind === "event" ? "Wedding date" : "Arrive"}</span><input type="date" class="tb-date" data-tb="date" data-i="${i}" value="${esc(
      c.date ?? "",
    )}"></label>`;
    if (c.window && c.kind === "anchor") {
      body += `<div class="tb-erow"><span class="tb-elabel">When<span class="tb-esub">${esc(searchesText(c))}</span></span><span class="tb-evalue">${esc(c.window.label)}</span></div>`;
      body += `<div class="tb-hint">Pick a date above to fix it, or keep ${esc(c.window.text)} to see the cheapest real dates.</div>`;
    } else {
      body += stepper("flex", flexText(c.flex), "Flexible", searchesText(c), i);
      body += `<div class="tb-hint">0 to 7 days. Wider windows search more dates.</div>`;
    }
  }
  if (c.kind === "event") {
    body += stepper("arrive", `${c.arriveDaysBefore ?? 1} before`, "Arrive", "Days before the wedding", i);
    body += stepper("leave", `${c.leaveDaysAfter ?? 1} after`, "Leave", "Days after the wedding", i);
  }
  if (c.kind === "anchor" || c.kind === "explore") {
    const s = c.stay ?? { ...A_WEEK };
    body += stepper("stayMin", `${s.min}`, "Shortest stay", "nights", i);
    body += stepper("stayMax", `${s.max}`, "Longest stay", "nights", i);
  }
  if (c.place?.choices) {
    const groups = [...new Set(c.place.choices.map((x) => x.group))];
    body += groups
      .map(
        (g) =>
          `<div class="tb-egroup">${esc(g)}</div>${c
            .place!.choices!.filter((x) => x.group === g)
            .map(
              (x) =>
                `<button type="button" class="tb-check${c.off.includes(x.code) ? "" : " on"}" data-tb="tok" data-i="${i}" data-code="${esc(x.code)}" aria-pressed="${!c.off.includes(
                  x.code,
                )}"><span>${esc(x.label)}</span><span class="tb-tick" aria-hidden="true"></span></button>`,
            )
            .join("")}`,
      )
      .join("");
  }
  body += stepper("travelers", `${p.travelers}`, "Travelers", "Prices are for everyone", i);
  return `<div class="tb-edit" role="dialog" aria-label="${esc(`${name} · ${what}`)}">
    <div class="tb-ehead"><button type="button" class="tb-ebtn" data-tb="reset" data-i="${i}">Reset</button><span class="tb-etitle">${esc(name)} · ${esc(what)}</span><button type="button" class="tb-ebtn strong" data-tb="done">Done</button></div>
    <div class="tb-ebody">${body}</div>
  </div>`;
}
