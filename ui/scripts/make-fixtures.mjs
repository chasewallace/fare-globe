// Builds the sample-data fixtures in ui/fixtures/ (committed). Every file is a valid response
// for one endpoint in docs/api-contract.md, so `?fixtures=1` exercises the same code paths as
// the real API. Prices, dates and facts here are invented sample values, not real fares.
// Every price is a complete trip from DC back to DC (a round-trip ticket, or "2 tickets": a one-way out
// and a one-way home); nothing is an estimate, and there are no combos or stitched trips.
//   node ui/scripts/make-fixtures.mjs
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const outDir = join(root, "ui", "fixtures");
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (f.endsWith(".json")) unlinkSync(join(outDir, f));

const geo = JSON.parse(readFileSync(join(root, "data", "geo.json"), "utf8"));
const iso = JSON.parse(readFileSync(join(root, "ui", "data", "iso-3166.json"), "utf8")).countries;
const AS_OF = "2026-12-13T12:00:00Z";

// Deterministic PRNG
let seed = 20261213;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const NICE = { "Bogota": "Bogotá", "Sao Paulo": "São Paulo", "Tel Aviv Yafo": "Tel Aviv", "Port Of Spain": "Port of Spain",
  "Dar Es Salaam": "Dar es Salaam", "Asuncion": "Asunción", "Cordoba": "Córdoba", "Iguazu": "Iguazú", "Male": "Malé",
  "Florianopolis": "Florianópolis", "San Jose Del Cabo": "Los Cabos", "Curacao": "Willemstad" };
