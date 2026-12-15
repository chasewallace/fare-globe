// Regions for the shared filter bar (Dec 15). Hand-made on top of the UN sub-regions in ui/data/countries.json,
// because those lump Latin America and the Caribbean together, leave Taiwan without a region and put Turkey,
// Cyprus and the Caucasus in "Western Asia". Oceania folds into Asia & Pacific (one priced country on Dec 13).
import { countryRegion } from "../countries";

export type RegionId = "na" | "carib" | "sa" | "eu" | "me" | "af" | "ap";

export const REGIONS: { id: RegionId; label: string }[] = [
  { id: "na", label: "N. America" },
  { id: "carib", label: "Caribbean" },
  { id: "sa", label: "S. America" },
  { id: "eu", label: "Europe" },
  { id: "me", label: "Middle East" },
  { id: "af", label: "Africa" },
  { id: "ap", label: "Asia & Pacific" },
];

const SOUTH_AMERICA = new Set(["AR", "BO", "BR", "CL", "CO", "EC", "FK", "GF", "GY", "PE", "PY", "SR", "UY", "VE", "GS", "BV"]);
const MEXICO_CENTRAL = new Set(["MX", "BZ", "CR", "SV", "GT", "HN", "NI", "PA"]);
/** Western Asia countries that travellers think of as Europe. */
const EUROPE_EXTRA = new Set(["TR", "CY", "GE", "AM", "AZ"]);
/** Asian countries that travellers think of as the Middle East. */
const MIDDLE_EAST_EXTRA = new Set(["IR"]);

const BY_UN: Record<string, RegionId> = {
  "Northern America": "na",
  "Northern Europe": "eu",
  "Southern Europe": "eu",
  "Eastern Europe": "eu",
  "Western Europe": "eu",
  "Western Asia": "me",
  "Northern Africa": "af",
  "Sub-Saharan Africa": "af",
  "Central Asia": "ap",
  "Southern Asia": "ap",
  "South-eastern Asia": "ap",
  "Eastern Asia": "ap",
  "Australia and New Zealand": "ap",
  Melanesia: "ap",
  Micronesia: "ap",
  Polynesia: "ap",
};

/** A country's region, or null (Antarctica). US states are North America. */
export function regionOf(cc: string): RegionId | null {
  if (cc === "TW") return "ap";
  if (EUROPE_EXTRA.has(cc)) return "eu";
  if (MIDDLE_EAST_EXTRA.has(cc)) return "me";
  if (SOUTH_AMERICA.has(cc)) return "sa";
  if (MEXICO_CENTRAL.has(cc)) return "na";
  const un = countryRegion(cc);
  if (un === "Latin America and the Caribbean") return "carib";
  return BY_UN[un] ?? null;
}

export const regionLabel = (id: RegionId) => REGIONS.find((r) => r.id === id)?.label ?? id;
