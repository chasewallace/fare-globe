// Multi-country trips (Chase, Dec 15: 2 and 3+ country trips on Countries per dollar; docs/multi-country.md).
// Every trip starts and ends in DC and is the sum of real observed fares, nothing else (no estimates, no ground
// legs). Three shapes:
//
//   open jaw, 2 countries   DC -> A, A -> B, B -> DC          three one-way tickets
//   open jaw, 3 countries   DC -> A, A -> B, B -> C, C -> DC  four one-way tickets
//   side trip               DC -> A -> DC round trip, with A -> B and B -> A inside the stay
//
// The legs between stops come from the hop pulls (src/hops.ts) and the wishlist pairs (data/extra-pairs.json).
// Gaps (MULTI in src/config.ts): each stop gets minStopNights..maxStopNights between landing and the next flight,
// a side trip at least minBackNights back in A before the flight home, the whole trip at most maxTotalNights.
// Per route (the order of cities) the export keeps the cheapest trip in each band of nights, so the shared
// trip-length filter can still find a short version when the cheapest one is long.
//
// multi.json  { generatedAt, asOf, trips: MultiTripDoc[] }, best fuzzy score first, at most MULTI.maxTrips.
import { fareBeats } from "./freshness";
import { DOMESTIC_COUNTRIES, HOME_CITIES, MULTI } from "./config";
import { distanceKm, type Geo } from "./geo";
import { arrivalDate } from "./join";
import { gfMultiCity, HOME_LABEL, type ApiFare } from "./trips";
import type { Fare } from "./types";
import { fuzzyScore } from "../ui/src/leaderboard/score";

export type MultiShape = "open-jaw" | "side-trip";

export interface MultiTrip {
  shape: MultiShape;
  /** stop cities in visiting order (a side trip: [A, B]) */
  cities: string[];
  /** destination countries in visiting order, never the US */
  countries: string[];
  /** the real fares the total is the sum of, in flying order (a side trip: the round trip first) */
  fares: Fare[];
  total: number;
  depart: string;
  /** the day the trip leaves for home */
  ret: string;
  nights: number;
}

export interface MultiTripDoc {
  shape: MultiShape;
  cities: string[];
  countries: string[];
  /** "3 tickets", "4 tickets", "round trip + 2 tickets" */
  label: string;
  /** sum of the legs' (rounded) prices */
  price: number;
  depart: string;
  return: string;
  nights: number;
  legs: ApiFare[];
  googleFlightsUrl: string;
}

export interface MultiStats {
  trips: number;
  twoCountries: number;
  threePlus: number;
  routesSearched: number;
  routesTotal: number;
  hopPairsWithFares: number;
  timedOut: boolean;
}

/** departure day number (days since 1970-01-01) -> cheapest fare that day */
type ByDate = Map<number, Fare>;

const DAY_MS = 86_400_000;
const dayNums = new Map<string, number>();
/** "2027-03-01" -> its day number, cached (the search compares millions of dates). */
const dn = (date: string) => {
  let n = dayNums.get(date);
  if (n === undefined) {
    n = Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
    if (dayNums.size > 100_000) dayNums.clear();
    dayNums.set(date, n);
  }
  return n;
};

/** The best fare per departure day in C22's order: fit, then fresh first, then cheapest, then newest. */
function keepCheapest(m: ByDate, f: Fare, now: number) {
  const d = dn(f.departDate);
  if (fareBeats(f, m.get(d), now)) m.set(d, f);
}

const mins = new WeakMap<ByDate, number>();
const minOf = (m: ByDate | undefined) => {
  if (!m) return Infinity;
  let best = mins.get(m);
  if (best === undefined) {
    best = Infinity;
    for (const f of m.values()) if (f.priceUsd < best) best = f.priceUsd;
    mins.set(m, best);
  }
  return best;
};

export interface MultiIndex {
  /** A -> one-way DC -> A, cheapest per day */
  out: Map<string, ByDate>;
  /** B -> one-way B -> DC, cheapest per day */
  home: Map<string, ByDate>;
  /** A -> DC round trips to A, cheapest per (depart, return) */
  rt: Map<string, Fare[]>;
  /** "A>B" -> one-way A -> B between two non-DC cities in different countries, cheapest per day */
  hop: Map<string, ByDate>;
  /** A -> the B's it has hops to */
  hopsFrom: Map<string, Set<string>>;
  /** priceRoute's memo of open-jaw rests: rest of the way ("MAD>LIS") -> hop day -> rest, shared by routes */
  memo: Map<string, Map<number, Rest>>;
  country: (city: string) => string | undefined;
}

