// Every outbound link shape in one place (unverified on a real device as of Dec 13, 2026).
//   Check live: Aviasales. The backend's link path (Travelpayouts prices_for_dates `link`, sent as
//     fare.deepLink or fare.link) prefixed with https://www.aviasales.com; otherwise a built search:
//     https://www.aviasales.com/search/{ORIG}{DDMM}{DEST}{DDMM}1, without the return part for one-ways.
//   Compare: Google Flights, https://www.google.com/travel/flights?q= + URL-encoded
//     "Flights from {ORIG} to {DEST} on {YYYY-MM-DD} through {YYYY-MM-DD}" ("through ..." left off one-ways).
//   Multi-city: no reliable deep link, so the Google Flights search page opens and the legs show as text.

export const AVIASALES = "https://www.aviasales.com";
export const GOOGLE_FLIGHTS = "https://www.google.com/travel/flights";

/**
 * Which site the primary "Check live" button opens (docs/antipode-v1.md). If Aviasales links misbehave on
 * iOS, flip this to "google" and Google Flights becomes the only button.
 */
export const CHECK_LIVE_PRIMARY: "aviasales" | "google" = "aviasales";

export interface LinkFare {
  originAirport: string;
  destAirport: string;
  depart: string; // YYYY-MM-DD
  return: string | null;
  deepLink?: string;
  link?: string;
}

const IATA = /^[A-Z]{3}$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ddmm = (d: string) => {
  const m = ISO_DATE.exec(d);
  return m ? m[3] + m[2] : null;
};

/** A backend link path on aviasales.com. Only a plain site-relative path is accepted. */
export function aviasalesUrl(path: string | undefined): string | null {
  if (!path || !path.startsWith("/") || path.startsWith("//") || /[\s\\]/.test(path)) return null;
  return AVIASALES + path;
}

/** Built Aviasales search: /search/{ORIG}{DDMM}{DEST}{DDMM}1 (one adult); one-ways have no return part. */
export function aviasalesSearch(f: LinkFare): string | null {
  const o = f.originAirport?.toUpperCase();
  const d = f.destAirport?.toUpperCase();
  const out = ddmm(f.depart);
  if (!IATA.test(o) || !IATA.test(d) || !out) return null;
  const back = f.return ? ddmm(f.return) : "";
  if (back === null) return null;
  return `${AVIASALES}/search/${o}${out}${d}${back}1`;
}

/** Check live on Aviasales: the backend's path first, else the built search. */
export function aviasalesFor(f: LinkFare): string | null {
  return aviasalesUrl(f.deepLink) ?? aviasalesUrl(f.link) ?? aviasalesSearch(f);
}

/** Google Flights search for the same route and dates. */
export function googleFlightsLink(f: Pick<LinkFare, "originAirport" | "destAirport" | "depart" | "return">): string {
  const q = `Flights from ${f.originAirport} to ${f.destAirport} on ${f.depart}${f.return ? ` through ${f.return}` : ""}`;
  return `${GOOGLE_FLIGHTS}?q=${encodeURIComponent(q)}`;
}

export interface CheckLinks {
  check: string; // primary "Check live"
  compare: string | null; // secondary "Compare"
}

/** "Check live" (Aviasales) and "Compare" (Google Flights, same route and dates). */
export function checkLinks(f: LinkFare): CheckLinks {
  const gf = googleFlightsLink(f);
  const av = CHECK_LIVE_PRIMARY === "aviasales" ? aviasalesFor(f) : null;
  return av ? { check: av, compare: gf } : { check: gf, compare: null };
}

export function checkLiveUrl(f: LinkFare): string {
  return checkLinks(f).check;
}

export interface LegText {
  originAirport: string;
  destAirport: string;
  depart: string;
}

/** Multi-city legs as text, shown beside the plain Google Flights link: "IAD → LIS Mar 4 · MAD → IAD Mar 18". */
export function legsText(legs: LegText[], fmtDate: (d: string) => string): string {
  return legs.map((l) => `${l.originAirport} → ${l.destAirport}${l.depart ? ` ${fmtDate(l.depart)}` : ""}`).join(" · ");
}

const GF = /^https:\/\/www\.google\.com\/travel\/flights(\?|$)/;

/**
 * "Check live" for a trip option: one ticket gets the route search; several tickets get the Google Flights
 * search page with the legs shown as text (`multiCity: true`). A backend googleFlightsUrl wins when it is a
 * Google Flights URL.
 */
export function optionLink(o: {
  structure?: string;
  googleFlightsUrl?: string;
  legs: (LegText & { return: string | null })[];
}): { url: string; multiCity: boolean } | null {
  if (o.googleFlightsUrl && GF.test(o.googleFlightsUrl)) return { url: o.googleFlightsUrl, multiCity: o.legs.length > 1 };
  if (!o.legs.length) return null;
  if (o.legs.length === 1) return { url: googleFlightsLink(o.legs[0]), multiCity: false };
  return { url: GOOGLE_FLIGHTS, multiCity: true };
}

export function optionCheckLiveUrl(o: Parameters<typeof optionLink>[0]): string | null {
  return optionLink(o)?.url ?? null;
}
