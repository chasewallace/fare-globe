// Trip builder: one sentence -> chips -> TripSpec (docs/trip-builder-spec.md §7, Design spec 19 §19.1).
// The sentence is the source of truth. Anything the parser does not understand becomes an error or
// ambiguous chip that stays visible; a date or place is never guessed silently.
import type { CityCode, ISODate, PlaceRef, Segment, StayRange, TripSpec } from "../../../src/tripbuilder/types";

// ---- places --------------------------------------------------------------------------------------

/** One place the user can name: an airport group, a region, or explicit city codes. */
export interface PlaceMatch {
  ref: PlaceRef;
  label: string;
  /** airport tokens shown on the chip (group cities), in order; optional members are off by default */
  codes: string[];
  optional?: string[];
  /** region choice set: the candidate cities, grouped by country label ("Japan", "Nearby") */
  choices?: { code: string; label: string; group: string }[];
}

/** Text -> every place it could mean (0 = unknown, 1 = found, 2+ = ambiguous). */
export interface PlaceLookup {
  match(text: string): PlaceMatch[];
}

/** data/trip-places.json (tb-airports, §3): only the fields the UI reads. */
export interface PlacesData {
  groups: Record<string, { label: string; cities: string[]; preferred?: string; optional?: string[] }>;
  regions: Record<string, { label: string; countries: string[]; preferredCountries?: string[] }>;
  aliases: Record<string, string>;
}

/** City lists per region country: [{ code, label, country }], ranked, first maxCitiesPerCountry. */
export type RegionCities = Record<string, { code: string; label: string; country: string }[]>;

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Lookup built from the places file. Aliases and labels match whole text; a bare 3-letter code
 * ("LAS", "TYO") is an explicit city. `extra` adds names that mean several places (ambiguous).
 */
export function placeLookup(
  data: PlacesData,
  regionCities: RegionCities = {},
  countryLabel: (cc: string) => string = (cc) => cc,
  extra: Record<string, PlaceMatch[]> = {},
): PlaceLookup {
  const byId = (id: string): PlaceMatch | null => {
    const g = data.groups[id];
    if (g) {
      const optional = g.optional ?? [];
      return {
        ref: { kind: "group", id },
        label: g.label,
        codes: g.cities.filter((c) => !optional.includes(c)).concat(optional),
        optional: optional.length ? optional : undefined,
      };
    }
    const r = data.regions[id];
    if (r) {
      const preferred = new Set(r.preferredCountries ?? []);
      const cities = regionCities[id] ?? [];
      return {
        ref: { kind: "region", id },
        label: r.label,
        codes: [],
        choices: cities.map((c) => ({ code: c.code, label: c.label, group: preferred.has(c.country) ? countryLabel(c.country) : "Nearby" })),
      };
    }
    return null;
  };
  const names = new Map<string, string>();
  for (const [alias, id] of Object.entries(data.aliases)) names.set(norm(alias), id);
  for (const [id, g] of Object.entries(data.groups)) names.set(norm(g.label), id);
  for (const [id, r] of Object.entries(data.regions)) names.set(norm(r.label), id);
  const extras = new Map(Object.entries(extra).map(([k, v]) => [norm(k), v]));
  return {
    match(text: string) {
      const raw = text.trim();
      const key = norm(raw);
      if (!key) return [];
      const ex = extras.get(key);
      if (ex) return ex;
      const id = names.get(key);
      if (id) {
        const m = byId(id);
        return m ? [m] : [];
      }
      if (/^[A-Za-z]{3}$/.test(raw)) {
        const code = raw.toUpperCase();
        return [{ ref: { kind: "cities", cities: [code] }, label: code, codes: [code] }];
      }
      return [];
    },
  };
}

// ---- chips ---------------------------------------------------------------------------------------

export type ChipKind = "anchor" | "event" | "explore" | "home" | "unparsed";

export interface Chip {
  kind: ChipKind;
  /** the piece of the sentence this chip came from */
  raw: string;
  state: "ok" | "ambiguous" | "error";
  /** error copy, Design §19.1.4 ("Couldn't read “next fall”. Pick a date") */
  problem?: string;
  /** what the error asks for: opens the edit sheet on that field */
  fix?: "date" | "place" | "stay";
  place?: PlaceMatch;
  /** ambiguous: the places the text could mean */
  choices?: PlaceMatch[];
  date?: ISODate; // anchor arrival date or event date
  flex?: number;
  stay?: StayRange;
  arriveDaysBefore?: number;
  leaveDaysAfter?: number;
  /** airport tokens or choice-set cities switched off on this chip */
  off: string[];
  /** optional members switched on (HOU) */
  on: string[];
}

