// Shared list filters (Dec 15, Chase: "we need good filtering if we're going to aggregate all this data";
// "really really smart"). One set, kept on this device, used by every list: Anywhere, Dates, Countries,
// Countries per dollar, Fewest days off and Surprise me. Dates are NOT part of it: each tab keeps its own
// dates (main.ts). Filters only hide or reorder stored real trips; nothing is estimated.
//
// Design picked by an agent debate (task notes, debate/r2-moderator.md): Where, Regions, Length, Price and a
// per-screen Sort whose active chip flips direction; no presets; a default never counts as a filter.
import { formatPrice } from "../format";
import { regionLabel, regionOf, REGIONS, type RegionId } from "./regions";

export type CountriesPick = "any" | 1 | 2 | 3; // 3 = three or more
export type Where = "all" | "intl" | "us";
export type Scope = "anywhere" | "dates" | "country" | "board" | "daysoff";
export type SortGroup = "list" | "country" | "board";
export type ListSortKey = "price" | "perMile" | "distance";
export type CountrySortKey = "az" | "price" | "wishlist";
export type BoardSortKey = "score" | "price" | "perMile";
export interface SortPick<K extends string = string> {
  key: K;
  /** highest (or farthest) first */
  desc: boolean;
}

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
  /** everywhere, trips abroad only, or US states only */
  where: Where;
  /** regions to keep; empty = all */
  regions: RegionId[];
  /** Anywhere and Dates lists */
  listSort: SortPick<ListSortKey>;
  /** Countries tab */
  countrySort: SortPick<CountrySortKey>;
  /** Countries per dollar */
  boardSort: SortPick<BoardSortKey>;
}

/** Up to 3 weeks by default, so a 59-night trip doesn't top a list unless asked for. */
export const DEFAULT_FILTERS: Readonly<Filters> = Object.freeze({
  minNights: null,
  maxNights: 21,
  maxPrice: null,
  countries: "any",
  hideUnpriced: false,
  where: "all",
  regions: [],
  listSort: { key: "price", desc: false },
  countrySort: { key: "az", desc: false },
  boardSort: { key: "score", desc: true },
}) as Readonly<Filters>;

/** A fresh copy of the defaults (Reset). */
export const defaultFilters = (): Filters => ({
  ...DEFAULT_FILTERS,
  regions: [],
  listSort: { ...DEFAULT_FILTERS.listSort },
  countrySort: { ...DEFAULT_FILTERS.countrySort },
  boardSort: { ...DEFAULT_FILTERS.boardSort },
});

export const FILTERS_KEY = "antipode.filters.v1";

/** The Length row: one tap sets both ends. */
export const LENGTHS: { id: string; min: number | null; max: number | null; label: string }[] = [
  { id: "21", min: null, max: 21, label: "Up to 3 wks" },
  { id: "2-4", min: 2, max: 4, label: "2–4 nights" },
  { id: "5-10", min: 5, max: 10, label: "5–10 nights" },
  { id: "any", min: null, max: null, label: "Any length" },
];
export const MAX_PRICES: (number | null)[] = [null, 500, 1000, 1500];
export const COUNTRY_PICKS: CountriesPick[] = ["any", 1, 2, 3];
export const WHERES: { id: Where; label: string }[] = [
  { id: "all", label: "Everywhere" },
  { id: "intl", label: "International" },
  { id: "us", label: "US only" },
];

