// The fare sheet (Audit 2 4.6 and 4.7, decision 1; Audit 4 C29 to C35, C54, C55, C57 to C65, C93, C94, C142).
// Order: price and its age, the flight out, the flight home, then flags, bags and the rest. The price, its age and
// both flights come first, so they fit at `peek` on every phone. `Check live` checks inside the app; Google Flights
// and `Aviasales, any DC airport` live in `⋯`. A live price and the flights beside it come from the same answer.
// Every price is a whole trip from DC back to DC, from a real observed fare, and none is over 7 days old.
import { ageHtml, daysAgoText, showable } from "./age";
import { esc } from "./dom";
import { formatDateRange, formatPrice, googleFlightsLink, nights, nightsLabel } from "./format";
import { cheapest, journey, leftText, listRequest, liveKey, returnsRequest, type LiveChecker, type LiveState } from "./live/client";
import type { LiveAnswer, LiveLeg, LiveRequest } from "./live/contract";
import type { Fare } from "./types";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Sat, May 8" for a calendar day. */
export function dayName(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return `${WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${MO[m - 1]} ${d}`;
}
/** "10:15p" from a local "2027-05-08T22:15" (12-hour, C123). */
export function shortTime(local: string): string {
  const m = /T(\d{2}):(\d{2})/.exec(local);
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]}${h < 12 ? "a" : "p"}`;
}
/** "+1" when a flight lands on a later day than it left. */
export function plusDays(departs: string, arrives: string): string {
  const a = Date.parse(departs.slice(0, 10)), b = Date.parse(arrives.slice(0, 10));
  const n = Math.round((b - a) / 86_400_000);
  return n > 0 ? `+${n}` : "";
}
export const duration = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
const stopsText = (n: number) => (n === 0 ? "Nonstop" : n === 1 ? "1 stop" : `${n} stops`);

/** Bag terms the seller put in the link (Audit 2, 4.6). null = not stated, never "not included". */
export function statedBags(link: string | null | undefined): { carryOn: boolean; checked: number } | null {
  const k = link?.match(/static_fare_key=([^&]+)/)?.[1];
  let key = "";
  try {
    key = k ? decodeURIComponent(k) : "";
  } catch {
    return null;
  }
  const m = key && /\|H(\d).*?\|L(\d)(?:_(\d))?/.exec(key);
  return m ? { carryOn: m[1] !== "0", checked: m[2] === "0" ? 0 : Number(m[3] ?? 1) } : null;
}
export function bagsText(link: string | null | undefined): string {
  const b = statedBags(link);
  if (!b) return "Bags not stated"; // C65
  if (b.checked > 0) return b.checked === 1 ? "1 checked bag included" : `${b.checked} checked bags included`;
  return b.carryOn ? "Carry-on included" : "Bags not stated";
}

/** `Aviasales, any DC airport` (C57): Aviasales' own search from WAS, which covers all three airports. */
export function aviasalesAnyDc(f: Pick<Fare, "destCity" | "destAirport" | "depart" | "return">): string | null {
  const dm = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.slice(8, 10) + iso.slice(5, 7) : "");
  const to = /^[A-Z]{3}$/.test(f.destCity) ? f.destCity : f.destAirport;
  if (!/^[A-Z]{3}$/.test(to) || !dm(f.depart)) return null;
  return `https://www.aviasales.com/search/WAS${dm(f.depart)}${to}${f.return ? dm(f.return) : ""}1`;
}

/** The trip a sheet can check live: its destination airport and dates, even when the cached price is too old to show. */
export interface SheetTrip {
  dest: string;
  out: string;
  back: string | null;
}
export const tripOf = (f: Fare | null | undefined): SheetTrip | null =>
  f && /^[A-Z]{3}$/.test(f.destAirport) && /^\d{4}-\d{2}-\d{2}$/.test(f.depart) ? { dest: f.destAirport, out: f.depart, back: f.oneWay ? null : f.return } : null;

