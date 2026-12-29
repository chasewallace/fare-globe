// Formatting helpers. Pure functions (unit-tested in format.test.ts).
import { fareGoogleUrl, segmentsUrl } from "../../src/gflights";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "$1,200". Every price shown is a real observed fare (or the sum of two); nothing is estimated. */
export function formatPrice(price: number | null | undefined): string {
  if (price == null || !Number.isFinite(price)) return "—";
  return "$" + Math.round(price).toLocaleString("en-US");
}

/** "+$84" delta vs a headline. */
export function formatDelta(delta: number): string {
  const r = Math.round(delta);
  return (r >= 0 ? "+$" : "−$") + Math.abs(r).toLocaleString("en-US");
}

function parseDay(d: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (!m) return null;
  return { y: +m[1], m: +m[2] - 1, d: +m[3] };
}

/** "Mar 6" */
export function formatDay(d: string): string {
  const p = parseDay(d);
  return p ? `${MONTHS[p.m]} ${p.d}` : "";
}

/**
 * Date range. Same month: "Mar 6–13" (list) or "Mar 6 – 13" (card, spaced).
 * Cross-month: "Jan 30 – Feb 4". One-way: "Mar 6".
 */
export function formatDateRange(depart: string, ret: string | null, spaced = false): string {
  const a = parseDay(depart);
  if (!a) return "";
  if (!ret) return formatDay(depart);
  const b = parseDay(ret);
  if (!b) return formatDay(depart);
  const dash = spaced ? " – " : "–";
  if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m]} ${a.d}${dash}${b.d}`;
  return `${MONTHS[a.m]} ${a.d} – ${MONTHS[b.m]} ${b.d}`;
}

/** Whole nights between two YYYY-MM-DD dates (UTC). */
export function nights(depart: string, ret: string | null): number | null {
  if (!ret) return null;
  const a = Date.parse(depart + "T00:00:00Z");
  const b = Date.parse(ret + "T00:00:00Z");
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.round((b - a) / 86_400_000);
}

export function nightsLabel(n: number | null): string {
  if (n == null) return "";
  return n === 1 ? "1 night" : `${n} nights`;
}

/** Compact age: "just now", "12m ago", "2h ago", "3d ago". */
export function formatAge(asOf: string, now: number = Date.now()): string {
  const t = Date.parse(asOf);
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** "Indicative · as of 2h ago" */
export function asOfText(asOf: string, now: number = Date.now()): string {
  const age = formatAge(asOf, now);
  return age ? `Indicative · as of ${age}` : "Indicative";
}

/** "seen today" / "seen 1 day ago" / "seen 9 days ago" */
export function seenText(seenDaysAgo: number | null | undefined): string {
  if (seenDaysAgo == null || !Number.isFinite(seenDaysAgo) || seenDaysAgo < 0) return "";
  const n = Math.floor(seenDaysAgo);
  if (n === 0) return "seen today";
  return n === 1 ? "seen 1 day ago" : `seen ${n} days ago`;
}

/**
 * Spec §8 (Dec 13): old fares are never greyed, dimmed or hidden. Age only changes the age text:
 * under 24h the line reads "as of 2h ago"; from 24h on it reads "Seen N days ago" in a slightly
 * muted tag. The price, pill and map color never change with age.
 */
export function isSeenOld(seenDaysAgo: number | null | undefined): boolean {
  return typeof seenDaysAgo === "number" && Number.isFinite(seenDaysAgo) && seenDaysAgo >= 1;
}

/** "Seen 3 days ago" (capitalised tag form). */
export function seenTag(seenDaysAgo: number): string {
  const n = Math.floor(seenDaysAgo);
  return n === 1 ? "Seen 1 day ago" : `Seen ${n} days ago`;
}

/** "Fetched 2:14 PM ET" for the tap-to-reveal absolute time. */
export function fetchedText(asOf: string): string {
  const t = new Date(asOf);
  if (Number.isNaN(t.getTime())) return "";
  const time = t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const day = t.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  return `Fetched ${day}, ${time} ET`;
}

/** "YYYY-MM" for a Date (UTC). */
export function ym(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Add n months to "YYYY-MM". */
export function addMonths(yyyymm: string, n: number): string {
  const [y, m] = yyyymm.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

/** "Mar 2027", or "Mar – May 2027" / "Nov 2027 – Feb 2028" for a range. */
export function formatMonthRange(from: string, to: string): string {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  if (from === to) return `${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty) return `${MONTHS[fm - 1]} – ${MONTHS[tm - 1]} ${ty}`;
  return `${MONTHS[fm - 1]} ${fy} – ${MONTHS[tm - 1]} ${ty}`;
}

export const monthShort = (m: number) => MONTHS[m];
export const monthLong = (m: number) => MONTHS_LONG[m];

/** "1,140 km" */
export function formatKm(km: number): string {
  return `${Math.round(km).toLocaleString("en-US")} km`;
}

/** "10.4 million", "372,000", "1.4 billion" */
export function formatPopulation(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1e9) return `${trim(n / 1e9)} billion`;
  if (n >= 1e6) return `${trim(n / 1e6)} million`;
  return Math.round(n).toLocaleString("en-US");
}
function trim(x: number): string {
  return (Math.round(x * 10) / 10).toString();
}

