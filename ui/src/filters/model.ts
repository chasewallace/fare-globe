// Shared list filters (Dec 15, Chase: "we need good filtering if we're going to aggregate all this data").
// One set, kept on this device, used by every list: Anywhere, Dates, Countries, Countries per dollar,
// Fewest days off and Surprise me. Dates are NOT part of it: each tab keeps its own dates (main.ts).
// Filters only hide stored real trips; nothing is estimated.
import { formatPrice } from "../format";

export type CountriesPick = "any" | 1 | 2 | 3; // 3 = three or more
export type CountrySort = "az" | "price" | "wishlist";
export type Scope = "anywhere" | "dates" | "country" | "board" | "daysoff";

export interface Filters {
  /** fewest nights away; null = no minimum */
  minNights: number | null;
  /** most nights away; null = no maximum */
  maxNights: number | null;
  /** most to spend on the whole trip (the budget dial's value); null = any price */
  maxPrice: number | null;
  /** destination countries per trip (Countries per dollar) */
  countries: CountriesPick;
  /** Countries tab: leave out countries with no trip that fits */
  hideUnpriced: boolean;
  /** Countries tab order */
  sort: CountrySort;
}

/** Up to 3 weeks by default, so a 59-night trip doesn't top a list unless asked for. */
export const DEFAULT_FILTERS: Readonly<Filters> = Object.freeze({
  minNights: null,
  maxNights: 21,
  maxPrice: null,
  countries: "any",
  hideUnpriced: false,
  sort: "az",
});

export const FILTERS_KEY = "antipode.filters.v1";
export const MIN_NIGHTS: (number | null)[] = [null, 2, 4, 7, 10, 14];
export const MAX_NIGHTS: (number | null)[] = [4, 7, 10, 14, 21, 30, null];
export const MAX_PRICES: (number | null)[] = [null, 500, 750, 1000, 1500, 2000];
export const COUNTRY_PICKS: CountriesPick[] = ["any", 1, 2, 3];
export const SORTS: { id: CountrySort; label: string }[] = [
  { id: "az", label: "A–Z" },
  { id: "price", label: "Cheapest" },
  { id: "wishlist", label: "Wishlist first" },
];

const DAY_MS = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY_MS);

/** Nights between two days, or null when either is missing. */
export function nightsOf(depart: string | null | undefined, ret: string | null | undefined): number | null {
  if (!depart || !ret || !ISO.test(depart) || !ISO.test(ret)) return null;
  return dayNum(ret) - dayNum(depart);
}

export function fitsNights(f: Pick<Filters, "minNights" | "maxNights">, depart: string | null | undefined, ret: string | null | undefined): boolean {
  if (f.minNights == null && f.maxNights == null) return true;
  const n = nightsOf(depart, ret);
  if (n == null) return false;
  return (f.minNights == null || n >= f.minNights) && (f.maxNights == null || n <= f.maxNights);
}

export const fitsPrice = (f: Pick<Filters, "maxPrice">, price: number | null | undefined) => f.maxPrice == null || (price != null && price <= f.maxPrice);

/** Trip length and price (the filters every list shares). */
export function fitsTrip(f: Filters, t: { depart: string | null | undefined; return: string | null | undefined; price: number }): boolean {
  return fitsNights(f, t.depart, t.return) && fitsPrice(f, t.price);
}

export function fitsCountries(f: Pick<Filters, "countries">, n: number): boolean {
  if (f.countries === "any") return true;
  return f.countries === 3 ? n >= 3 : n === f.countries;
}

const nightOrNull = (v: unknown, max = 365) => (v === null ? null : Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : undefined);