export interface Parsed {
  chips: Chip[];
  travelers: number;
  /** pieces nothing understood, kept visible as error chips too */
  unparsed: string[];
}

export const HOME_TOKENS = ["DCA", "IAD", "BWI"] as const;
export const FLEX_MAX = 7;
export const STAY_MAX = 30;
export const EVENT_DEFAULT_FLEX = 3;
/** "a week" = 6-8 nights (acceptance case 1). Open question 5 in the spec: Chase may want exactly 7. */
export const A_WEEK: StayRange = { min: 6, max: 8 };

// ---- dates ---------------------------------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_RES = [
  new RegExp(`~?\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?\\b`, "i"),
  /~?\b(20\d\d)-(\d{2})-(\d{2})\b/,
  /~?\b(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?\b/,
];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function validDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Month + day without a year: the next one on or after today. */
function nextOccurrence(m: number, d: number, today: ISODate): ISODate | null {
  const ty = Number(today.slice(0, 4));
  for (const y of [ty, ty + 1]) {
    if (!validDay(y, m, d)) continue;
    const s = iso(y, m, d);
    if (s >= today) return s;
  }
  return null;
}

/** Finds one date in the text. Returns the date and the text with it removed. */
export function takeDate(text: string, today: ISODate): { date: ISODate | null; rest: string; found: boolean } {
  for (let i = 0; i < DATE_RES.length; i++) {
    const m = DATE_RES[i].exec(text);
    if (!m) continue;
    let y: number | null = null;
    let mo: number;
    let d: number;
    if (i === 0) {
      mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
      d = +m[2];
      y = m[3] ? +m[3] : null;
    } else if (i === 1) {
      y = +m[1];
      mo = +m[2];
      d = +m[3];
    } else {
      mo = +m[1];
      d = +m[2];
      y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
    }
    const rest = (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
    const date = y != null ? (validDay(y, mo, d) ? iso(y, mo, d) : null) : nextOccurrence(mo, d, today);
    return { date, rest, found: true };
  }
  return { date: null, rest: text, found: false };
}

export function addDays(date: ISODate, n: number): ISODate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Jun 14" */
export function dayLabel(date: ISODate): string {
  return `${SHORT[+date.slice(5, 7) - 1]} ${+date.slice(8, 10)}`;
}

// ---- pieces --------------------------------------------------------------------------------------

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (s: string) => (/^\d+$/.test(s) ? +s : WORD_NUM[s.toLowerCase()] ?? NaN);
const NUM = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)";

function takeFlex(text: string): { flex: number | null; rest: string } {
  const re = new RegExp(`(?:±|\\+\\/?-|\\+-|plus or minus|give or take|flex(?:ible)?(?: by)?)\\s*${NUM}\\s*(?:days?)?`, "i");
  const m = re.exec(text);
  if (!m) return { flex: null, rest: text };
  return { flex: num(m[1]), rest: cut(text, m) };
}

function parseStay(s: string): StayRange | null {
  const t = s.trim().toLowerCase();
  if (/^(?:a|one) week$/.test(t)) return { ...A_WEEK };
  const range = new RegExp(`^${NUM}\\s*(?:-|–|to)\\s*${NUM}\\s*(?:days?|nights?)$`, "i").exec(t);
  if (range) {
    const a = num(range[1]);
    const b = num(range[2]);
    return a >= 1 && b >= a ? { min: a, max: b } : null;
  }
  const one = new RegExp(`^${NUM}\\s*(?:days?|nights?)$`, "i").exec(t);
  if (one) {
    const n = num(one[1]);
    return n >= 1 ? { min: n, max: n } : null;
  }
  return null;
}

const STAY_PHRASE = `((?:a|one) week|${NUM}\\s*(?:(?:-|–|to)\\s*${NUM}\\s*)?(?:days?|nights?))`;