/** `fares` must already pass src/rejects.ts. */
export function indexMulti(fares: Fare[], geo: Geo, now: number): MultiIndex {
  const today = new Date(now).toISOString().slice(0, 10);
  const country = (city: string) => geo.city(city)?.country;
  const abroad = (cc: string | undefined) => !!cc && !DOMESTIC_COUNTRIES.has(cc);
  const idx: MultiIndex = { out: new Map(), home: new Map(), rt: new Map(), hop: new Map(), hopsFrom: new Map(), memo: new Map(), country };
  const byDate = (m: Map<string, ByDate>, k: string) => m.get(k) ?? m.set(k, new Map()).get(k)!;
  const rtSeen = new Map<string, Fare>();
  for (const f of fares) {
    if (f.departDate < today) continue;
    const from = geo.cityCode(f.originCity);
    const to = geo.cityCode(f.destCity);
    const fromHome = HOME_CITIES.has(f.originCity) || HOME_CITIES.has(from);
    const toHome = HOME_CITIES.has(f.destCity) || HOME_CITIES.has(to);
    if (fromHome && toHome) continue;
    if (fromHome) {
      if (!abroad(country(to))) continue;
      if (f.returnDate === null) keepCheapest(byDate(idx.out, to), f, now);
      else {
        const k = `${to}|${f.departDate}|${f.returnDate}`;
        const cur = rtSeen.get(k);
        if (fareBeats(f, cur, now)) rtSeen.set(k, f); // C22
      }
    } else if (toHome) {
      if (f.returnDate === null && abroad(country(from))) keepCheapest(byDate(idx.home, from), f, now);
    } else if (f.returnDate === null) {
      const a = country(from);
      const b = country(to);
      if (!abroad(a) || !abroad(b) || a === b) continue;
      keepCheapest(byDate(idx.hop, `${from}>${to}`), f, now);
      (idx.hopsFrom.get(from) ?? idx.hopsFrom.set(from, new Set()).get(from)!).add(to);
    }
  }
  for (const f of rtSeen.values()) {
    const to = geo.cityCode(f.destCity);
    (idx.rt.get(to) ?? idx.rt.set(to, []).get(to)!).push(f);
  }
  for (const list of idx.rt.values()) list.sort((a, b) => a.priceUsd - b.priceUsd);
  return idx;
}

/** Fares of `m` leaving between day `from + lo` and `from + hi`, inclusive. */
function inWindow(m: ByDate | undefined, from: number, lo: number, hi: number): Fare[] {
  if (!m) return [];
  const out: Fare[] = [];
  for (let d = from + lo; d <= from + hi; d++) {
    const f = m.get(d);
    if (f) out.push(f);
  }
  return out;
}

/** The rest of an open jaw from one fare on: that fare, then the next piece (null after the flight home). */
interface Chain {
  cost: number;
  fare: Fare;
  next: Chain | null;
}
/** Day number of the flight home -> the cheapest rest of the trip that comes home that day. */
type Rest = Map<number, Chain>;
const chainLegs = (c: Chain | null): Fare[] => {
  const out: Fare[] = [];
  for (let x = c; x; x = x.next) out.push(x.fare);
  return out;
};

const arrivals = new WeakMap<Fare, number>();
/** Landing day number (src/join.ts arrivalDate), cached per fare. */
const arrivalOf = (f: Fare) => {
  let a = arrivals.get(f);
  if (a === undefined) arrivals.set(f, (a = dn(arrivalDate(f))));
  return a;
};

const restMin = new WeakMap<Rest, number>();
const minRest = (r: Rest) => {
  let m = restMin.get(r);
  if (m === undefined) {
    m = Infinity;
    for (const v of r.values()) if (v.cost < m) m = v.cost;
    restMin.set(r, m);
  }
  return m;
};

interface Route {
  shape: MultiShape;
  cities: string[];
  lower: number;
}