export interface SortOption {
  key: string;
  label: string;
  /** tapping it again flips the direction */
  flips: boolean;
  /** direction when first picked */
  desc: boolean;
  /** words for each direction: [low first, high first] */
  words?: [string, string];
}
const LOW_HIGH: [string, string] = ["lowest first", "highest first"];
export const SORTS: Record<SortGroup, SortOption[]> = {
  list: [
    { key: "price", label: "Price", flips: true, desc: false, words: LOW_HIGH },
    { key: "perMile", label: "Price per mile", flips: true, desc: false, words: LOW_HIGH },
    { key: "distance", label: "Distance", flips: true, desc: true, words: ["nearest first", "farthest first"] },
  ],
  country: [
    { key: "az", label: "A–Z", flips: false, desc: false },
    { key: "price", label: "Price", flips: true, desc: false, words: LOW_HIGH },
    { key: "wishlist", label: "Wishlist first", flips: false, desc: false },
  ],
  board: [
    { key: "score", label: "Score", flips: false, desc: true },
    { key: "price", label: "Price", flips: true, desc: false, words: LOW_HIGH },
    { key: "perMile", label: "Price per mile", flips: true, desc: false, words: LOW_HIGH },
  ],
};
const SORT_FIELD: Record<SortGroup, "listSort" | "countrySort" | "boardSort"> = { list: "listSort", country: "countrySort", board: "boardSort" };

/** The sort a screen uses, or null (Fewest days off keeps its own). */
export function sortGroup(scope: Scope): SortGroup | null {
  if (scope === "anywhere" || scope === "dates") return "list";
  if (scope === "country") return "country";
  if (scope === "board") return "board";
  return null;
}
export const sortOf = (f: Pick<Filters, "listSort" | "countrySort" | "boardSort">, g: SortGroup): SortPick => f[SORT_FIELD[g]];
const sameSort = (a: SortPick, b: SortPick) => a.key === b.key && a.desc === b.desc;
const setSort = (f: Filters, g: SortGroup, s: SortPick) => ((f as unknown as Record<string, SortPick>)[SORT_FIELD[g]] = s);

/** "Price per mile, lowest first", "A–Z" */
export function sortText(g: SortGroup, s: SortPick): string {
  const o = SORTS[g].find((x) => x.key === s.key);
  if (!o) return "";
  return o.words ? `${o.label}, ${o.words[s.desc ? 1 : 0]}` : o.label;
}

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
export function fitsTrip(
  f: Pick<Filters, "minNights" | "maxNights" | "maxPrice">,
  t: { depart: string | null | undefined; return: string | null | undefined; price: number },
): boolean {
  return fitsNights(f, t.depart, t.return) && fitsPrice(f, t.price);
}

export function fitsCountries(f: Pick<Filters, "countries">, n: number): boolean {
  if (f.countries === "any") return true;
  return f.countries === 3 ? n >= 3 : n === f.countries;
}

/**
 * Where and Regions. A US state row (`state` set) is domestic and in North America; a trip abroad matches a
 * region when any of its countries is in it (a multi-country trip counts for each stop).
 */
export function fitsPlace(f: Pick<Filters, "where" | "regions">, t: { state?: string | null; countries: string[] }): boolean {
  const domestic = !!t.state;
  if (f.where === "us" && !domestic) return false;
  if (f.where === "intl" && domestic) return false;
  if (!f.regions.length) return true;
  const ids = domestic ? ["na"] : t.countries.map(regionOf);
  return ids.some((id) => id != null && f.regions.includes(id as RegionId));
}

const nightOrNull = (v: unknown, max = 365) => (v === null ? null : Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : undefined);

function parseSort<K extends string>(g: SortGroup, v: unknown, d: SortPick<K>): SortPick<K> {
  if (!v || typeof v !== "object") return { ...d };
  const o = v as Record<string, unknown>;
  const opt = SORTS[g].find((x) => x.key === o.key);
  if (!opt) return { ...d };
  return { key: opt.key as K, desc: opt.flips ? o.desc === true : opt.desc };
}

