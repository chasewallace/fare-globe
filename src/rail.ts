// Amtrak from Washington Union Station (Audit 4, section 2). Links only: nothing here holds or guesses a price.
// 13 of these codes are flight codes too, and 7 of those mean somewhere else: BAL is Batman, in Turkey.
// Write a station as "rail:WAS" anywhere it could meet a flight code, and never look one up in geo.json.
export const STATIONS = [
  { code: "NYP", city: "New York", state: "NY" }, { code: "PHL", city: "Philadelphia", state: "PA" },
  { code: "BOS", city: "Boston", state: "MA" }, { code: "BAL", city: "Baltimore", state: "MD" },
  { code: "BWI", city: "BWI Airport", state: "MD" }, { code: "WIL", city: "Wilmington", state: "DE" },
  { code: "NWK", city: "Newark", state: "NJ" }, { code: "MET", city: "Metropark", state: "NJ" },
  { code: "STM", city: "Stamford", state: "CT" }, { code: "NHV", city: "New Haven", state: "CT" },
  { code: "PVD", city: "Providence", state: "RI" }, { code: "RVR", city: "Richmond", state: "VA" },
  { code: "NFK", city: "Norfolk", state: "VA" }, { code: "RGH", city: "Raleigh", state: "NC" },
  { code: "CLT", city: "Charlotte", state: "NC" }, { code: "HAR", city: "Harrisburg", state: "PA" },
] as const;

/** Amtrak's own pre-filled search. One direction, one traveler: the page ignores a second date and a passenger count. */
export function amtrakUrl(from: string, to: string, date: string): string | null {
  const known = (c: string) => c === "WAS" || STATIONS.some((s) => s.code === c);
  if (from === to || !known(from) || !known(to) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const list = (v: string) => JSON.stringify([v]);
  return `https://www.amtrak.com/tickets/departure.html?${new URLSearchParams({
    service_date: list(date), from_ticketing_stop_time_id: list(from), to_ticketing_stop_time_id: list(to) })}`;
}

// ---- What the `By train` rows need (Audit 4, 2.5; C149, C151, C152). Zero searches, never a price. ----

export type Station = (typeof STATIONS)[number];
/** Union Station. Amtrak's code; the flight code WAS means all of DC's airports, so the key is always railKey("WAS"). */
export const HOME_STATION = "WAS";
/** The ten states a `By train` row can appear in, in the order of the Northeast Corridor and south. */
export const RAIL_STATES = ["NY", "PA", "MA", "NJ", "CT", "RI", "DE", "MD", "VA", "NC"] as const;
/** `Amtrak's recent fares from Washington ↗`: a link only. Its terms ban copying the page. */
export const AMTRAK_RECENT_FARES_URL = "https://www.amtrak.com/trains-from-washington-dc";

/** "rail:NYP": how a station is written anywhere it could meet a flight code (keys, addresses, saved trips). */
export const railKey = (code: string) => `rail:${code}`;
/** The station code inside a rail key, or null for anything else (a flight code, a bad key). */
export function stationOfKey(key: string): string | null {
  const m = /^rail:([A-Z]{3})$/.exec(key);
  return m && (m[1] === HOME_STATION || STATIONS.some((s) => s.code === m[1])) ? m[1] : null;
}
export const isRailKey = (key: string) => stationOfKey(key) !== null;

/** The stations for a US state code ("MD" gives Baltimore and BWI Airport). Empty for any other state. */
export const stationsFor = (state: string): Station[] => STATIONS.filter((s) => s.state === state.toUpperCase());
export const hasTrains = (state: string) => stationsFor(state).length > 0;

/** One `By train` row: two links, because Amtrak's page takes one date. No date picked: null ("Pick a date"). */
export interface TrainLinks {
  station: Station;
  key: string;
  /** Union Station to the station, on the day out */
  out: string | null;
  /** the station to Union Station, on the day home; null on a one-way or with no day home */
  home: string | null;
}
export function trainLinks(station: Station, out: string | null | undefined, back: string | null | undefined): TrainLinks {
  return {
    station,
    key: railKey(station.code),
    out: out ? amtrakUrl(HOME_STATION, station.code, out) : null,
    home: back ? amtrakUrl(station.code, HOME_STATION, back) : null,
  };
}
/** Every `By train` row for a state card, one per station. */
export const trainRows = (state: string, out: string | null | undefined, back: string | null | undefined) =>
  stationsFor(state).map((s) => trainLinks(s, out, back));