/** Every route the index can possibly price, cheapest lower bound first. */
export function multiRoutes(idx: MultiIndex): Route[] {
  const routes: Route[] = [];
  const hopMin = (a: string, b: string) => minOf(idx.hop.get(`${a}>${b}`));
  for (const [a, bs] of idx.hopsFrom) {
    const ca = idx.country(a);
    const outA = minOf(idx.out.get(a));
    for (const b of bs) {
      const ab = hopMin(a, b);
      // open jaw, 2 countries
      if (outA < Infinity && idx.home.has(b)) routes.push({ shape: "open-jaw", cities: [a, b], lower: outA + ab + minOf(idx.home.get(b)) });
      // side trip from a round trip to A
      if (idx.rt.has(a) && idx.hop.has(`${b}>${a}`)) routes.push({ shape: "side-trip", cities: [a, b], lower: idx.rt.get(a)![0].priceUsd + ab + hopMin(b, a) });
      // open jaw, 3 countries
      if (outA === Infinity) continue;
      const cb = idx.country(b);
      for (const c of idx.hopsFrom.get(b) ?? []) {
        const cc = idx.country(c);
        if (c === a || cc === ca || cc === cb || !idx.home.has(c)) continue;
        routes.push({ shape: "open-jaw", cities: [a, b, c], lower: outA + ab + hopMin(b, c) + minOf(idx.home.get(c)) });
      }
    }
  }
  return routes.sort((x, y) => x.lower - y.lower || x.cities.join().localeCompare(y.cities.join()));
}

/** The cheapest trip on one route per band of nights (index = MULTI.nightBands). */
export function priceRoute(idx: MultiIndex, r: Route): (MultiTrip | null)[] {
  const bands = MULTI.nightBands;
  const maxNights = MULTI.maxTotalNights;
  const best: (MultiTrip | null)[] = bands.map(() => null);
  const { minStopNights: lo, maxStopNights: hi, minBackNights } = MULTI;
  /** the price a trip must beat to change anything: the dearest band's best once every band has one */
  const ceiling = () => {
    let c = 0;
    for (const b of best) {
      if (!b) return Infinity;
      if (b.total > c) c = b.total;
    }
    return c;
  };
  const countries = r.cities.map((c) => idx.country(c)!).filter((c, i, a) => a.indexOf(c) === i);
  // depart/ret: the first flight's and the flight home's day numbers; the trip is built only when it wins its band
  const offer = (total: number, legs: () => Fare[], depart: number, ret: number) => {
    const nights = ret - depart;
    if (nights > maxNights) return;
    let b = 0;
    while (b < bands.length && nights > bands[b]) b++;
    if (b === bands.length || (best[b] && best[b]!.total <= total)) return;
    const fares = legs();
    const home = r.shape === "side-trip" ? fares[0].returnDate! : fares[fares.length - 1].departDate;
    best[b] = { shape: r.shape, cities: r.cities, countries, fares, total, depart: fares[0].departDate, ret: home, nights };
  };

  if (r.shape === "side-trip") {
    const [a, b] = r.cities;
    const there = idx.hop.get(`${a}>${b}`);
    const back = idx.hop.get(`${b}>${a}`);
    for (const rt of idx.rt.get(a)!) {
      for (const h1 of inWindow(there, arrivalOf(rt), lo, hi)) {
        for (const h2 of inWindow(back, arrivalOf(h1), lo, hi)) {
          const gap = dn(rt.returnDate!) - arrivalOf(h2);
          if (gap < minBackNights || gap > hi) continue;
          offer(rt.priceUsd + h1.priceUsd + h2.priceUsd, () => [rt, h1, h2], dn(rt.departDate), dn(rt.returnDate!));
        }
      }
    }
    return best;
  }

  // Open jaw: for each hop fare, the cheapest way on to DC per day of the flight home (memoized across routes
  // that share the rest of the way), then every outbound fare joins the hops in its window. Cost: dates x
  // window x home days, not dates x window^legs.
  const hops = r.cities.slice(1).map((c, i) => idx.hop.get(`${r.cities[i]}>${c}`)!);
  const home = idx.home.get(r.cities[r.cities.length - 1])!;
  const memos = r.cities.slice(0, -1).map((_, i) => {
    const k = r.cities.slice(i).join(">");
    return idx.memo.get(k) ?? idx.memo.set(k, new Map()).get(k)!;
  });
  const rest = (i: number, f: Fare): Rest => {
    const k = dn(f.departDate);
    const hit = memos[i].get(k);
    if (hit) return hit;
    const out: Rest = new Map();
    const arrive = arrivalOf(f);
    const keep = (day: number, cost: number, next: Chain | null) => {
      const cur = out.get(day);
      if (!cur || cost < cur.cost) out.set(day, { cost, fare: f, next });
    };
    if (i === hops.length - 1) for (const h of inWindow(home, arrive, lo, hi)) keep(dn(h.departDate), f.priceUsd + h.priceUsd, { cost: h.priceUsd, fare: h, next: null });
    else for (const g of inWindow(hops[i + 1], arrive, lo, hi)) for (const [day, v] of rest(i + 1, g)) keep(day, f.priceUsd + v.cost, v);
    memos[i].set(k, out);
    return out;
  };
  const outs = [...idx.out.get(r.cities[0])!.values()].sort((x, y) => x.priceUsd - y.priceUsd);
  const floor = minOf(hops[0]) + (hops.length > 1 ? hops.slice(1).reduce((t, m) => t + minOf(m), 0) : 0) + minOf(home);
  for (const o of outs) {
    if (o.priceUsd + floor >= ceiling()) break; // outs are price-sorted: nothing later can win a band
    const depart = dn(o.departDate);
    for (const h of inWindow(hops[0], arrivalOf(o), lo, hi)) {
      const rs = rest(0, h);
      if (o.priceUsd + minRest(rs) >= ceiling()) continue;
      for (const [day, v] of rs) offer(o.priceUsd + v.cost, () => [o, ...chainLegs(v)], depart, day);
    }
  }
  return best;
}