/** What the sheet needs to know about live checks, set by main.ts. */
export interface LiveCtx {
  checker: LiveChecker;
  /** Vercel's login has run out on this phone (offline/session.ts's bar is up) */
  signedOut: () => boolean;
  online: () => boolean;
  /** the flight out you picked, per list search */
  pickedOut: Map<string, number>;
  /** the flight home you picked, per returns search */
  pickedHome: Map<string, number>;
  /** the DC airports picked in the top bar (all three by default) */
  origins?: () => string[];
}
let ctx: LiveCtx | null = null;
export const setLiveCtx = (c: LiveCtx | null) => void (ctx = c);
export const liveCtx = () => ctx;

/** The live request for a trip, with this phone's travellers. */
export const requestFor = (t: SheetTrip) => {
  const r = listRequest(t, ctx?.checker.adults() ?? 1);
  const o = ctx?.origins?.();
  return o?.length ? { ...r, from: [...o].sort() } : r;
};

function legRow(legs: LiveLeg[]): string {
  const j = journey(legs);
  const via = j.via.length ? ` ${j.via.join(", ")}` : "";
  return `<div class="fs-when"><span class="fs-day">${esc(dayName(j.departs))}</span> · <span class="time">${esc(shortTime(j.departs))} → ${esc(shortTime(j.arrives))}<sup>${esc(plusDays(j.departs, j.arrives))}</sup></span></div>
    <div class="fs-what"><span class="code">${esc(j.from)} → ${esc(j.to)}</span> · ${esc(j.airlines.join(", "))} · <span class="duration">${esc(duration(j.minutes))}</span> · <span class="${j.stops ? "" : "low"}">${esc(stopsText(j.stops) + via)}</span></div>`;
}
/** A flight from the cache, which has a day, airports, an airline and stops, but no times. */
function cachedRow(day: string, from: string, to: string, airline: string, stops: number): string {
  const what = [airline || "", stops >= 0 ? stopsText(stops) : ""].filter(Boolean);
  const unknown = !airline || stops < 0 ? (what.length ? " · times not known" : "airline and times not known") : " · times not known";
  return `<div class="fs-when"><span class="fs-day">${esc(dayName(day))}</span></div><div class="fs-what"><span class="code">${esc(from)} → ${esc(to)}</span>${what.length ? ` · ${esc(what.join(" · "))}` : ""}<span class="muted">${esc(unknown)}</span></div>`;
}
const flight = (title: string, body: string, attrs = "") => `<div class="fs-flight"${attrs}><div class="fs-label">${esc(title)}</div>${body}</div>`;

/** The cached trip's two flights (2 tickets: each ticket's own airports and airline). */
function cachedFlights(f: Fare): string {
  const pieces = f.trip?.kind === "two-one-ways" ? f.trip.pieces : null;
  if (pieces && pieces.length >= 2) {
    const [a, b] = pieces;
    return flight("Flight out", cachedRow(a.depart, a.originAirport, a.destAirport, a.airline, a.stops)) + flight("Flight home", cachedRow(b.depart, b.originAirport, b.destAirport, b.airline, b.stops));
  }
  const out = flight("Flight out", cachedRow(f.depart, f.originAirport, f.destAirport, f.airline, f.stops));
  return f.return && !f.oneWay ? out + flight("Flight home", cachedRow(f.return, f.destAirport, f.originAirport, f.airline, f.stops)) : out;
}

/** Only when true (A2 4.6): `Home to IAD, not DCA`, `Change airports in London`, `2 tickets, booked separately`, `Rare find · check live`. */
export function flagsOf(f: Fare, rare: boolean, liveConfirmed = false): string[] {
  const out: string[] = [];
  const pieces = f.trip?.kind === "two-one-ways" ? f.trip.pieces : null;
  if (pieces && pieces.length >= 2) {
    out.push("2 tickets, booked separately");
    const home = pieces[1].destAirport, left = pieces[0].originAirport;
    if (home && left && home !== left) out.push(`Home to ${home}, not ${left}`);
  }
  for (const dir of f.changes ?? []) for (const [a, b] of dir) out.push(`Change airports: ${a} to ${b}`);
  if (rare) out.push(liveConfirmed ? "Rare find" : "Rare find · check live");
  return out;
}

