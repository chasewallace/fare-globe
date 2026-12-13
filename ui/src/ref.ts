// Static reference data bundled with the app: US-passport entry rules per country, and airline
// stopover programs. Every entry names its source, a URL and the date it was checked; anything a
// source doesn't cover stays unknown (ui/scripts/make-ref.mjs builds countries-ref.json).
import refData from "../data/countries-ref.json";
import programsData from "../data/stopover-programs.json";
import type { StopoverProgram } from "./rules";

export type VisaKind = "visa-free" | "eta" | "evisa" | "on-arrival" | "required" | "unknown";

export interface Sourced {
  source: string;
  url: string;
  checkedOn: string; // YYYY-MM-DD
}

export interface CountryRef {
  visa?: { kind: VisaKind; stay?: string; note?: string } & Sourced;
  bestMonths?: { months: number[] } & Sourced; // 1..12
}

const ref = (refData as unknown as { countries: Record<string, CountryRef> }).countries;
export const countryRef = (cc: string): CountryRef | undefined => ref[cc];
export const stopoverPrograms = (): StopoverProgram[] => (programsData as unknown as { programs: StopoverProgram[] }).programs;

/** Badge text for a US passport: "Visa-free · 90 days", "ETA needed · 90 days", "Unknown". */
export function visaText(v: CountryRef["visa"] | undefined): string {
  if (!v) return "Unknown";
  const stay = v.stay ? ` · ${v.stay}` : "";
  switch (v.kind) {
    case "visa-free":
      return `Visa-free${stay}`;
    case "eta":
      return `Online travel authorization${stay}`;
    case "evisa":
      return `eVisa${stay}`;
    case "on-arrival":
      return `Visa on arrival${stay}`;
    case "required":
      return "Visa required";
    default:
      return "Unknown";
  }
}