/** Every route's best trips per band, best fuzzy score first; one trip per (set of cities, band). */
export function buildMultiTrips(fares: Fare[], geo: Geo, now: number, clock: () => number = Date.now): { trips: MultiTrip[]; stats: MultiStats } {
  const idx = indexMulti(fares, geo, now);
  const routes = multiRoutes(idx);
  const started = clock();
  const kept = new Map<string, MultiTrip>();
  let searched = 0;
  let timedOut = false;
  for (const r of routes.slice(0, MULTI.maxRoutes)) {
    if (clock() - started > MULTI.timeBudgetMs) {
      timedOut = true;
      break;
    }
    searched++;
    priceRoute(idx, r).forEach((t, band) => {
      if (!t) return;
      const k = `${[...new Set(t.cities)].sort().join("+")}|${band}`;
      const cur = kept.get(k);
      if (!cur || t.total < cur.total) kept.set(k, t);
    });
  }
  const home = geo.point("IAD") ?? geo.city(HOME_LABEL)!;
  const scored = [...kept.values()]
    .map((t) => {
      const km = Math.max(...t.cities.map((c) => (geo.city(c) ? distanceKm(home, geo.city(c)!) : 0)));
      return { t, s: fuzzyScore({ price: t.total, countries: t.countries.length, km }) ?? 0 };
    })
    .sort((x, y) => y.s - x.s || x.t.total - y.t.total);
  // Half the room for 2-country trips and half for 3+, so the countries-per-trip filter has plenty either way
  // (3-country trips win most scores on the country bonus); a side with fewer leaves its room to the other.
  const half = Math.floor(MULTI.maxTrips / 2);
  const two = scored.filter((x) => x.t.countries.length === 2);
  const more = scored.filter((x) => x.t.countries.length > 2);
  const take2 = Math.min(two.length, Math.max(half, MULTI.maxTrips - more.length));
  const take3 = Math.min(more.length, MULTI.maxTrips - take2);
  const trips = [...two.slice(0, take2), ...more.slice(0, take3)].sort((x, y) => y.s - x.s || x.t.total - y.t.total).map((x) => x.t);
  return {
    trips,
    stats: {
      trips: trips.length,
      twoCountries: trips.filter((t) => t.countries.length === 2).length,
      threePlus: trips.filter((t) => t.countries.length >= 3).length,
      routesSearched: searched,
      routesTotal: routes.length,
      hopPairsWithFares: idx.hop.size,
      timedOut,
    },
  };
}

const ticketLabel = (t: MultiTrip) => (t.shape === "side-trip" ? "round trip + 2 tickets" : `${t.fares.length} tickets`);

/** One trip as multi.json carries it. `toApi` is the export's contract converter (src/export.ts apiFare). */
export function multiDoc(t: MultiTrip, toApi: (f: Fare) => ApiFare): MultiTripDoc {
  const legs = t.fares.map((f) => {
    const { weak: _w, options: _o, ...rest } = toApi(f) as ApiFare & { weak?: boolean; options?: unknown };
    return rest as ApiFare;
  });
  const seg = (f: Fare) => ({ from: f.originAirport ?? f.originCity, to: f.destAirport ?? f.destCity, date: f.departDate });
  const segs = t.shape === "side-trip"
    ? [seg(t.fares[0]), seg(t.fares[1]), seg(t.fares[2]), { from: t.fares[0].destAirport ?? t.fares[0].destCity, to: t.fares[0].originAirport ?? HOME_LABEL, date: t.fares[0].returnDate! }]
    : t.fares.map(seg);
  return {
    shape: t.shape,
    cities: t.cities,
    countries: t.countries,
    label: ticketLabel(t),
    price: legs.reduce((s, l) => s + l.price, 0),
    depart: t.depart,
    return: t.ret,
    nights: t.nights,
    legs,
    googleFlightsUrl: gfMultiCity(segs),
  };
}