/** Saved filters (or the defaults). `legacyBudget` is the budget dial's old saved value, used once. */
export function loadFilters(s: Pick<Storage, "getItem"> | null, legacyBudget: number | null = null): Filters {
  let p: Record<string, unknown> | null = null;
  try {
    p = JSON.parse(s?.getItem(FILTERS_KEY) ?? "null");
  } catch {
    p = null;
  }
  const d: Filters = { ...DEFAULT_FILTERS, maxPrice: legacyBudget };
  if (!p || typeof p !== "object") return d;
  const minNights = nightOrNull(p.minNights);
  const maxNights = nightOrNull(p.maxNights);
  const maxPrice = p.maxPrice === null ? null : typeof p.maxPrice === "number" && Number.isFinite(p.maxPrice) && p.maxPrice > 0 ? p.maxPrice : undefined;
  const out: Filters = {
    minNights: minNights === undefined ? d.minNights : minNights,
    maxNights: maxNights === undefined ? d.maxNights : maxNights,
    maxPrice: maxPrice === undefined ? d.maxPrice : maxPrice,
    countries: COUNTRY_PICKS.includes(p.countries as CountriesPick) ? (p.countries as CountriesPick) : d.countries,
    hideUnpriced: p.hideUnpriced === true,
    sort: SORTS.some((x) => x.id === p!.sort) ? (p.sort as CountrySort) : d.sort,
  };
  if (out.minNights != null && out.maxNights != null && out.minNights > out.maxNights) out.minNights = null;
  return out;
}

export function saveFilters(s: Pick<Storage, "setItem"> | null, f: Filters) {
  try {
    s?.setItem(FILTERS_KEY, JSON.stringify(f));
  } catch {
    /* private mode: the filters last for this visit */
  }
}

/** One chip tapped: key and its data-val ("any" = no limit). Min and max never cross. */
export function setFilter(f: Filters, key: string, raw: string | undefined): Filters {
  const num = raw === "any" || raw == null || raw === "" ? null : Number(raw);
  const next = { ...f };
  switch (key) {
    case "minNights":
      next.minNights = num;
      if (num != null && next.maxNights != null && next.maxNights < num) next.maxNights = MAX_NIGHTS.find((x) => x == null || x >= num) ?? null;
      break;
    case "maxNights":
      next.maxNights = num;
      if (num != null && next.minNights != null && next.minNights > num) next.minNights = null;
      break;
    case "maxPrice":
      next.maxPrice = num;
      break;
    case "countries":
      next.countries = num == null ? "any" : (Math.min(3, Math.max(1, num)) as CountriesPick);
      break;
    case "hideUnpriced":
      next.hideUnpriced = raw === "1";
      break;
    case "sort":
      next.sort = SORTS.some((x) => x.id === raw) ? (raw as CountrySort) : "az";
      break;
  }
  return next;
}

export const isDefault = (f: Filters) => (Object.keys(DEFAULT_FILTERS) as (keyof Filters)[]).every((k) => f[k] === DEFAULT_FILTERS[k]);

/** "Up to 21 nights", "7–14 nights", "14+ nights", "" for any length. */
export function nightsText(f: Pick<Filters, "minNights" | "maxNights">): string {
  const { minNights: lo, maxNights: hi } = f;
  if (lo == null && hi == null) return "";
  if (lo == null) return `Up to ${hi} nights`;
  if (hi == null) return `${lo}+ nights`;
  return lo === hi ? `${lo} nights` : `${lo}–${hi} nights`;
}

export const countriesText = (c: CountriesPick) => (c === "any" ? "" : c === 3 ? "3+ countries" : c === 1 ? "1 country" : "2 countries");

/** The filters in effect on a screen, as short phrases (what the bar shows while closed). */
export function activeParts(f: Filters, scope: Scope): string[] {
  const out: string[] = [];
  const n = nightsText(f);
  if (n) out.push(n);
  if (f.maxPrice != null) out.push(`Up to ${formatPrice(f.maxPrice)}`);
  if (scope === "board" && f.countries !== "any") out.push(countriesText(f.countries));
  if (scope === "country" && f.hideUnpriced) out.push("With fares only");
  return out;
}
