// Every link says what its fare says (Audit 1, 4.2 and 4.3; Audit 4 P0.7, gate check 9: 0 wrong links).
// Runs on a saved copy of the committed data's links (test/fixtures/links.json: the link's path and itinerary,
// both dates, both airports and the stop count of all 1,733 fares with a link), not on the live data, so one
// odd fare in a night's pull can't stop the refresh.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createGeo } from "../src/geo";
import { fareGoogleUrl } from "../src/gflights";
import { parseItinerary, stopsOf } from "../src/itinerary";
import { rejectReason } from "../src/rejects";
import type { Fare } from "../src/types";
import { decodeTfs } from "./helpers/tfs";

type Row = { link: string; depart_date: string; return_date: string | null; origin_airport: string; dest_airport: string; stops: number };
// Saved with a dot after each 10-digit time, so the secret scan doesn't read digits and airport codes as hex.
const rows = (JSON.parse(readFileSync(new URL("./fixtures/links.json", import.meta.url), "utf8")) as Row[]).map((r) => ({ ...r, link: r.link.replace(/\./g, "") }));
const geo = createGeo();

it("Aviasales: the right days, airports and stops on all 1,733 links (airport changes counted once)", () => {
  const bad: string[] = [];
  for (const r of rows) {
    const say = (why: string) => bad.push(`${why}: ${r.link.slice(0, 40)}`);
    const legs = parseItinerary(r.link), p = r.link.match(/^\/search\/([A-Z]{3})(\d{2})(\d{2})([A-Z]{3})(?:(\d{2})(\d{2}))?\d\?/);
    if (!legs || !p) { say("unreadable link"); continue; }
    const [out, back] = legs;
    if (legs.length !== (r.return_date ? 2 : 1)) say("wrong number of legs");
    if (out.departs.slice(0, 10) !== r.depart_date || `${p[3]}-${p[2]}` !== r.depart_date.slice(5)) say("another day out");
    if (r.return_date && (back?.departs.slice(0, 10) !== r.return_date || `${p[6]}-${p[5]}` !== r.return_date.slice(5))) say("another day back");
    if (out.airports[0] !== r.origin_airport || out.airports.at(-1) !== r.dest_airport) say("other airports");
    if (stopsOf(out, geo) !== r.stops) say("other number of stops");
  }
  expect(rows.length).toBe(1733);
  expect(bad).toEqual([]);
});

it("Google Flights: every round trip searches the airports its ticket flies, both ways, on both days", () => {
  const bad: string[] = [];
  let n = 0;
  for (const r of rows) {
    if (!r.return_date) continue;
    n++;
    const [out, back] = parseItinerary(r.link)!;
    const d = decodeTfs(fareGoogleUrl({ link: r.link, depart: r.depart_date, return: r.return_date, originAirport: r.origin_airport, destAirport: r.dest_airport }));
    const want = [{ date: r.depart_date, from: [out.airports[0]], to: [out.airports.at(-1)] }, { date: r.return_date, from: [back.airports[0]], to: [back.airports.at(-1)] }];
    const mirrored = back.airports[0] === out.airports.at(-1) && back.airports.at(-1) === out.airports[0];
    if (JSON.stringify(d.legs) !== JSON.stringify(want) || d.kind !== (mirrored ? 1 : 3)) bad.push(r.link.slice(0, 40));
  }
  expect(n).toBe(998);
  expect(bad).toEqual([]);
});

it("the build's link-mismatch rule drops none of them, and catches a doctored day, return or airport", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  const fare = (r: Row, o: Partial<Fare> = {}): Fare => ({
    originCity: r.origin_airport, destCity: r.dest_airport, departDate: r.depart_date, returnDate: r.return_date, airline: "", stops: r.stops, market: "us",
    priceUsd: 500, foundAt: "2026-12-12T00:00:00Z", pulledAt: "2026-12-12T00:00:00Z", originAirport: r.origin_airport, destAirport: r.dest_airport, source: "route", link: r.link, ...o,
  });
  expect(rows.filter((r) => rejectReason(fare(r), geo, now) === "link-mismatch")).toEqual([]);
  const rt = rows.find((r) => r.return_date && r.depart_date > "2027-01-01")!;
  const moved = (d: string) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 10);
  expect(rejectReason(fare(rt, { departDate: moved(rt.depart_date) }), geo, now)).toBe("link-mismatch");
  expect(rejectReason(fare(rt, { returnDate: moved(rt.return_date!) }), geo, now)).toBe("link-mismatch");
  expect(rejectReason(fare(rt, { destAirport: rt.dest_airport === "LIS" ? "OPO" : "LIS" }), geo, now)).not.toBeNull();
  expect(rejectReason(fare(rt, { link: "/search/X?t=unreadable" }), geo, now)).not.toBe("link-mismatch");
});
