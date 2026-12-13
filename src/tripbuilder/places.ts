// Trip builder places (tb-airports, docs/trip-builder-spec.md §3 and §5.4).
//
// Airport groups ("hawaii", "central-texas"), regions ("japan-or-nearby") and explicit city codes resolve
// to Travelpayouts city codes. Also holds the alternate-airport rule: an alternate airport is suggested
// only when the real-fare saving still clears TRIPS.altMinNetSavingsUsd after Chase's drive-time rate.
//
// Browser-safe: no Node imports, and no data/geo.json (513 KB) in the bundle. Group cities carry their
// country in data/trip-places.json, region cities come from data/commercial-airports.json, and explicit
// codes outside both need a CityLookup (createGeo() in Node, the UI's places.json in the browser).
import placesJson from "../../data/trip-places.json";
import commercialJson from "../../data/commercial-airports.json";
import { TRIPS } from "../config";
import type { CityCode, Country, PlaceIndex, PlaceRef, ResolvedPlace } from "./types";

// ---------------------------------------------------------------------------------------------------
// Data file shape

export interface GroupDef {
  label: string;
  country: Country;
  cities: CityCode[];
  preferred?: CityCode;
  /** default true: leave from the arrival city unless a real fare covers the hop (no ground legs) */
  sameExitCity?: boolean;
  /** members left out unless TripSpec.includeOptional names them */
  optional?: CityCode[];
  /** one-way extra drive hours from this airport to the event area, relative to the preferred airport */
  drive?: Record<CityCode, { extraDriveHours: number }>;
}

export interface RegionDef {
  label: string;
  countries: Country[];
  preferredCountries?: Country[];
  preferUsd?: number;
  maxCitiesPerCountry?: number;
  /** replaces the commercial-airports ranking for a country, used whole (not cut to maxCitiesPerCountry) */
  cityOverrides?: Record<Country, CityCode[]>;
}

export interface TripPlacesData {
  version: 1;
  notes?: string[];
  groups: Record<string, GroupDef>;
  regions: Record<string, RegionDef>;
  aliases: Record<string, string>;
}

interface CommercialData {
  countries: Record<Country, { airports: number; cities: CityCode[] }>;
}

/** Country and display name for a code; an airport code maps to its city (IAH -> HOU). */
export interface CityLookup {
  city(code: string): { code: CityCode; country: Country; name?: string } | undefined;
}

/** PlaceIndex plus what the UI parser and the engine need beyond the shared contract. */
export interface TripPlaceIndex extends PlaceIndex {
  /**
   * Same as PlaceIndex.resolve. Optional group members (HOU in central-texas) are left out unless named
   * in includeOptional, which the engine passes from TripSpec.includeOptional.
   */
  resolve(p: PlaceRef, includeOptional?: CityCode[]): ResolvedPlace;
  readonly data: TripPlacesData;
  /** lower-case alias or label -> place id, for matchPlaceText */
  readonly aliases: ReadonlyMap<string, PlaceRef>;
}

// ---------------------------------------------------------------------------------------------------
// Loading

const DEFAULT_MAX_CITIES = 4;

