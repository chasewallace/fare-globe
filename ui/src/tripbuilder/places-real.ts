// Real places for the trip builder: every city with a commercial airport or a cached fare, every country,
// and a few regions ("Southern Europe", "the Caribbean", "Anywhere", "Somewhere warm"), on top of the
// hand-made groups in data/trip-places.json (Hawaii, Las Vegas, Central Texas, Japan or nearby).
//
// The data comes from /generated/trip-geo.json (ui/scripts/prepare.mjs), fetched once when the planner opens.
// It builds two views of the same places: the UI parser's PlaceLookup (what "Lisbon" or "Morocco" means) and
// the engine's PlaceIndex (which city codes to price). Both read the same TripPlacesData, so a chip and the
// engine can never disagree about which cities a place covers.
import placesJson from "../../../data/trip-places.json";
import { loadPlaces, type CityLookup, type RegionDef, type TripPlaceIndex, type TripPlacesData } from "../../../src/tripbuilder/places";
import { placeLookup, type PlaceLookup, type PlaceMatch, type RegionCities } from "./parse";

/** /generated/trip-geo.json */
export interface TripGeo {
  /** city code -> [name, country, 1 when the cache holds a fare to or from it] */
  cities: Record<string, [string, string, 0 | 1]>;
  /** airport code -> city code (NRT -> TYO) */
  airports: Record<string, string>;
  /** country -> [name, UN sub-region, continent, average latitude of its main cities] */
  countries: Record<string, [string, string, string, number | null]>;
  /** country -> its cities ranked by airports (data/commercial-airports.json) */
  commercial: Record<string, string[]>;
}

export interface RealPlaces {
  lookup: PlaceLookup;
  index: TripPlaceIndex;
  data: TripPlacesData;
  cityName(code: string): string | undefined;
  countryName(cc: string): string | undefined;
  /** cities a place could need fares from (every city of a group or region, after the UI's switches) */
  hasFares(code: string): boolean;
}