function place(airport) {
  const p = geo.places[airport];
  if (!p) throw new Error("unknown airport " + airport);
  const city = p[0];
  const name = (geo.places[city] ?? p)[4];
  return { city, cc: p[1], name: NICE[name] ?? name };
}
const pad = (n) => String(n).padStart(2, "0");
function addDays(d, n) {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
function gf(q) {
  return "https://www.google.com/travel/flights?q=" + encodeURIComponent(q);
}

const GATES = ["Kiwi.com", "Trip.com", "Expedia", "Priceline", "Mytrip", "airline site"];

function fare(dest, price, depart, nightsOrNull, o = {}) {
  const p = place(dest);
  const origin = o.origin ?? "IAD";
  const ret = nightsOrNull == null ? null : addDays(depart, nightsOrNull);
  const f = {
    price,
    depart,
    return: ret,
    oneWay: ret == null,
    originAirport: origin,
    destAirport: dest,
    destCity: p.city,
    destCityName: p.name,
    countryCode: p.cc,
    airline: o.airline ?? "UA",
    stops: o.stops ?? 1,
    market: "us",
    seenDaysAgo: o.seen ?? 1,
    stale: (o.seen ?? 1) > 7,
  };
  for (const k of ["layovers", "pctBelowUsual", "deepLink", "rareFind", "verified", "options", "unusual", "onlyFareSeen"])
    if (o[k] !== undefined) f[k] = o[k];
  // Sample Aviasales path and seller (invented values in the shape the backend sends).
  const ddmm = (d) => d.slice(8, 10) + d.slice(5, 7);
  f.link = `/search/${origin}${ddmm(depart)}${dest}${ret ? ddmm(ret) : ""}1`;
  f.gate = GATES[(dest.charCodeAt(0) + dest.charCodeAt(2)) % GATES.length];
  if (ret) f.trip = { kind: "round-trip", pieces: [structuredClone(f)], googleFlightsUrl: gf(`Flights from ${origin} to ${dest} on ${depart} through ${ret}`) };
  return f;
}
// One-way leg between any two airports (a piece of a "2 tickets" trip).
function leg(from, to, price, depart, o = {}) {
  const f = fare(to, price, depart, null, o);
  f.originAirport = from;
  return f;
}

// ---- Country headline fares (cheapest over the 12-month window) ----
// [dest airport, price, depart, nights, origin, airline, stops, extra]
const H = [
  ["YYZ", 97, "2027-01-09", 5, "IAD", "AC", 0, { seen: 0 }],
  ["PUJ", 148, "2027-01-23", 7, "BWI", "B6", 0, { seen: 1 }],
  ["MEX", 231, "2027-02-06", 6, "DCA", "AM", 0, { seen: 2 }],
  ["BOG", 264, "2027-02-13", 7, "IAD", "AV", 0, { seen: 1 }],
  ["KEF", 289, "2027-03-06", 7, "IAD", "FI", 0, { seen: 0, pctBelowUsual: 34 }],
  ["LHR", 378, "2027-02-20", 7, "IAD", "BA", 0, { seen: 3 }],
  ["LIS", 412, "2027-03-06", 7, "IAD", "TP", 0, { seen: 0 }],
  ["MAD", 455, "2027-02-02", 9, "IAD", "IB", 0, { seen: 4 }],
  ["CDG", 498, "2027-01-28", 7, "IAD", "AF", 0, { seen: 2 }],
  ["FRA", 512, "2027-02-11", 8, "IAD", "FI", 1, { seen: 5, layovers: [{ airport: "KEF", city: "Reykjavik", hours: 30 }] }],
  ["FCO", 540, "2027-03-02", 8, "IAD", "ITA", 0, { seen: 1 }],
  ["DUB", 401, "2027-01-17", 6, "IAD", "EI", 0, { seen: 9 }],
  ["AMS", 520, "2027-02-24", 7, "IAD", "KL", 0, { seen: 3 }],
  ["BRU", 563, "2027-03-11", 6, "IAD", "UA", 0, { seen: 2 }],
  ["ZRH", 618, "2027-02-08", 7, "IAD", "LX", 0, { seen: 1 }],
  ["VIE", 607, "2027-04-14", 8, "IAD", "OS", 0, { seen: 6 }],
  ["ATH", 642, "2027-04-20", 10, "IAD", "UA", 1, { seen: 2 }],
  ["IST", 598, "2027-03-18", 9, "IAD", "TK", 0, { seen: 1 }],
  ["CMN", 690, "2027-03-01", 10, "IAD", "TP", 1, { seen: 2, layovers: [{ airport: "LIS", city: "Lisbon", hours: 50 }] }],
  ["CAI", 812, "2027-02-15", 9, "IAD", "MS", 0, { seen: 4 }],
  ["DXB", 902, "2027-01-20", 9, "IAD", "EK", 0, { seen: 2 }],
  ["DOH", 945, "2027-02-03", 8, "IAD", "QR", 0, { seen: 11 }],
  ["DEL", 988, "2027-02-17", 14, "IAD", "TK", 1, { seen: 3, layovers: [{ airport: "IST", city: "Istanbul", hours: 14 }] }],
  ["HND", 680, "2027-01-26", 10, "IAD", "NH", 0, { seen: 0, rareFind: true, verified: false }],
  ["ICN", 940, "2027-03-09", 10, "IAD", "KE", 0, { seen: 2 }],
  ["PEK", 1050, "2027-04-05", 12, "IAD", "UA", 1, { seen: 8 }],
  ["BKK", 1120, "2027-02-10", 14, "IAD", "QR", 1, { seen: 2 }],
  ["SGN", 1180, "2027-02-22", 14, "IAD", "EK", 1, { seen: 3 }],
  ["SIN", 1240, "2027-03-14", 10, "IAD", "SQ", 1, { seen: 1 }],
  ["MNL", 1199, "2027-01-31", 12, "IAD", "PR", 1, { seen: 15 }],
  ["CGK", 1380, "2027-04-12", 14, "IAD", "QR", 1, { seen: 4 }],
  ["MEL", 1144, "2027-03-04", 14, "IAD", "UA", 1, { seen: 2 }],
  ["AKL", 1095, "2027-05-11", 14, "IAD", "NZ", 1, { seen: 0, rareFind: true, verified: true }],
  ["GRU", 720, "2027-03-03", 10, "IAD", "LA", 1, { seen: 2 }],
  ["EZE", 780, "2027-03-06", 11, "IAD", "AR", 1, { seen: 3 }],
  ["SCL", 760, "2027-03-10", 10, "IAD", "LA", 1, { seen: 2 }],
  ["LIM", 498, "2027-02-18", 8, "IAD", "LA", 0, { seen: 1 }],
  ["UIO", 470, "2027-02-09", 8, "IAD", "UA", 1, { seen: 5 }],
  ["MVD", 845, "2027-03-12", 10, "IAD", "UA", 1, { seen: 3 }],
  ["PTY", 311, "2027-01-30", 6, "IAD", "CM", 0, { seen: 1 }],
  ["SJO", 298, "2027-02-04", 7, "DCA", "UA", 1, { seen: 2 }],
  ["GUA", 342, "2027-03-05", 7, "IAD", "UA", 1, { seen: 3 }],
  ["SAL", 322, "2027-02-12", 6, "IAD", "AV", 0, { seen: 1 }],
  ["TGU", 365, "2027-04-02", 6, "IAD", "UA", 1, { seen: 8 }],
  ["MGA", 388, "2027-03-20", 7, "IAD", "AA", 1, { seen: 4 }],
  ["BZE", 402, "2027-02-27", 6, "IAD", "UA", 1, { seen: 2 }],
  ["MBJ", 236, "2027-01-15", 5, "BWI", "WN", 0, { seen: 1 }],
  ["NAS", 199, "2027-01-11", 4, "DCA", "AA", 1, { seen: 2 }],
  ["BGI", 455, "2027-02-14", 7, "IAD", "UA", 1, { seen: 3 }],
  ["POS", 498, "2027-03-03", 7, "IAD", "UA", 1, { seen: 6 }],
  ["AUA", 310, "2027-01-19", 6, "BWI", "WN", 1, { seen: 1 }],
  ["CUR", 389, "2027-02-21", 6, "IAD", "UA", 1, { seen: 2 }],
  ["GCM", 344, "2027-03-08", 5, "DCA", "AA", 1, { seen: 4 }],
  ["BDA", 288, "2027-04-16", 4, "IAD", "UA", 0, { seen: 2 }],
  ["UVF", 512, "2027-02-06", 7, "IAD", "AA", 1, { seen: 12 }],
  ["ANU", 478, "2027-03-13", 7, "IAD", "AA", 1, { seen: 3 }],
  ["GND", 560, "2027-02-25", 7, "IAD", "AA", 1, { seen: 5 }],
  ["HAV", 371, "2027-01-24", 5, "IAD", "AA", 1, { seen: 2 }],
  ["CPH", 548, "2027-03-21", 7, "IAD", "SK", 0, { seen: 1 }],
  ["ARN", 590, "2027-04-08", 7, "IAD", "FI", 1, { seen: 4 }],
  ["OSL", 575, "2027-03-17", 7, "IAD", "SK", 1, { seen: 3 }],
  ["HEL", 610, "2027-02-19", 7, "IAD", "AY", 1, { seen: 2 }],
  ["WAW", 640, "2027-04-22", 8, "IAD", "LO", 1, { seen: 5 }],
  ["PRG", 655, "2027-03-25", 7, "IAD", "UA", 1, { seen: 2 }],
  ["BUD", 668, "2027-04-01", 7, "IAD", "UA", 1, { seen: 6 }],
  ["DBV", 720, "2027-05-02", 8, "IAD", "UA", 1, { seen: 3 }],
  ["OTP", 760, "2027-04-18", 8, "IAD", "LO", 1, { seen: 4 }],
  ["SOF", 742, "2027-03-29", 8, "IAD", "UA", 1, { seen: 9 }],
  ["BEG", 790, "2027-04-10", 8, "IAD", "TK", 1, { seen: 3 }],
  ["TIA", 812, "2027-05-06", 9, "IAD", "TK", 1, { seen: 2 }],
  ["MLA", 830, "2027-04-27", 8, "IAD", "UA", 1, { seen: 5 }],
  ["LCA", 868, "2027-05-10", 9, "IAD", "UA", 1, { seen: 3 }],
  ["TLL", 702, "2027-04-04", 7, "IAD", "AY", 1, { seen: 4 }],
  ["RIX", 715, "2027-04-11", 7, "IAD", "AY", 1, { seen: 6 }],
  ["VNO", 728, "2027-04-15", 7, "IAD", "LO", 1, { seen: 2 }],
  ["LJU", 776, "2027-05-13", 7, "IAD", "UA", 1, { seen: 7 }],
  ["LUX", 699, "2027-03-23", 6, "IAD", "UA", 1, { seen: 3 }],
  ["DKR", 820, "2027-02-23", 10, "IAD", "HF", 0, { seen: 4 }],
  ["ACC", 910, "2027-03-15", 12, "IAD", "UA", 0, { seen: 2 }],
  ["LOS", 1030, "2027-04-07", 12, "IAD", "UA", 0, { seen: 8 }],
  ["NBO", 1150, "2027-01-29", 12, "IAD", "QR", 1, { seen: 3 }],
  ["ADD", 980, "2027-02-16", 12, "IAD", "ET", 0, { seen: 2 }],
  ["DAR", 1260, "2027-02-28", 14, "IAD", "ET", 1, { seen: 6 }],
  ["JNB", 1190, "2027-03-19", 12, "IAD", "SA", 1, { seen: 3 }],
  ["KGL", 1340, "2027-05-09", 12, "IAD", "QR", 1, { seen: 4 }],
  ["TUN", 870, "2027-04-24", 9, "IAD", "TK", 1, { seen: 5 }],
  ["SID", 690, "2027-03-27", 8, "BWI", "TP", 1, { seen: 3 }],
  ["AMM", 905, "2027-03-04", 9, "IAD", "RJ", 1, { seen: 2 }],
  ["TLV", 940, "2027-04-19", 9, "IAD", "LY", 0, { seen: 4 }],
  ["RUH", 1110, "2027-02-07", 9, "IAD", "SV", 1, { seen: 6 }],
  ["MCT", 1075, "2027-01-27", 10, "IAD", "QR", 1, { seen: 3 }],
  ["BAH", 1160, "2027-03-31", 9, "IAD", "QR", 1, { seen: 10 }],
  ["KWI", 1210, "2027-04-29", 9, "IAD", "QR", 1, { seen: 4 }],
  ["BEY", 1020, "2027-05-05", 9, "IAD", "TK", 1, { seen: 3 }],
  ["KUL", 1140, "2027-02-05", 14, "IAD", "QR", 1, { seen: 2 }],
  ["PNH", 1290, "2027-03-07", 14, "IAD", "EK", 1, { seen: 5 }],
  ["KTM", 1330, "2027-04-03", 14, "IAD", "QR", 1, { seen: 3 }],
  ["CMB", 1280, "2027-02-26", 14, "IAD", "QR", 1, { seen: 7 }],
  ["MLE", 1450, "2027-01-22", 10, "IAD", "EK", 1, { seen: 2 }],
  ["DAC", 1310, "2027-03-16", 14, "IAD", "EK", 1, { seen: 4 }],
  ["TPE", 1020, "2027-02-02", 12, "IAD", "BR", 1, { seen: 3 }],
  ["HKG", 1080, "2027-03-22", 10, "IAD", "CX", 1, { seen: 2 }],
  ["NAN", 1190, "2027-05-15", 10, "IAD", "FJ", 1, { seen: 6 }],
  ["PPT", 1360, "2027-05-20", 10, "IAD", "TN", 1, { seen: 8 }],
  ["LPB", 760, "2027-04-06", 10, "IAD", "AV", 1, { seen: 4 }],
  ["ASU", 905, "2027-03-24", 10, "IAD", "CM", 1, { seen: 3 }],
  ["GEO", 690, "2027-02-11", 8, "IAD", "BW", 1, { seen: 5, unusual: true, onlyFareSeen: true }],
  ["PBM", 760, "2027-03-02", 8, "IAD", "CM", 1, { seen: 9 }],
];

const headline = new Map(); // cc -> fare
for (const [dest, price, depart, n, origin, airline, stops, extra] of H) {
  const f = fare(dest, price, depart, n, { origin, airline, stops, ...extra });
  if (dest === "LIS" || dest === "EZE") f.deepLink = gf(`Flights from ${origin} to ${dest} on ${depart} through ${f.return}`);
  headline.set(f.countryCode, f);
}

/** "2 tickets": a real one-way out and a real one-way home from the same city; the price is their sum. */
function twoTickets(origin, dest, outPrice, backPrice, depart, nightsN, o = {}) {
  const out = leg(origin, dest, outPrice, depart, { seen: o.seen ?? 2, airline: o.airline });
  const back = leg(dest, origin, backPrice, addDays(depart, nightsN), { seen: (o.seen ?? 2) + 1, airline: o.airline });
  back.countryCode = out.countryCode;
  const f = fare(dest, outPrice + backPrice, depart, nightsN, { origin, ...o });
  delete f.link;
  delete f.gate;
  f.airline = out.airline === back.airline ? out.airline : "";
  f.trip = {
    kind: "two-one-ways",
    pieces: [out, back],
    googleFlightsUrl: gf(`Multi-city flights ${origin} to ${dest} on ${depart}, ${dest} to ${origin} on ${back.depart}`),
  };
  return f;
}
// Uruguay's cheapest complete trip is two one-ways (sample values).
headline.set("UY", twoTickets("BWI", "MVD", 402, 431, "2027-03-12", 10, { airline: "UA", stops: 1, seen: 3 }));

// ---- Month files: /api/globe?from=YYYY-MM&to=YYYY-MM for each month of the window ----
const MONTHS = [];
for (let i = 0; i < 12; i++) MONTHS.push(`2027-${pad(i + 1)}`);
const NO_FARE_EVER = new Set(["US", "PR", "VI", "GU", "AS", "MP", "UM"]); // origin + US territories (domestic)
const NO_WAY_HOME = new Set(["MN"]); // a one-way out seen, no way home: grey, no price
const allCC = iso.map((c) => c.cc);

const monthGlobe = {};
for (const m of MONTHS) {
  const countries = {};
  for (const cc of allCC) {
    const h = headline.get(cc);
    if (!h || NO_FARE_EVER.has(cc)) {
      countries[cc] = NO_WAY_HOME.has(cc) ? { cheapestTrip: null, noWayHome: true } : { cheapestTrip: null };
      continue;
    }
    const hm = h.depart.slice(0, 7);
    if (m === hm) {
      countries[cc] = { cheapestTrip: h };
      continue;
    }
    if (rnd() < 0.35) {
      countries[cc] = { cheapestTrip: null };
      continue;
    }
    const factor = 1.08 + rnd() * 0.55;
    const day = 3 + Math.floor(rnd() * 20);
    const n = h.return ? Math.round((Date.parse(h.return) - Date.parse(h.depart)) / 864e5) : null;
    const f = fare(h.destAirport, Math.round(h.price * factor), `${m}-${pad(day)}`, n, {
      origin: ["IAD", "DCA", "BWI"][Math.floor(rnd() * 3)],
      airline: h.airline,
      stops: h.stops,
      seen: Math.floor(rnd() * 12),
    });
    countries[cc] = { cheapestTrip: f };
  }
  monthGlobe[m] = { asOf: AS_OF, countries };
}

const write = (name, obj) => writeFileSync(join(outDir, name), JSON.stringify(obj, null, 1) + "\n");
for (const m of MONTHS) write(`globe-${m}.json`, monthGlobe[m]);

// Full window
const globe = { asOf: AS_OF, countries: {} };
for (const cc of allCC) {
  const f = NO_FARE_EVER.has(cc) ? null : headline.get(cc) ?? null;
  globe.countries[cc] = !f && NO_WAY_HOME.has(cc) ? { cheapestTrip: null, noWayHome: true } : { cheapestTrip: f };
}
write("globe.json", globe);

// Cheapest anywhere (top 50 by price; a second Mexico fare is included so the list dedupes by country)
const cheapest = [...headline.values()].sort((a, b) => a.price - b.price).slice(0, 49);
cheapest.push(fare("CUN", 244, "2027-02-20", 7, { origin: "BWI", airline: "WN", stops: 0, seen: 2 }));
cheapest.sort((a, b) => a.price - b.price);
write("cheapest.json", { asOf: AS_OF, fares: cheapest });

// ---- Country files (/api/country/:cc) ----
const strip = (f) => { const c = structuredClone(f); delete c.options; return c; };
const rt = (f, twoOneWays) => [
  { structure: "round-trip", label: "round trip", total: f.price, legs: [strip(f)],
    googleFlightsUrl: gf(`Flights from ${f.originAirport} to ${f.destAirport} on ${f.depart} through ${f.return}`) },
  // "2 tickets": only when both one-ways were seen (null = no priced pair, so no option)
  ...(twoOneWays == null ? [] : [{ structure: "two-one-ways", label: "2 tickets", total: twoOneWays,
        legs: [leg(f.originAirport, f.destAirport, Math.round(twoOneWays * 0.52), f.depart, { seen: f.seenDaysAgo + 1 }),
               leg(f.destAirport, f.originAirport, twoOneWays - Math.round(twoOneWays * 0.52), f.return, { seen: f.seenDaysAgo + 2 })],
        googleFlightsUrl: gf(`Multi-city flights ${f.originAirport} to ${f.destAirport} on ${f.depart} and ${f.destAirport} to ${f.originAirport} on ${f.return}`) }]),
];
function withOptions(f, twoOneWays) {
  const o = structuredClone(f);
  if (o.trip?.kind !== "round-trip") return o;
  const opts = rt(o, twoOneWays);
  if (opts.length > 1) o.options = opts;
  return o;
}
// Keep the round-trip legs free of nested options (one level only)
for (const f of headline.values()) delete f.options;

const facts = {
  AR: { capital: "Buenos Aires", population: 46_000_000, currency: "Argentine peso (ARS)", languages: ["Spanish"], flagEmoji: "🇦🇷",
    summary: "Tango and steakhouses in Buenos Aires, wine country around Mendoza, Iguazú Falls in the north and Patagonia's glaciers in the south.",
    wikiUrl: "https://en.wikipedia.org/wiki/Argentina" },
  UY: { capital: "Montevideo", population: 3_400_000, currency: "Uruguayan peso (UYU)", languages: ["Spanish"], flagEmoji: "🇺🇾",
    summary: "A small, easygoing country of beaches and old stone towns, a short ferry ride across the Río de la Plata from Buenos Aires.",
    wikiUrl: "https://en.wikipedia.org/wiki/Uruguay" },
  CL: { capital: "Santiago", population: 19_600_000, currency: "Chilean peso (CLP)", languages: ["Spanish"], flagEmoji: "🇨🇱",
    summary: "A long ribbon between the Andes and the Pacific, from the Atacama desert to Torres del Paine.",
    wikiUrl: "https://en.wikipedia.org/wiki/Chile" },
  PT: { capital: "Lisbon", population: 10_400_000, currency: "Euro (€)", languages: ["Portuguese"], flagEmoji: "🇵🇹",
    summary: "Europe's westernmost mainland: tiled hills and trams in Lisbon, port cellars in Porto.",
    wikiUrl: "https://en.wikipedia.org/wiki/Portugal" },
  IS: { capital: "Reykjavík", population: 390_000, currency: "Icelandic króna (ISK)", languages: ["Icelandic"], flagEmoji: "🇮🇸",
    summary: "Volcanoes, waterfalls and hot springs a five-hour flight from DC; northern lights from September to April.",
    wikiUrl: "https://en.wikipedia.org/wiki/Iceland" },
  AU: { capital: "Canberra", population: 27_000_000, currency: "Australian dollar (AUD)", languages: ["English"], flagEmoji: "🇦🇺",
    summary: "Beaches, outback and big coastal cities; Perth is the city closest to Washington's antipode.",
    wikiUrl: "https://en.wikipedia.org/wiki/Australia" },
  MN: { capital: "Ulaanbaatar", population: 3_500_000, currency: "Mongolian tögrög (MNT)", languages: ["Mongolian"], flagEmoji: "🇲🇳",
    summary: "Open steppe, the Gobi desert and nomadic culture; one of the least densely populated countries on earth.",
    wikiUrl: "https://en.wikipedia.org/wiki/Mongolia" },
  BR: { capital: "Brasília", population: 203_000_000, currency: "Brazilian real (BRL)", languages: ["Portuguese"], flagEmoji: "🇧🇷",
    summary: "São Paulo's food scene, Rio's beaches and the Amazon, in a country larger than the contiguous US.",
    wikiUrl: "https://en.wikipedia.org/wiki/Brazil" },
  JP: { capital: "Tokyo", population: 124_000_000, currency: "Japanese yen (JPY)", languages: ["Japanese"], flagEmoji: "🇯🇵",
    summary: "Neon Tokyo, temple-filled Kyoto and fast trains between them; cherry blossom season is late March to early April.",
    wikiUrl: "https://en.wikipedia.org/wiki/Japan" },
  IT: { capital: "Rome", population: 59_000_000, currency: "Euro (€)", languages: ["Italian"], flagEmoji: "🇮🇹",
    summary: "Rome's ruins, Florence's galleries, Venice's canals and the Amalfi coast, all linked by fast trains.",
    wikiUrl: "https://en.wikipedia.org/wiki/Italy" },
};

function countryFile(cc, name, fares, extra = {}) {
  write(`country-${cc}.json`, { asOf: AS_OF, country: { cc, name }, fares, facts: facts[cc] ?? null, ...extra });
}
const H_ = (cc) => headline.get(cc);
countryFile("AR", "Argentina", [
  withOptions(H_("AR"), 812),
  withOptions(fare("COR", 845, "2027-04-08", 10, { airline: "LA", stops: 2, seen: 4 }), null),
  withOptions(fare("MDZ", 902, "2027-03-20", 10, { airline: "LA", stops: 2, seen: 9 }), 960),
]);
countryFile("UY", "Uruguay", [withOptions(H_("UY"), 870)]);
countryFile("CL", "Chile", [
  withOptions(H_("CL"), 799),
  withOptions(fare("PUQ", 1090, "2027-02-02", 12, { airline: "LA", stops: 2, seen: 6 }), null),
]);
countryFile("PT", "Portugal", [
  withOptions(H_("PT"), 455),
  withOptions(fare("OPO", 448, "2027-03-12", 7, { airline: "TP", stops: 1, seen: 2 }), 470),
  withOptions(fare("FAO", 521, "2027-04-09", 7, { airline: "TP", stops: 1, seen: 10 }), null),
]);
countryFile("IS", "Iceland", [withOptions(H_("IS"), 330)]);
countryFile("MN", "Mongolia", [], { noWayHome: true });
// Australia: Melbourne priced, no Perth fare (the antipode card then shows the closest priced trip).
countryFile("AU", "Australia", [H_("AU"), fare("SYD", 1420, "2027-05-04", 14, { airline: "UA", stops: 1, seen: 2 })]);
countryFile("BR", "Brazil", [
  withOptions(H_("BR"), 760),
  withOptions(fare("GIG", 744, "2027-03-05", 10, { airline: "LA", stops: 1, seen: 3 }), 790),
]);
countryFile("JP", "Japan", [
  withOptions(H_("JP"), null),
  withOptions(fare("KIX", 912, "2027-03-28", 10, { airline: "NH", stops: 1, seen: 2 }), 980),
]);
countryFile("IT", "Italy", [withOptions(H_("IT"), 590)]);
countryFile("ES", "Spain", [withOptions(H_("ES"), 498)]);

console.log("fixtures:", readdirSync(outDir).length, "files");