/** Saved filters (or the defaults). `legacyBudget` is the budget dial's old saved value, used once. */
export function loadFilters(s: Pick<Storage, "getItem"> | null, legacyBudget: number | null = null): Filters {
  let p: Record<string, unknown> | null = null;
  try {
    p = JSON.parse(s?.getItem(FILTERS_KEY) ?? "null");
  } catch {
    p = null;
  }
  const d: Filters = { ...defaultFilters(), maxPrice: legacyBudget };
  if (!p || typeof p !== "object") return d;
  const minNights = nightOrNull(p.minNights);
  const maxNights = nightOrNull(p.maxNights);
  const maxPrice = p.maxPrice === null ? null : typeof p.maxPrice === "number" && Number.isFinite(p.maxPrice) && p.maxPrice > 0 ? p.maxPrice : undefined;
  // PR 65 kept the Countries tab order as `sort: "az" | "price" | "wishlist"`.
  const legacySort = typeof p.sort === "string" ? { key: p.sort, desc: false } : undefined;
  const regs = Array.isArray(p.regions) ? (p.regions as unknown[]) : [];
  const out: Filters = {
    minNights: minNights === undefined ? d.minNights : minNights,
    maxNights: maxNights === undefined ? d.maxNights : maxNights,
    maxPrice: maxPrice === undefined ? d.maxPrice : maxPrice,
    countries: COUNTRY_PICKS.includes(p.countries as CountriesPick) ? (p.countries as CountriesPick) : d.countries,
    hideUnpriced: p.hideUnpriced === true,
    where: WHERES.some((w) => w.id === p!.where) ? (p.where as Where) : d.where,
    regions: REGIONS.map((r) => r.id).filter((id) => regs.includes(id)),
    listSort: parseSort("list", p.listSort, d.listSort),
    countrySort: parseSort("country", p.countrySort ?? legacySort, d.countrySort),
    boardSort: parseSort("board", p.boardSort, d.boardSort),
  };
  if (out.minNights != null && out.maxNights != null && out.minNights > out.maxNights) out.minNights = null;
  if (out.where === "us") out.regions = [];
  return out;
}

export function saveFilters(s: Pick<Storage, "setItem"> | null, f: Filters) {
  try {
    s?.setItem(FILTERS_KEY, JSON.stringify(f));
  } catch {
    /* private mode: the filters last for this visit */
  }
}

/**
 * One chip tapped: key and its data-val ("any" = no limit). Sort chips carry "group:key"; tapping the active
 * sort flips its direction. Picking a region while on "US only" switches to International.
 */
export function setFilter(f: Filters, key: string, raw: string | undefined): Filters {
  const num = raw === "any" || raw == null || raw === "" ? null : Number(raw);
  const next: Filters = { ...f, regions: [...f.regions] };
  switch (key) {
    case "length": {
      const l = LENGTHS.find((x) => x.id === raw) ?? LENGTHS[0];
      next.minNights = l.min;
      next.maxNights = l.max;
      break;
    }
    case "minNights":
      next.minNights = num;
      if (num != null && next.maxNights != null && next.maxNights < num) next.maxNights = num;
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
    case "where":
      next.where = WHERES.some((w) => w.id === raw) ? (raw as Where) : "all";
      if (next.where === "us") next.regions = [];
      break;
    case "region": {
      const id = REGIONS.find((r) => r.id === raw)?.id;
      if (!id) {
        next.regions = [];
        break;
      }
      const had = next.regions.includes(id);
      next.regions = REGIONS.map((r) => r.id).filter((x) => (x === id ? !had : next.regions.includes(x)));
      if (next.regions.length && next.where === "us") next.where = "intl";
      break;
    }
    case "sort": {
      const [g, k] = (raw ?? "").split(":") as [SortGroup, string];
      const opt = SORTS[g]?.find((x) => x.key === k);
      if (!opt) break;
      const cur = sortOf(f, g);
      setSort(next, g, { key: k, desc: cur.key === k ? (opt.flips ? !cur.desc : cur.desc) : opt.desc });
      break;
    }
  }
  return next;
}

