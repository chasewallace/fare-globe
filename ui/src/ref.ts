// Static reference data bundled with the app: US-passport entry rules + best months per country,
// and airline stopover programs. Every entry names its source; unknown stays unknown.
import refData from "../data/countries-ref.json";
import programsData from "../data/stopover-programs.json";
import type { StopoverProgram } from "./rules";

export type VisaKind = "visa-free" | "evisa" | "on-arrival" | "required" | "unknown";

export interface CountryRef {
  visa?: { kind: VisaKind; days?: number | null; note?: string; source: string };
  bestMonths?: { months: number[]; source: string }; // 1..12
}

const ref = (refData as { countries: Record<string, CountryRef> }).countries;
export const countryRef = (cc: string): CountryRef | undefined => ref[cc];
export const stopoverPrograms = (): StopoverProgram[] => (programsData as { programs: StopoverProgram[] }).programs;

export function visaText(v: NonNullable<CountryRef["visa"]>): string | null {
  const days = v.days ? ` · ${v.days} days` : "";
  switch (v.kind) {
    case "visa-free":
      return `Visa-free${days}`;
    case "evisa":
      return `eVisa${days}`;
    case "on-arrival":
      return `Visa on arrival${days}`;
    case "required":
      return "Visa required";
    default:
      return null;
  }
}