function takeStay(text: string): { stay: StayRange | null; rest: string } {
  const m = new RegExp(`\\bfor\\s+${STAY_PHRASE}`, "i").exec(text);
  if (!m) return { stay: null, rest: text };
  return { stay: parseStay(m[1]), rest: cut(text, m) };
}

function cut(text: string, m: RegExpExecArray): string {
  return (text.slice(0, m.index) + " " + text.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim();
}

const placeText = (s: string) =>
  s
    .replace(/^(?:fly\s+to|go\s+to|to|in|at|then)\s+/i, "")
    .replace(/[~,.;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function resolve(text: string, places: PlaceLookup): Pick<Chip, "place" | "choices" | "state" | "problem" | "fix"> {
  const t = placeText(text);
  if (!t) return { state: "error", problem: "Where? Pick a place", fix: "place" };
  const found = places.match(t);
  if (found.length === 1) return { place: found[0], state: "ok" };
  if (found.length > 1) return { choices: found, state: "ambiguous", problem: "Which one? Tap to choose" };
  return { state: "error", problem: `Couldn't find “${t}”. Pick a place`, fix: "place" };
}

const blank = (kind: ChipKind, raw: string): Chip => ({ kind, raw, state: "ok", off: [], on: [] });

function parsePiece(raw: string, places: PlaceLookup, today: ISODate): Chip {
  const piece = raw.trim();
  const low = piece.toLowerCase();
  if (/^(?:and\s+)?(?:(?:fly|go|come|head)\s+)?(?:back\s+)?(?:home|to dc|dc)(?:\s+to\s+dc)?$/.test(low)) return blank("home", piece);

  // explore: "7 days exploring Japan or nearby", "a week in Japan or nearby", "explore Japan for 5 days"
  const ex = new RegExp(`^${STAY_PHRASE}\\s+(?:exploring|explore|in|around|across|roaming)\\s+(.+)$`, "i").exec(piece);
  const ex2 = new RegExp(`^(?:explore|exploring)\\s+(.+?)\\s+for\\s+${STAY_PHRASE}$`, "i").exec(piece);
  if (ex || ex2) {
    const stay = parseStay(ex ? ex[1] : ex2![2]);
    const chip: Chip = { ...blank("explore", piece), ...resolve(ex ? ex.at(-1)! : ex2![1], places) };
    if (!stay) return { ...chip, state: "error", problem: "How many days? Pick a length", fix: "stay" };
    chip.stay = stay;
    return chip;
  }

  // event: "<place> wedding <date> [±n] [arrive n days early] [leave the day after]"
  const ev = /^(.*?)\s*\bwedding\b\s*(?:on\s+)?(.*)$/i.exec(piece);
  if (ev) {
    let rest = ev[2];
    let arriveDaysBefore = 1;
    let leaveDaysAfter = 1;
    const arr = new RegExp(`arrive\\s+(?:${NUM}\\s+days?|a day|the day)\\s+(?:early|before)`, "i").exec(rest);
    if (arr) {
      arriveDaysBefore = arr[1] ? num(arr[1]) : 1;
      rest = cut(rest, arr);
    }
    const lv = new RegExp(`leave\\s+(?:${NUM}\\s+days?\\s+after|(?:the\\s+)?day\\s+after)`, "i").exec(rest);
    if (lv) {
      leaveDaysAfter = lv[1] ? num(lv[1]) : 1;
      rest = cut(rest, lv);
    }
    const f = takeFlex(rest);
    rest = f.rest;
    const d = takeDate(rest, today);
    const chip: Chip = {
      ...blank("event", piece),
      ...resolve(ev[1], places),
      flex: f.flex ?? EVENT_DEFAULT_FLEX,
      arriveDaysBefore,
      leaveDaysAfter,
    };
    const leftover = placeText(d.rest).replace(/^and\s+/i, "");
    if (!d.found) return chip.state === "ok" ? { ...chip, state: "error", problem: "When is the wedding? Pick a date", fix: "date" } : chip;
    if (!d.date) return { ...chip, state: "error", problem: `Couldn't read that date. Pick a date`, fix: "date" };
    chip.date = d.date;
    if (leftover && chip.state === "ok") return { ...chip, state: "error", problem: `Couldn't read “${leftover}”`, fix: "date" };
    return chip;
  }

  // anchor: "<place> ~<date> ±<n> for <stay>"
  const f = takeFlex(piece);
  const s = takeStay(f.rest);
  const d = takeDate(s.rest, today);
  if (d.found) {
    const chip: Chip = { ...blank("anchor", piece), ...resolve(d.rest, places), flex: f.flex ?? 0 };
    if (!d.date) return { ...chip, state: "error", problem: "Couldn't read that date. Pick a date", fix: "date" };
    chip.date = d.date;
    if (chip.state !== "ok") return chip;
    if (!s.stay) {
      return { ...chip, state: "error", problem: `How long in ${chip.place!.label}? Add “for a week”`, fix: "stay" };
    }
    chip.stay = s.stay;
    return chip;
  }
  // A place with a word we can't read as a date ("Hawaii next fall").
  const whole = placeText(s.rest);
  const words = whole.split(" ");
  for (let i = words.length - 1; i > 0; i--) {
    const hit = places.match(words.slice(0, i).join(" "));
    if (hit.length) {
      const unread = words.slice(i).join(" ");
      return {
        ...blank("anchor", piece),
        ...(hit.length === 1 ? { place: hit[0] } : { choices: hit }),
        flex: f.flex ?? 0,
        stay: s.stay ?? undefined,
        state: "error",
        problem: `Couldn't read “${unread}”. Pick a date`,
        fix: "date",
      };
    }
  }
  const only = places.match(whole);
  if (only.length) {
    return {
      ...blank("anchor", piece),
      ...(only.length === 1 ? { place: only[0] } : { choices: only }),
      flex: f.flex ?? 0,
      stay: s.stay ?? undefined,
      state: "error",
      problem: "When? Pick a date",
      fix: "date",
    };
  }
  return { ...blank("unparsed", piece), state: "error", problem: `Couldn't read “${piece}”` };
}

const SPLIT = /\s*(?:→|->|=>|⇒|;|,?\s*\band then\b|,?\s*\bthen\b)\s*/i;
const TRAVELERS = new RegExp(`(?:\\bfor\\s+)?\\b${NUM}\\s+(?:people|persons|travell?ers|adults|of us)\\b|\\bjust me\\b|\\bsolo\\b`, "i");

/** Sentence -> chips. A trailing Home chip is always present (home is implicit at both ends). */
export function parseSentence(text: string, places: PlaceLookup, today: ISODate): Parsed {
  let t = text.replace(/\s+/g, " ").trim();
  let travelers = 1;
  const tm = TRAVELERS.exec(t);
  if (tm) {
    travelers = tm[1] ? Math.max(1, Math.min(9, num(tm[1]))) : 1;
    t = cut(t, tm);
  }
  const pieces = t
    .split(SPLIT)
    .map((p) => p.replace(/^[\s,.:;·]+|[\s,.:;·]+$/g, ""))
    .filter(Boolean);
  const chips = pieces.map((p) => parsePiece(p, places, today));
  // Home only at the end: drop any early "home" pieces, then make sure one closes the trip.
  const body = chips.filter((c, i) => c.kind !== "home" || i === chips.length - 1).filter((c) => c.kind !== "home");
  // Fixed dates must run in order (Design §19.1.4 "Dates out of order").
  let last: ISODate | null = null;
  for (const c of body) {
    if ((c.kind === "anchor" || c.kind === "event") && c.date && c.state === "ok") {
      if (last && c.date < last) {
        c.state = "error";
        c.problem = "That's before the last stop";
        c.fix = "date";
      } else last = c.date;
    }
  }
  const out = body.length ? [...body, blank("home", "home")] : [];
  return { chips: out, travelers, unparsed: out.filter((c) => c.kind === "unparsed").map((c) => c.raw) };
}

// ---- chips -> sentence ---------------------------------------------------------------------------

export function stayText(s: StayRange): string {
  if (s.min === A_WEEK.min && s.max === A_WEEK.max) return "a week";
  if (s.min === s.max) return `${s.min} ${s.min === 1 ? "day" : "days"}`;
  return `${s.min}-${s.max} days`;
}

function dateText(date: ISODate, today: ISODate): string {
  const inferred = nextOccurrence(+date.slice(5, 7), +date.slice(8, 10), today);
  return inferred === date ? dayLabel(date) : `${dayLabel(date)} ${date.slice(0, 4)}`;
}

/** Chips -> canonical sentence. parseSentence(writeSentence(p)) gives the same chips back. */
export function writeSentence(p: Parsed, today: ISODate): string {
  const parts: string[] = [];
  for (const c of p.chips) {
    const name = c.place?.label ?? placeText(c.raw);
    if (c.kind === "home") parts.push("home");
    else if (c.kind === "unparsed" || c.state === "ambiguous" || !c.date && c.kind !== "explore") parts.push(c.raw);
    else if (c.kind === "explore") parts.push(c.stay ? `${stayText(c.stay)} exploring ${name}` : c.raw);
    else if (c.kind === "anchor") {
      let s = `${name} ~${dateText(c.date!, today)}`;
      if (c.flex) s += ` ±${c.flex}`;
      if (c.stay) s += ` for ${stayText(c.stay)}`;
      parts.push(s);
    } else {
      let s = `${name} wedding ${dateText(c.date!, today)}`;
      if (c.flex !== EVENT_DEFAULT_FLEX) s += ` ±${c.flex ?? 0}`;
      if ((c.arriveDaysBefore ?? 1) !== 1) s += ` arrive ${c.arriveDaysBefore} days early`;
      if ((c.leaveDaysAfter ?? 1) !== 1) s += ` leave ${c.leaveDaysAfter} days after`;
      parts.push(s);
    }
  }
  const s = parts.join(" → ");
  return p.travelers > 1 ? `${p.travelers} travelers: ${s}` : s;
}

// ---- chips -> TripSpec ---------------------------------------------------------------------------

export const blocking = (p: Parsed) => p.chips.find((c) => c.state !== "ok") ?? null;

/** Status line next to Search: "3 stops · ends in DC". */
export function statusText(p: Parsed): string {
  const stops = p.chips.filter((c) => c.kind !== "home" && c.kind !== "unparsed").length;
  if (!stops) return "";
  return `${stops} ${stops === 1 ? "stop" : "stops"} · ends in DC`;
}

function segmentOf(c: Chip): Segment | null {
  if (c.state !== "ok" || !c.place) return null;
  if (c.kind === "anchor" && c.date && c.stay) return { kind: "anchor", place: c.place.ref, arrive: { date: c.date, flexDays: c.flex ?? 0 }, stay: c.stay };
  if (c.kind === "event" && c.date)
    return {
      kind: "event",
      place: c.place.ref,
      eventDate: c.date,
      arriveDaysBefore: c.arriveDaysBefore ?? 1,
      leaveDaysAfter: c.leaveDaysAfter ?? 1,
      flexDays: c.flex ?? EVENT_DEFAULT_FLEX,
    };
  if (c.kind === "explore" && c.stay) return { kind: "explore", place: c.place.ref, stay: c.stay };
  return null;
}

export function newTripId(): string {
  const b = new Uint8Array(new ArrayBuffer(8));
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** null while any chip is ambiguous or errored (Search is blocked). */
export function toSpec(p: Parsed, sentence: string, homeOff: string[], today: ISODate, id = newTripId()): TripSpec | null {
  if (blocking(p)) return null;
  const segs: Segment[] = [];
  const exclude = new Set<string>(homeOff);
  const include = new Set<CityCode>();
  for (const c of p.chips) {
    if (c.kind === "home") continue;
    const s = segmentOf(c);
    if (!s) return null;
    segs.push(s);
    c.off.forEach((x) => exclude.add(x));
    c.on.forEach((x) => include.add(x));
  }
  if (!segs.length) return null;
  const spec: TripSpec = {
    version: 1,
    id,
    label: tripLabel(p),
    sentence,
    travelers: p.travelers,
    segments: segs,
    watch: true,
    createdOn: today,
  };
  if (include.size) spec.includeOptional = [...include];
  if (exclude.size) spec.excludeCodes = [...exclude];
  return spec;
}

/** "Hawaii then Japan or nearby", "Las Vegas wedding". */
export function tripLabel(p: Parsed): string {
  const body = p.chips.filter((c) => c.kind !== "home" && c.place);
  if (body.length === 1 && body[0].kind === "event") return `${body[0].place!.label} wedding`;
  return body.map((c) => c.place!.label).join(" then ");
}