export function joinLanguages(l: string | string[] | null | undefined): string {
  if (!l) return "—";
  return Array.isArray(l) ? l.join(", ") : l;
}

/** Best months as text, e.g. [2,3,4,8,9] -> "Mar–May · Sep–Oct" (0-based months). */
export function bestMonthsText(months: number[]): string {
  const set = [...new Set(months)].filter((m) => m >= 0 && m < 12).sort((a, b) => a - b);
  if (!set.length) return "";
  const runs: [number, number][] = [];
  for (const m of set) {
    const last = runs[runs.length - 1];
    if (last && m === last[1] + 1) last[1] = m;
    else runs.push([m, m]);
  }
  // join a run that wraps Dec -> Jan
  if (runs.length > 1 && runs[0][0] === 0 && runs[runs.length - 1][1] === 11) {
    const first = runs.shift()!;
    runs[runs.length - 1][1] = first[1] + 12;
  }
  return runs
    .map(([a, b]) => (a === b ? MONTHS[a % 12] : `${MONTHS[a % 12]}–${MONTHS[b % 12]}`))
    .join(" · ");
}

const GF = /^https:\/\/www\.google\.com\/travel\/flights/;

/**
 * Google Flights for a fare (C59). The export's own `trip.googleFlightsUrl` wins when it is Google's; otherwise the
 * one builder in src/gflights.ts writes Google's `?tfs=` link with the airports the ticket really flies (the old
 * `?q=` link searched the wrong airports on 440 of 998 round trips). `?q=` is only the builder's own fallback.
 */
export function googleFlightsLink(f: {
  originAirport: string;
  destAirport: string;
  depart: string;
  return: string | null;
  link?: string | null;
  trip?: { googleFlightsUrl?: string };
}): string {
  const u = f.trip?.googleFlightsUrl;
  return u && GF.test(u) ? u : fareGoogleUrl(f);
}

/** Google Flights multi-city search for a ticket made of several one-way legs. */
export function googleFlightsMultiCity(legs: { originAirport: string; destAirport: string; depart: string }[]): string {
  return segmentsUrl(legs.map((l) => ({ from: l.originAirport, to: l.destAirport, date: l.depart })));
}

/**
 * Which site the primary "Check live" button opens (docs/antipode-v1.md). Aviasales carries the exact
 * fare the backend saw; Google Flights is the "Compare" button. If Aviasales links misbehave on iOS,
 * flip this to "google" and Google Flights becomes the only button.
 */
export const CHECK_LIVE_PRIMARY: "aviasales" | "google" = "aviasales";

/** Aviasales link for a fare's `link` path. Only a plain site-relative path is accepted. */
export function aviasalesUrl(link: string | undefined): string | null {
  if (!link || !link.startsWith("/") || link.startsWith("//") || /[\s\\]/.test(link)) return null;
  return "https://www.aviasales.com" + link;
}

export interface CheckLinks {
  check: string; // primary "Check live"
  compare: string | null; // secondary "Compare"
}

/**
 * "Check live" (Aviasales when the fare has a link) and "Compare" (Google Flights, same route and dates).
 * A "2 tickets" trip has no single Aviasales link: its Google Flights multi-city search is the check.
 */
export function checkLinks(
  f: Parameters<typeof googleFlightsLink>[0] & { link?: string; trip?: { googleFlightsUrl?: string } },
): CheckLinks {
  const tripUrl = f.trip?.googleFlightsUrl;
  const gf = tripUrl && GF.test(tripUrl) ? tripUrl : googleFlightsLink(f);
  const av = CHECK_LIVE_PRIMARY === "aviasales" ? aviasalesUrl(f.link) : null;
  return av ? { check: av, compare: gf } : { check: gf, compare: null };
}

/** Primary "Check live" URL for one fare. */
export function checkLiveUrl(f: Parameters<typeof checkLinks>[0]): string {
  return checkLinks(f).check;
}

/**
 * "Check live" for a trip option. A single round-trip ticket gets the plain route search; anything
 * made of several tickets gets a multi-city search. The backend's googleFlightsUrl wins when it is a
 * Google Flights URL.
 */
export function optionCheckLiveUrl(o: {
  structure: string;
  googleFlightsUrl?: string;
  legs: { originAirport: string; destAirport: string; depart: string; return: string | null }[];
}): string | null {
  if (o.googleFlightsUrl && GF.test(o.googleFlightsUrl)) return o.googleFlightsUrl;
  if (!o.legs.length) return null;
  if (o.legs.length === 1) return googleFlightsLink(o.legs[0]);
  return googleFlightsMultiCity(o.legs);
}

/**
 * Provenance line (docs/antipode-v1.md): market, seller, "round trip" or "2 tickets", and "only fare seen".
 * The age is on its own line next to it; this line never says "verified".
 */
export function provenanceText(f: { market?: string; gate?: string; trip?: { kind: string }; onlyFareSeen?: boolean }): string {
  const parts: string[] = [];
  if (f.market) parts.push(`${f.market.toUpperCase()} market`);
  if (f.gate) parts.push(`via ${f.gate}`);
  parts.push(f.trip?.kind === "two-one-ways" ? "2 tickets" : "round trip");
  if (f.onlyFareSeen) parts.push("only fare seen");
  return parts.join(" · ");
}
