// Country names, short pill names and regions (static, bundled).
import data from "../data/countries.json";

export interface CountryInfo {
  cc: string;
  a3: string;
  name: string;
  short: string;
  region: string;
}

const list = (data as { countries: CountryInfo[] }).countries;
const byCc = new Map(list.map((c) => [c.cc, c]));
const byA3 = new Map(list.map((c) => [c.a3, c]));

export const allCountries = (): CountryInfo[] => list;
export const countryInfo = (cc: string): CountryInfo | undefined => byCc.get(cc);
export const countryName = (cc: string): string => byCc.get(cc)?.name ?? cc;
export const countryShort = (cc: string): string => byCc.get(cc)?.short ?? countryName(cc);
export const countryRegion = (cc: string): string => byCc.get(cc)?.region ?? "";
/** Accepts ISO alpha-2 or alpha-3; returns alpha-2 or null. */
export function toIso2(code: string): string | null {
  const c = code.trim().toUpperCase();
  if (c.length === 2 && byCc.has(c)) return c;
  if (c.length === 3) return byA3.get(c)?.cc ?? null;
  return null;
}
/** The origin and US territories are never fare destinations ("international only"). */
export const NOT_A_DESTINATION = new Set(["US", "PR", "VI", "GU", "AS", "MP", "UM"]);
