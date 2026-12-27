// One Google Flights link builder (Audit 1, 4.2 and 4.3; Audit 4 C59, C60). It writes the `?tfs=` format Google
// itself uses, with the airports the ticket really flies: a round trip that comes home to another airport, or
// leaves from another one than it landed at, goes out as multi-city with its own four airports (the old `?q=`
// round trip searched the outbound pair in reverse on 440 of 998 round trips). `googleFlightsLink` (the `?q=`
// form) stays as the fallback for anything the builder can't write. After a live check, the app uses SerpApi's
// own `google_flights_url` instead. Owned by Data; light on purpose so the phone can import it.
import { linkCarrier, parseItinerary } from "./itinerary";

type GLeg = { from: string[]; to: string[]; date: string };
export type GKind = "round-trip" | "one-way" | "multi-city";

const varint = (n: number): number[] => (n > 127 ? [(n & 127) | 128, ...varint(Math.floor(n / 128))] : [n]);
const int = (f: number, v: number) => [...varint(f * 8), ...varint(v)];
const bytes = (f: number, b: number[]) => [...varint(f * 8 + 2), ...varint(b.length), ...b];
const text = (f: number, s: string) => bytes(f, [...new TextEncoder().encode(s)]);
const place = (f: number, code: string) => bytes(f, [...int(1, 1), ...text(2, code)]);
const IATA = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Google's own search link for these flights. null when any airport or date isn't one. */
export function googleFlightsUrl(legs: GLeg[], kind: GKind): string | null {
  const ok = (l: GLeg) => DAY.test(l.date) && l.from.length > 0 && l.to.length > 0 && [...l.from, ...l.to].every((c) => IATA.test(c));
  if (!legs.length || !legs.every(ok)) return null;
  const body = [...int(1, 28), ...int(2, 2),
    ...legs.flatMap((l) => bytes(3, [...text(2, l.date), ...l.from.flatMap((c) => place(13, c)), ...l.to.flatMap((c) => place(14, c))])),
    ...int(8, 1), ...int(9, 1), ...int(14, 1), ...int(19, kind === "round-trip" ? 1 : kind === "one-way" ? 2 : 3)];
  const tfs = btoa(String.fromCharCode(...body)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `https://www.google.com/travel/flights/search?tfs=${tfs}&hl=en&gl=us&curr=USD`;
}

/** The old free-text link, kept as the fallback (it can only say "from A to B"). */
export function googleFlightsLink(from: string, to: string, depart: string, ret: string | null): string {
  const q = ret ? `Flights from ${from} to ${to} on ${depart} through ${ret}` : `One way flights from ${from} to ${to} on ${depart}`;
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}`;
}

/** Enough of a fare (internal or as the phone gets it) to link it. */
export interface Linkable {
  link?: string | null;
  depart: string;
  return: string | null;
  originAirport: string;
  destAirport: string;
}

/** One ticket: its real airports from the link when it can be read, else the fare's own. */
export function ticketLegs(f: Linkable): GLeg[] {
  const it = parseItinerary(f.link);
  const out = it?.[0], back = it?.[1];
  const legs: GLeg[] = [{ from: [out?.airports[0] ?? f.originAirport], to: [out?.airports.at(-1) ?? f.destAirport], date: f.depart }];
  if (f.return) legs.push({ from: [back?.airports[0] ?? f.destAirport], to: [back?.airports.at(-1) ?? f.originAirport], date: f.return });
  return legs;
}

/** A round trip is "round-trip" only when the way home mirrors the way out; anything else is multi-city. */
export const kindOf = (legs: GLeg[]): GKind =>
  legs.length === 1 ? "one-way" : legs.length === 2 && legs[1].from[0] === legs[0].to[0] && legs[1].to[0] === legs[0].from[0] ? "round-trip" : "multi-city";

/** Google Flights for one fare, or the fallback link when the builder can't write it. */
export function fareGoogleUrl(f: Linkable): string {
  const legs = ticketLegs(f);
  return googleFlightsUrl(legs, kindOf(legs)) ?? googleFlightsLink(legs[0].from[0], legs[0].to[0], f.depart, f.return);
}

/** Google Flights for a whole trip made of several tickets (2 tickets: out on one, home on the other). */
export function tripGoogleUrl(tickets: Linkable[]): string {
  if (tickets.length === 1) return fareGoogleUrl(tickets[0]);
  const legs = tickets.flatMap(ticketLegs);
  return googleFlightsUrl(legs, "multi-city")
    ?? `https://www.google.com/travel/flights?q=${encodeURIComponent(`Multi-city flights ${legs.map((l) => `${l.from[0]} to ${l.to[0]} on ${l.date}`).join(", ")}`)}`;
}

export const MIXED_AIRLINES = "Mixed airlines";
/** C60: the card names an airline only when the link was sold under the same one. */
export const isMixedAirline = (airline: string, link: string | null | undefined) => {
  const c = linkCarrier(link);
  return !!c && !!airline && c !== airline;
};