export function loadPlaces(
  lookup?: CityLookup,
  data: TripPlacesData = placesJson as unknown as TripPlacesData,
  commercial: CommercialData = commercialJson as unknown as CommercialData,
): TripPlaceIndex {
  validatePlaces(data);

  // Every city the places data knows, with its country: group members and ranked region cities.
  const known = new Map<CityCode, Country>();
  for (const g of Object.values(data.groups)) for (const c of g.cities) known.set(c, g.country);
  for (const [cc, row] of Object.entries(commercial.countries)) for (const c of row.cities) if (!known.has(c)) known.set(c, cc);
  for (const r of Object.values(data.regions))
    for (const [cc, list] of Object.entries(r.cityOverrides ?? {})) for (const c of list) known.set(c, cc);

  const cityInfo = (code: string): { code: CityCode; country: Country; name?: string } => {
    const k = code.trim().toUpperCase();
    const hit = lookup?.city(k);
    if (hit) return hit;
    const cc = known.get(k);
    if (cc) return { code: k, country: cc };
    throw new Error(`Unknown city code "${code}"`);
  };

  const aliases = new Map<string, PlaceRef>();
  const refFor = (id: string): PlaceRef => {
    if (data.groups[id]) return { kind: "group", id };
    if (data.regions[id]) return { kind: "region", id };
    throw new Error(`trip-places.json: alias points at unknown place "${id}"`);
  };
  for (const [id, g] of Object.entries(data.groups)) {
    aliases.set(norm(id.replace(/-/g, " ")), { kind: "group", id });
    aliases.set(norm(g.label), { kind: "group", id });
  }
  for (const [id, r] of Object.entries(data.regions)) {
    aliases.set(norm(id.replace(/-/g, " ")), { kind: "region", id });
    aliases.set(norm(r.label), { kind: "region", id });
  }
  for (const [alias, id] of Object.entries(data.aliases)) aliases.set(norm(alias), refFor(id));

  const label = (p: PlaceRef): string => {
    if (p.kind === "group") return group(data, p.id).label;
    if (p.kind === "region") return region(data, p.id).label;
    return p.cities.map((c) => { const i = cityInfo(c); return i.name ?? i.code; }).join(", ");
  };

  const resolve = (p: PlaceRef, includeOptional: CityCode[] = []): ResolvedPlace => {
    if (p.kind === "group") {
      const g = group(data, p.id);
      const on = new Set(includeOptional.map((c) => c.toUpperCase()));
      const members = g.cities.filter((c) => !(g.optional ?? []).includes(c) || on.has(c));
      const preferred = g.preferred ?? g.cities[0];
      return {
        ref: p,
        label: g.label,
        cities: members.map((c) => ({
          city: c,
          country: g.country,
          preferred: c === preferred,
          extraDriveHours: c === preferred ? 0 : g.drive?.[c]?.extraDriveHours ?? 0,
        })),
        preferredCountries: [g.country],
        preferUsd: 0,
        sameExitCity: g.sameExitCity ?? true,
      };
    }
    if (p.kind === "region") {
      const r = region(data, p.id);
      const max = r.maxCitiesPerCountry ?? DEFAULT_MAX_CITIES;
      const preferredCountries = r.preferredCountries ?? [];
      const cities: ResolvedPlace["cities"] = [];
      for (const cc of r.countries) {
        // A hand override is used whole; the ranking is cut to maxCitiesPerCountry.
        const list = r.cityOverrides?.[cc] ?? (commercial.countries[cc]?.cities ?? []).slice(0, max);
        for (const c of list)
          cities.push({ city: c, country: cc, preferred: preferredCountries.includes(cc), extraDriveHours: 0 });
      }
      return { ref: p, label: r.label, cities, preferredCountries, preferUsd: r.preferUsd ?? 0, sameExitCity: true };
    }
    const seen = new Set<CityCode>();
    const cities: ResolvedPlace["cities"] = [];
    for (const raw of p.cities) {
      const i = cityInfo(raw);
      if (seen.has(i.code)) continue;
      seen.add(i.code);
      cities.push({ city: i.code, country: i.country, preferred: cities.length === 0, extraDriveHours: 0 });
    }
    if (cities.length === 0) throw new Error("A cities place needs at least one city code");
    return { ref: p, label: label(p), cities, preferredCountries: [], preferUsd: 0, sameExitCity: true };
  };

  return { resolve, label, data, aliases };
}

export function resolvePlace(p: PlaceRef, idx: PlaceIndex, includeOptional?: CityCode[]): ResolvedPlace {
  return includeOptional && "aliases" in idx
    ? (idx as TripPlaceIndex).resolve(p, includeOptional)
    : idx.resolve(p);
}

/**
 * Place for a piece of the user's sentence, or null. Exact matches first ("Hawaii", "vegas", "TYO",
 * "iah"); in longer text, the longest alias or label found as whole words, then an upper-case city code
 * ("wedding in SAT"). Never a fuzzy or partial-word match: an unknown place stays unparsed.
 */