export interface SheetModel {
  /** the cached trip, only if it may be shown (seen within 7 days) */
  fare: Fare | null;
  /** the trip to check live: the shown fare's, or an older one's when its price is hidden */
  trip: SheetTrip | null;
  /** why there's no price: a hidden old one, never seen, or no way home */
  why: "old" | "never" | "no-way-home" | null;
  rare: boolean;
  now: number;
}

/** The parts of the sheet that change with a live check: price, the line under it, the main button. */
export function liveParts(m: SheetModel): { price: string; line: string; button: string; flights: string; status: string; other: string; google: string | null } {
  const f = m.fare;
  const adults = ctx?.checker.adults() ?? 1;
  const each = (p: number) => `${formatPrice(p)}${adults > 1 ? " each" : ""}`; // C35: cached prices are per person
  const cachedPrice = f ? `<span class="price">${esc(each(f.price))}</span>` : "";
  const cachedLine = f ? ageHtml(f, m.now) : m.why === "old" ? "No price seen in 7 days" : m.why === "no-way-home" ? "No flight home seen" : "No price seen yet";
  const google = f ? googleFlightsLink(f) : null;
  const flights = f ? cachedFlights(f) : "";
  const two = f?.trip?.kind === "two-one-ways";
  const btn = (label: string, action = "check-live", on = true, extra = "") =>
    `<button type="button" class="fs-main" data-action="${action}"${on ? "" : " disabled aria-disabled=\"true\""}${extra}>${esc(label)}</button>`;
  const link = (href: string | null, label: string) => (href ? `<a class="fs-main" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : btn(label, "noop", false));
  const left = ctx?.checker.left;
  const leftNote = left && left.left != null && left.left <= 5 ? `<div class="fs-left">${esc(leftText(left.left, left.nextAt, m.now))}</div>` : "";
  const base = { price: cachedPrice, line: cachedLine, flights, status: "", other: "", google };
  if (!m.trip || !ctx) return { ...base, button: "" };
  const req = requestFor(m.trip);
  const st: LiveState | null = ctx.checker.state(req);
  const offline = !ctx.online();
  if (offline && (!st || st.kind !== "answer"))
    return { ...base, line: f ? `Offline · seen ${daysAgoText(f, m.now)}` : "You're offline, and no price is saved for this trip", button: btn("Check live", "check-live", false) };
  const checkLabel = two ? "Check live · 2 searches" : "Check live";
  if (!st) return { ...base, button: btn(checkLabel) + leftNote };
  switch (st.kind) {
    case "checking":
      return { ...base, status: `<div class="fs-status checking" role="status"><span class="shimmer">Checking live…</span><button type="button" class="link small fs-hide" data-action="live-hide">Hide</button></div>`, button: btn("Checking…", "noop", false) };
    case "signed-out":
      return { ...base, status: `<div class="fs-status">Sign in to check live</div>`, button: btn("Sign in", "sign-in") };
    case "offline":
      return { ...base, line: f ? `Offline · seen ${daysAgoText(f, m.now)}` : base.line, button: btn("Check live", "check-live", false) };
    case "failed":
      return { ...base, status: `<div class="fs-status">${f ? `Couldn't check. Price is from ${esc(daysAgoText(f, m.now))}` : "Couldn't check"}</div>`, button: btn("Try again") };
  }
  const a = st.answer;
  if (st.status === "off") return { ...base, status: `<div class="fs-status">Live checks aren't set up</div>`, button: link(google, "Open Google Flights") };
  if (st.status === "denied") return { ...base, status: `<div class="fs-status">Enter your passcode to check live</div>`, button: btn("Enter passcode", "open-layers") };
  if (st.status === "limit") {
    const t = leftText(0, a.nextAt ?? null, m.now);
    return { ...base, status: `<div class="fs-status">${esc(t.replace("No live checks left", "No live checks left") || "No live checks left today")}</div>`, button: link(google, "Open Google Flights") };
  }
  const at = a.checkedAt ?? new Date(st.at).toISOString();
  if (st.status === "none" || !cheapest(a)) {
    return { ...base, price: "", line: `No flights found · ${esc(ageClock(at, m.now))}`, flights: "", button: btn("Change dates", "pick-dates"), google: a.google ?? google };
  }
  return liveAnswerParts(m, req, a, at, f, adults, btn, link);
}

const ageClock = (iso: string, now: number) => {
  const html = ageHtml({ seenAt: iso }, now, iso);
  return html.replace(/<[^>]+>/g, "").replace(/^Live · /, "").replace(/^Cached · /, "");
};

function liveAnswerParts(
  m: SheetModel,
  req: LiveRequest,
  a: LiveAnswer,
  at: string,
  f: Fare | null,
  adults: number,
  btn: (label: string, action?: string, on?: boolean, extra?: string) => string,
  link: (href: string | null, label: string) => string,
) {
  const c = ctx!;
  const outs = (a.flights ?? []).filter((x) => x.price > 0).sort((x, y) => x.price - y.price);
  const roundTrip = !!req.back;
  const pick = Math.min(c.pickedOut.get(liveKey(req)) ?? 0, outs.length - 1);
  const chosen = outs[pick];
  const total = (p: number) => (adults > 1 ? `${formatPrice(p)} for ${adults === 2 ? "two" : adults}` : formatPrice(p));
  const age = ageHtml(f ?? {}, m.now, at);
  const was = f && f.price !== chosen.price && !roundTrip ? ` · was ${formatPrice(f.price)}` : "";
  const google = a.google ?? (f ? googleFlightsLink(f) : null);
  const otherOut = outs.length > 1 ? `<div class="caption">Other flights</div><ol class="fs-others">${outs.map((x, i) => `<li><button type="button" class="fs-other${i === pick ? " on" : ""}" data-action="live-pick-out" data-i="${i}">${legRow(x.legs)}<span class="price">${esc(roundTrip ? `from ${formatPrice(x.price)}` : formatPrice(x.price))}</span></button></li>`).join("")}</ol>` : "";
  if (!roundTrip)
    return { price: `<span class="price">${esc(total(chosen.price))}</span>`, line: age + esc(was), flights: flight("Flight out", legRow(chosen.legs)), status: "", other: otherOut, google, button: link(google, "Open Google Flights") };
  // A round trip takes two searches: this one priced each flight out with its cheapest way home.
  const homeReq = chosen.next ? returnsRequest(req, chosen.next) : null;
  const hs = homeReq ? c.checker.state(homeReq) : null;
  const outRow = flight("Flight out", legRow(chosen.legs));
  if (!homeReq) return { price: `<span class="price">from ${esc(total(chosen.price))}</span>`, line: `${age} · round trip`, flights: outRow, status: "", other: otherOut, google, button: link(google, "Open Google Flights") };
  if (!hs || hs.kind !== "answer" || hs.status !== "live") {
    const status =
      hs?.kind === "checking" ? `<div class="fs-status checking" role="status"><span class="shimmer">Checking flights home…</span></div>` : hs?.kind === "failed" ? `<div class="fs-status">Couldn't load the flights home</div>` : hs?.kind === "signed-out" ? `<div class="fs-status">Sign in to check live</div>` : "";
    const home = flight("Flight home", `<div class="fs-what muted">Not picked yet</div>`);
    return { price: `<span class="price">from ${esc(total(chosen.price))}</span>`, line: `${age}<span class="muted"> · round trip</span>`, flights: outRow + home, status, other: otherOut, google, button: btn("Pick a flight home", "live-home", hs?.kind !== "checking") };
  }
  const homes = (hs.answer.flights ?? []).filter((x) => x.price > 0).sort((x, y) => x.price - y.price);
  if (!homes.length) return { price: `<span class="price">from ${esc(total(chosen.price))}</span>`, line: `${age} · round trip`, flights: outRow + flight("Flight home", `<div class="fs-what muted">No flights home found</div>`), status: "", other: otherOut, google, button: link(google, "Open Google Flights") };
  const hp = Math.min(c.pickedHome.get(liveKey(homeReq)) ?? 0, homes.length - 1);
  const home = homes[hp];
  const homeAge = ageHtml(f ?? {}, m.now, hs.answer.checkedAt ?? at);
  const otherHome = homes.length > 1 ? `<div class="caption">Other flights home</div><ol class="fs-others">${homes.map((x, i) => `<li><button type="button" class="fs-other${i === hp ? " on" : ""}" data-action="live-pick-home" data-i="${i}">${legRow(x.legs)}<span class="price">${esc(formatPrice(x.price))}</span></button></li>`).join("")}</ol>` : "";
  const moved = f && f.price !== home.price ? ` · was ${formatPrice(f.price)}` : "";
  return {
    price: `<span class="price">${esc(total(home.price))}</span>`, // the full price of this pair, from the second answer
    line: homeAge + esc(moved),
    flights: outRow + flight("Flight home", legRow(home.legs)),
    status: "",
    other: otherHome + otherOut,
    google: hs.answer.google ?? google,
    button: link(hs.answer.google ?? google, "Open Google Flights"),
  };
}

/** The top of the sheet: everything that must fit at `peek` (C93). */
export function fareSheetHtml(m: SheetModel, opts: { name: string; code: string | null; tail?: string }): string {
  const f = m.fare;
  const p = liveParts(m);
  const n = f ? nights(f.depart, f.return) : null;
  const dates = f ? `${formatDateRange(f.depart, f.return)}${n ? ` · ${nightsLabel(n)}` : ""}` : m.trip ? formatDateRange(m.trip.out, m.trip.back) : "";
  const flags = f ? flagsOf(f, m.rare) : [];
  const more = moreMenuHtml(f, p.google);
  return `<section class="fare-sheet" aria-label="Fare">
    <div class="fs-head">
      <div class="fs-place"><span class="fs-name">${esc(opts.name)}</span>${opts.code ? ` <span class="code">${esc(opts.code)}</span>` : ""}</div>
      <div class="fs-price">${p.price}</div>
      <button type="button" class="fs-dates" data-action="plan-trip">${esc(dates)}</button>
      <div class="fs-age">${p.line}</div>
    </div>
    ${p.status}
    ${p.flights}
    ${flags.length ? `<div class="fs-flags">${flags.map((x) => `<span class="fs-flag${x.startsWith("Rare") ? " rare" : ""}">${esc(x)}</span>`).join("")}</div>` : ""}
    ${f ? `<div class="fs-bags">${esc(bagsText(f.link))}</div>` : ""}
    <div class="fs-actions">${p.button}${more}</div>
    ${p.other}
    ${opts.tail ?? ""}
  </section>`;
}

/** `⋯`: Google Flights, `Aviasales, any DC airport` (C57, C58). Share and wishlist stay on the card's header. */
export function moreMenuHtml(f: Fare | null, google: string | null): string {
  const av = f ? aviasalesAnyDc(f) : null;
  if (!google && !av) return "";
  const a = (href: string | null, label: string) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : "");
  return `<details class="fs-more"><summary aria-label="More">⋯</summary><div class="fs-menu">${a(google, "Google Flights")}${a(av, "Aviasales, any DC airport")}</div></details>`;
}

/** A fare row elsewhere on a card: its price with its age, or nothing when too old (C16). */
export function fareRowPrice(f: Fare, now: number = Date.now()): string {
  if (!showable(f, now)) return "";
  return `<span class="price">${esc(formatPrice(f.price))}</span>${ageHtml(f, now)}`;
}