let loading: Promise<TripGeo | null> | null = null;
export function loadTripGeo(fetcher: typeof fetch = fetch): Promise<TripGeo | null> {
  loading ??= fetcher("/generated/trip-geo.json")
    .then((r) => (r.ok ? (r.json() as Promise<TripGeo>) : null))
    .catch(() => null)
    .then((g) => {
      if (!g) loading = null; // try again next time the planner opens
      return g;
    });
  return loading;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Hand lists where the UN sub-regions are too coarse ("Latin America and the Caribbean"). */
const HAND_REGIONS: Record<string, { label: string; countries: string[]; aliases: string[] }> = {
  caribbean: {
    label: "The Caribbean",
    countries: ["AG", "AI", "AW", "BB", "BL", "BQ", "BS", "CU", "CW", "DM", "DO", "GD", "GP", "HT", "JM", "KN", "KY", "LC", "MF", "MQ", "MS", "PR", "SX", "TC", "TT", "VC", "VG", "VI"],
    aliases: ["caribbean", "the caribbean", "the islands", "caribbean islands"],
  },
  "central-america": { label: "Central America", countries: ["BZ", "CR", "GT", "HN", "MX", "NI", "PA", "SV"], aliases: ["central america"] },
  "south-america": { label: "South America", countries: ["AR", "BO", "BR", "CL", "CO", "EC", "GY", "PE", "PY", "SR", "UY", "VE"], aliases: ["south america"] },
  scandinavia: { label: "Scandinavia", countries: ["DK", "FI", "IS", "NO", "SE"], aliases: ["scandinavia", "nordics", "the nordics"] },
  balkans: { label: "The Balkans", countries: ["AL", "BA", "BG", "HR", "ME", "MK", "RS", "SI", "XK"], aliases: ["balkans", "the balkans"] },
  "north-africa": { label: "North Africa", countries: ["DZ", "EG", "LY", "MA", "TN"], aliases: ["north africa", "northern africa"] },
  "middle-east": { label: "The Middle East", countries: ["AE", "BH", "IL", "JO", "KW", "LB", "OM", "QA", "SA", "TR"], aliases: ["middle east", "the middle east"] },
  "southeast-asia": { label: "Southeast Asia", countries: ["BN", "ID", "KH", "LA", "MM", "MY", "PH", "SG", "TH", "TL", "VN"], aliases: ["southeast asia", "south east asia", "se asia"] },
  "western-europe": { label: "Western Europe", countries: ["AT", "BE", "CH", "DE", "FR", "GB", "IE", "LU", "NL"], aliases: ["western europe"] },
  "southern-europe": { label: "Southern Europe", countries: ["ES", "GR", "HR", "IT", "MT", "PT", "CY"], aliases: ["southern europe", "the mediterranean", "mediterranean"] },
  "eastern-europe": { label: "Eastern Europe", countries: ["BG", "CZ", "EE", "HU", "LT", "LV", "PL", "RO", "SK"], aliases: ["eastern europe", "central europe"] },
};

const CONTINENTS: Record<string, { label: string; aliases: string[] }> = {
  EU: { label: "Europe", aliases: ["europe"] },
  AS: { label: "Asia", aliases: ["asia"] },
  AF: { label: "Africa", aliases: ["africa"] },
  OC: { label: "Oceania", aliases: ["oceania", "the pacific", "south pacific"] },
};

/** Other names people use for a country. */
const COUNTRY_ALIASES: Record<string, string[]> = {
  GB: ["uk", "england", "britain", "great britain", "scotland", "wales", "united kingdom"],
  NL: ["holland", "the netherlands"],
  CZ: ["czechia"],
  KR: ["korea"],
  TR: ["turkiye"],
  AE: ["uae", "emirates"],
  BS: ["the bahamas"],
  DO: ["dr", "dominican republic"],
  CI: ["ivory coast"],
  MK: ["macedonia"],
  MM: ["burma"],
  CV: ["cape verde"],
  TL: ["east timor"],
  VA: ["vatican"],
  PH: ["the philippines"],
};

const HOME = new Set(["WAS", "BWI"]);
const AWAY = (cc: string) => cc !== "US";

export function buildRealPlaces(geo: TripGeo, base: TripPlacesData = placesJson as unknown as TripPlacesData): RealPlaces {
  const data: TripPlacesData = {
    ...base,
    groups: { ...base.groups },
    regions: { ...base.regions },
    aliases: { ...base.aliases },
  };
  const countryName = (cc: string) => geo.countries[cc]?.[0];
  const withCities = (ccs: string[]) => ccs.filter((cc) => (geo.commercial[cc]?.length ?? 0) > 0 && geo.countries[cc]);
  const addRegion = (id: string, def: RegionDef, aliases: string[]) => {
    if (!def.countries.length) return;
    data.regions[id] = def;
    for (const a of aliases) {
      const k = norm(a);
      if (k && !(k in data.aliases)) data.aliases[k] = id;
    }
  };

  // Countries: "Morocco" = up to 6 of its cities.
  for (const cc of withCities(Object.keys(geo.countries))) {
    if (cc === "US") continue;
    const name = countryName(cc)!;
    addRegion(`country-${cc}`, { label: name, countries: [cc], maxCitiesPerCountry: 6 }, [name, ...(COUNTRY_ALIASES[cc] ?? [])]);
  }
  // Hand regions and continents: the top 2 cities per country.
  for (const [id, r] of Object.entries(HAND_REGIONS)) addRegion(id, { label: r.label, countries: withCities(r.countries), maxCitiesPerCountry: 2 }, r.aliases);
  for (const [ct, c] of Object.entries(CONTINENTS)) {
    const ccs = withCities(Object.keys(geo.countries).filter((cc) => geo.countries[cc][2] === ct && AWAY(cc)));
    addRegion(`continent-${ct}`, { label: c.label, countries: ccs, maxCitiesPerCountry: 2 }, c.aliases);
  }
  // Anywhere: each country's main city. Somewhere warm: the same, between the tropics.
  const away = withCities(Object.keys(geo.countries).filter(AWAY));
  addRegion("anywhere", { label: "Anywhere", countries: away, maxCitiesPerCountry: 1 }, ["anywhere", "somewhere", "anywhere cheap", "surprise me"]);
  const warm = away.filter((cc) => {
    const lat = geo.countries[cc][3];
    return lat != null && Math.abs(lat) <= 25;
  });
  addRegion("warm", { label: "Somewhere warm", countries: warm, maxCitiesPerCountry: 1 }, ["somewhere warm", "warm", "somewhere warm and sunny", "the beach", "a beach", "beach", "somewhere sunny"]);

  const commercial = { countries: Object.fromEntries(Object.entries(geo.commercial).map(([cc, cities]) => [cc, { airports: cities.length, cities }])) };
  const cityOf = (code: string) => {
    const k = code.toUpperCase();
    if (geo.cities[k]) return k;
    return geo.airports[k] && geo.cities[geo.airports[k]] ? geo.airports[k] : undefined;
  };
  const lookupCity: CityLookup = {
    city(code) {
      const c = cityOf(code);
      if (!c) return undefined;
      const [name, country] = geo.cities[c];
      return { code: c, country, name };
    },
  };
  const index = loadPlaces(lookupCity, data, commercial);

  // UI region tokens: the same cities the engine resolves, labelled, grouped by country.
  const regionCities: RegionCities = {};
  for (const id of Object.keys(data.regions)) {
    const resolved = index.resolve({ kind: "region", id });
    regionCities[id] = resolved.cities.map((c) => ({ code: c.city, label: geo.cities[c.city]?.[0] ?? c.city, country: c.country }));
  }
  const baseLookup = placeLookup(data, regionCities, (cc) => countryName(cc) ?? cc);

  // City names: "Lisbon" -> LIS. A name several cities share ("Portland") is a choice, unless one of them is
  // clearly the one meant: it has cached fares or is one of its country's main cities and the others aren't.
  const topCities = new Set(Object.values(geo.commercial).flat());
  const byName = new Map<string, string[]>();
  for (const [code, [name]] of Object.entries(geo.cities)) {
    if (HOME.has(code)) continue;
    const k = norm(name);
    if (!k) continue;
    (byName.get(k) ?? byName.set(k, []).get(k)!).push(code);
  }
  const score = (code: string) => (geo.cities[code][2] ? 2 : 0) + (topCities.has(code) ? 1 : 0);
  const cityMatch = (code: string, labelled: boolean): PlaceMatch => {
    const [name, cc] = geo.cities[code];
    return { ref: { kind: "cities", cities: [code] }, label: labelled ? `${name}, ${countryName(cc) ?? cc}` : name, codes: [code] };
  };
  const matchCityName = (k: string): PlaceMatch[] => {
    const codes = byName.get(k);
    if (!codes?.length) return [];
    if (codes.length === 1) return [cityMatch(codes[0], false)];
    const ranked = [...codes].sort((a, b) => score(b) - score(a));
    if (score(ranked[0]) > score(ranked[1])) return [cityMatch(ranked[0], false)];
    return ranked.slice(0, 4).map((c) => cityMatch(c, true));
  };

  const lookup: PlaceLookup = {
    match(text: string) {
      const raw = text.trim();
      const k = norm(raw);
      if (!k) return [];
      if (/^[A-Za-z]{3}$/.test(raw)) {
        // A code: groups first ("LAS" is also a group member), then a known city or airport.
        const c = cityOf(raw);
        if (c && !HOME.has(c)) return [cityMatch(c, false)];
      }
      const named = baseLookup.match(raw);
      if (named.length && !(named.length === 1 && named[0].ref.kind === "cities")) return named;
      const city = matchCityName(k);
      if (city.length) return city;
      // "the Azores" -> "azores"
      const bare = k.replace(/^the /, "");
      if (bare !== k) return lookup.match(bare);
      return [];
    },
  };

  return {
    lookup,
    index,
    data,
    cityName: (code) => geo.cities[code.toUpperCase()]?.[0] ?? geo.cities[cityOf(code) ?? ""]?.[0],
    countryName,
    hasFares: (code) => geo.cities[code]?.[2] === 1,
  };
}