const sameRegions = (a: readonly RegionId[], b: readonly RegionId[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Every filter and sort at its default (all screens). */
export function isDefault(f: Filters): boolean {
  const d = DEFAULT_FILTERS;
  return (
    f.minNights === d.minNights &&
    f.maxNights === d.maxNights &&
    f.maxPrice === d.maxPrice &&
    f.countries === d.countries &&
    f.hideUnpriced === d.hideUnpriced &&
    f.where === d.where &&
    sameRegions(f.regions, d.regions) &&
    sameSort(f.listSort, d.listSort) &&
    sameSort(f.countrySort, d.countrySort) &&
    sameSort(f.boardSort, d.boardSort)
  );
}

/** "Up to 3 wks", "7–14 nights", "14+ nights", "Any length". */
export function nightsText(f: Pick<Filters, "minNights" | "maxNights">): string {
  const { minNights: lo, maxNights: hi } = f;
  if (lo == null && hi == null) return "Any length";
  if (lo == null) return hi === 21 ? "Up to 3 wks" : `Up to ${hi} nights`;
  if (hi == null) return `${lo}+ nights`;
  return lo === hi ? `${lo} nights` : `${lo}–${hi} nights`;
}

export const countriesText = (c: CountriesPick) => (c === "any" ? "" : c === 3 ? "3+ countries" : c === 1 ? "1 country" : "2 countries");

export function regionsText(ids: readonly RegionId[]): string {
  if (!ids.length) return "";
  return ids.length <= 2 ? ids.map(regionLabel).join(", ") : `${ids.length} regions`;
}

export type PartKey = "where" | "regions" | "length" | "price" | "countries" | "hideUnpriced" | "sort";
export interface Part {
  key: PartKey;
  text: string;
}

/** Which filters a screen offers. The board ranks trips abroad only, so it has no Where. */
export const offers = (scope: Scope) => ({
  where: scope !== "board",
  countries: scope === "board",
  hideUnpriced: scope === "country",
});

/** Where and Regions as a screen applies them (the board ignores Where). */
export const placeFor = (f: Filters, scope: Scope): Pick<Filters, "where" | "regions"> => (offers(scope).where ? f : { where: "all", regions: f.regions });

/**
 * What differs from the defaults on this screen, as short phrases. Drives the Filters count, the closed bar's
 * chips and Reset, so a default never shows as a filter (the PR 65 bar counted "Up to 21 nights").
 */
export function changedParts(f: Filters, scope: Scope): Part[] {
  const d = DEFAULT_FILTERS;
  const o = offers(scope);
  const out: Part[] = [];
  if (o.where && f.where !== d.where) out.push({ key: "where", text: WHERES.find((w) => w.id === f.where)!.label });
  if (f.regions.length) out.push({ key: "regions", text: regionsText(f.regions) });
  if (f.minNights !== d.minNights || f.maxNights !== d.maxNights) out.push({ key: "length", text: nightsText(f) });
  if (f.maxPrice !== d.maxPrice && f.maxPrice != null) out.push({ key: "price", text: `Up to ${formatPrice(f.maxPrice)}` });
  if (o.countries && f.countries !== d.countries) out.push({ key: "countries", text: countriesText(f.countries) });
  if (o.hideUnpriced && f.hideUnpriced) out.push({ key: "hideUnpriced", text: "With fares only" });
  const g = sortGroup(scope);
  if (g && !sameSort(sortOf(f, g), sortOf(DEFAULT_FILTERS, g))) out.push({ key: "sort", text: sortText(g, sortOf(f, g)) });
  return out;
}

/** The filters (not the sort) this screen counts. */
export const filterCount = (f: Filters, scope: Scope) => changedParts(f, scope).filter((p) => p.key !== "sort").length;

/** One chip's x: put that filter back to its default. "anyLength" lifts the length limit altogether. */
export function clearPart(f: Filters, key: string, scope: Scope): Filters {
  const d = DEFAULT_FILTERS;
  const next: Filters = { ...f, regions: [...f.regions] };
  switch (key) {
    case "where":
      next.where = d.where;
      break;
    case "regions":
      next.regions = [];
      break;
    case "length":
      next.minNights = d.minNights;
      next.maxNights = d.maxNights;
      break;
    case "anyLength":
      next.minNights = null;
      next.maxNights = null;
      break;
    case "price":
      next.maxPrice = d.maxPrice;
      break;
    case "countries":
      next.countries = d.countries;
      break;
    case "hideUnpriced":
      next.hideUnpriced = d.hideUnpriced;
      break;
    case "sort": {
      const g = sortGroup(scope);
      if (g) setSort(next, g, { ...sortOf(d, g) });
      break;
    }
  }
  return next;
}