export function matchPlaceText(text: string, idx: PlaceIndex): PlaceRef | null {
  const aliases = "aliases" in idx ? (idx as TripPlaceIndex).aliases : defaultIndex().aliases;
  const t = norm(text);
  if (!t) return null;
  const exact = aliases.get(t);
  if (exact) return exact;
  if (/^[a-z]{3}$/.test(t)) return codeRef(t.toUpperCase(), idx);

  let best: { len: number; ref: PlaceRef } | null = null;
  for (const [alias, ref] of aliases) {
    if (best && alias.length <= best.len) continue;
    if (new RegExp(`(^| )${escapeRe(alias)}( |$)`).test(t)) best = { len: alias.length, ref };
  }
  if (best) return best.ref;
  for (const m of text.matchAll(/\b[A-Z]{3}\b/g)) {
    const ref = codeRef(m[0], idx);
    if (ref) return ref;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------
// Alternate-airport rule (§5.4). Inputs are totals of complete itineraries priced from real fares
// (totalUsd, already x travelers). The drive cost is Chase's own rate x drive time, once per party, used
// to decide whether to suggest the alternate; it is never a fare and never added to a trip total.

export interface AirportTotal { city: CityCode; totalUsd: number }

export interface AlternateAirportCheck {
  preferred: CityCode;
  alternate: CityCode;
  fareSavingsUsd: number;     // preferred total - alternate total, both real
  driveHoursOneWay: number;   // extraDriveHours from trip-places.json
  driveHoursTotal: number;    // there and back
  driveUsdPerHour: number;    // Chase's rate (TRIPS.driveUsdPerHour)
  driveCostUsd: number;       // driveHoursTotal x rate, once per party
  netSavingsUsd: number;      // fareSavingsUsd - driveCostUsd
  show: boolean;              // netSavingsUsd >= minNetSavingsUsd
  /** savings line when shown: "Fly into SAT instead of AUS · save $212 after 1h 20m drive" */
  copy: string | null;
  /** how the drive was counted, for a details line: "$277 less on fares; 2 × 1h 20m drive at $25/h = $65" */
  detail: string;
  /** "why" line when the alternate fares were cheaper but it is not suggested */
  nearMiss: string | null;
}

/**
 * "into" when the alternate is where the trip lands (an airport group at the far end, the usual case),
 * "from" when it is where the trip starts. The verb in the savings line follows it.
 */
export type AlternateDirection = "into" | "from";

export interface AlternateOptions { usdPerHour?: number; minNetSavingsUsd?: number; direction?: AlternateDirection }

/** Drive cost for an alternate airport: there and back, once per party, at Chase's rate. */
export function driveCostUsd(extraDriveHours: number, usdPerHour: number = TRIPS.driveUsdPerHour): number {
  return Math.round(2 * extraDriveHours * usdPerHour);
}

/**
 * Should `alternate` be suggested over `preferred`? Returns null when either total is not a real,
 * positive number (an unpriced trip is never compared) or the cities are the same.
 */
export function checkAlternateAirport(
  preferred: AirportTotal,
  alternate: AirportTotal,
  extraDriveHours: number,
  opts: AlternateOptions = {},
): AlternateAirportCheck | null {
  if (!isRealTotal(preferred.totalUsd) || !isRealTotal(alternate.totalUsd)) return null;
  if (preferred.city === alternate.city) return null;
  if (!Number.isFinite(extraDriveHours) || extraDriveHours < 0) throw new Error(`Bad drive hours for ${alternate.city}`);
  const usdPerHour = opts.usdPerHour ?? TRIPS.driveUsdPerHour;
  const minNet = opts.minNetSavingsUsd ?? TRIPS.altMinNetSavingsUsd;
  const direction = opts.direction ?? "into";

  const fareSavingsUsd = Math.round(preferred.totalUsd - alternate.totalUsd);
  const drive = driveCostUsd(extraDriveHours, usdPerHour);
  const netSavingsUsd = fareSavingsUsd - drive;
  const show = netSavingsUsd >= minNet;
  const oneWay = formatDrive(extraDriveHours);
  const total = formatDrive(2 * extraDriveHours);
  return {
    preferred: preferred.city,
    alternate: alternate.city,
    fareSavingsUsd,
    driveHoursOneWay: extraDriveHours,
    driveHoursTotal: 2 * extraDriveHours,
    driveUsdPerHour: usdPerHour,
    driveCostUsd: drive,
    netSavingsUsd,
    show,
    copy: show ? savingsCopy(alternate.city, preferred.city, netSavingsUsd, extraDriveHours, direction) : null,
    detail: `${usd(fareSavingsUsd)} ${fareSavingsUsd >= 0 ? "less" : "more"} on fares; 2 × ${oneWay} drive at ${usd(usdPerHour)}/h = ${usd(drive)}`,
    nearMiss:
      !show && fareSavingsUsd > 0
        ? `${preferred.city}: ${alternate.city} was ${usd(fareSavingsUsd)} cheaper on fares, ${usd(Math.max(0, netSavingsUsd))} after ${total} of driving`
        : null,
  };
}

/**
 * Best alternate for a resolved group, or null when none clears the bar. `totals` holds the best
 * complete real-fare total per city; a city with no complete trip is simply absent.
 */
export function bestAlternateAirport(
  place: ResolvedPlace,
  totals: ReadonlyMap<CityCode, number>,
  opts: AlternateOptions = {},
): AlternateAirportCheck | null {
  const pref = place.cities.find((c) => c.preferred);
  if (!pref) return null;
  const prefTotal = totals.get(pref.city);
  if (prefTotal === undefined) return null;
  let best: AlternateAirportCheck | null = null;
  for (const c of place.cities) {
    if (c.preferred) continue;
    const t = totals.get(c.city);
    if (t === undefined) continue;
    const r = checkAlternateAirport({ city: pref.city, totalUsd: prefTotal }, { city: c.city, totalUsd: t }, c.extraDriveHours, opts);
    if (r?.show && (!best || r.netSavingsUsd > best.netSavingsUsd)) best = r;
  }
  return best;
}

/**
 * The canonical savings line, "Fly from SAT instead of AUS · save $212 after 1h 20m drive", with the verb
 * following the direction (Duet decision, Dec 13): "Fly into SAT" when SAT is where the trip lands.
 */
export function savingsCopy(
  alternate: CityCode,
  preferred: CityCode,
  netSavingsUsd: number,
  extraDriveHours: number,
  direction: AlternateDirection = "into",
): string {
  return `Fly ${direction} ${alternate} instead of ${preferred} · save ${usd(netSavingsUsd)} after ${formatDrive(extraDriveHours)} drive`;
}

/** 1.3 -> "1h 20m", 3 -> "3h", 0.5 -> "30m"; rounded to the nearest 5 minutes. */
export function formatDrive(hours: number): string {
  const min = Math.round((hours * 60) / 5) * 5;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// ---------------------------------------------------------------------------------------------------
// Helpers

let cached: TripPlaceIndex | null = null;
function defaultIndex(): TripPlaceIndex {
  return (cached ??= loadPlaces());
}

function codeRef(code: string, idx: PlaceIndex): PlaceRef | null {
  try {
    const r = idx.resolve({ kind: "cities", cities: [code] });
    return { kind: "cities", cities: [r.cities[0].city] };
  } catch {
    return null;
  }
}

function group(data: TripPlacesData, id: string): GroupDef {
  const g = data.groups[id];
  if (!g) throw new Error(`Unknown airport group "${id}"`);
  return g;
}

function region(data: TripPlacesData, id: string): RegionDef {
  const r = data.regions[id];
  if (!r) throw new Error(`Unknown region "${id}"`);
  return r;
}

function isRealTotal(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

function usd(n: number): string {
  return `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Throws on a malformed data file so a bad edit fails tests, not the nightly. */
export function validatePlaces(data: TripPlacesData): void {
  const code = /^[A-Z]{3}$/;
  if (data.version !== 1) throw new Error("trip-places.json: version must be 1");
  for (const [id, g] of Object.entries(data.groups)) {
    if (!g.cities.length || !g.cities.every((c) => code.test(c))) throw new Error(`group ${id}: bad cities`);
    if (!/^[A-Z]{2}$/.test(g.country)) throw new Error(`group ${id}: bad country`);
    if (g.preferred && !g.cities.includes(g.preferred)) throw new Error(`group ${id}: preferred not a member`);
    for (const c of g.optional ?? []) {
      if (!g.cities.includes(c)) throw new Error(`group ${id}: optional ${c} not a member`);
      if (c === (g.preferred ?? g.cities[0])) throw new Error(`group ${id}: preferred city cannot be optional`);
    }
    for (const [c, d] of Object.entries(g.drive ?? {})) {
      if (!g.cities.includes(c)) throw new Error(`group ${id}: drive for non-member ${c}`);
      if (!(Number.isFinite(d.extraDriveHours) && d.extraDriveHours >= 0)) throw new Error(`group ${id}: bad drive hours for ${c}`);
    }
  }
  for (const [id, r] of Object.entries(data.regions)) {
    if (!r.countries.length) throw new Error(`region ${id}: no countries`);
    for (const cc of [...(r.preferredCountries ?? []), ...Object.keys(r.cityOverrides ?? {})])
      if (!r.countries.includes(cc)) throw new Error(`region ${id}: ${cc} not in countries`);
    for (const [cc, list] of Object.entries(r.cityOverrides ?? {}))
      if (!list.every((c) => code.test(c))) throw new Error(`region ${id}: bad override cities for ${cc}`);
  }
  for (const [alias, id] of Object.entries(data.aliases))
    if (!data.groups[id] && !data.regions[id]) throw new Error(`alias "${alias}" -> unknown place ${id}`);
}
