// The 50 US states (postal code, Census FIPS code, name). Shared by the state fare export (src/states.ts),
// the city -> state table builder (scripts/build-us-states.ts) and the UI (ui/src/states.ts).
// DC and the territories are not states: DC is home, and PR/VI/GU/AS/MP stay out (feature: 50 states).

export interface UsState {
  code: string; // USPS postal code, e.g. "CA"
  fips: string; // Census FIPS state code, the id in us-atlas, e.g. "06"
  name: string;
}

export const US_STATES: readonly UsState[] = [
  { code: "AL", fips: "01", name: "Alabama" },
  { code: "AK", fips: "02", name: "Alaska" },
  { code: "AZ", fips: "04", name: "Arizona" },
  { code: "AR", fips: "05", name: "Arkansas" },
  { code: "CA", fips: "06", name: "California" },
  { code: "CO", fips: "08", name: "Colorado" },
  { code: "CT", fips: "09", name: "Connecticut" },
  { code: "DE", fips: "10", name: "Delaware" },
  { code: "FL", fips: "12", name: "Florida" },
  { code: "GA", fips: "13", name: "Georgia" },
  { code: "HI", fips: "15", name: "Hawaii" },
  { code: "ID", fips: "16", name: "Idaho" },
  { code: "IL", fips: "17", name: "Illinois" },
  { code: "IN", fips: "18", name: "Indiana" },
  { code: "IA", fips: "19", name: "Iowa" },
  { code: "KS", fips: "20", name: "Kansas" },
  { code: "KY", fips: "21", name: "Kentucky" },
  { code: "LA", fips: "22", name: "Louisiana" },
  { code: "ME", fips: "23", name: "Maine" },
  { code: "MD", fips: "24", name: "Maryland" },
  { code: "MA", fips: "25", name: "Massachusetts" },
  { code: "MI", fips: "26", name: "Michigan" },
  { code: "MN", fips: "27", name: "Minnesota" },
  { code: "MS", fips: "28", name: "Mississippi" },
  { code: "MO", fips: "29", name: "Missouri" },
  { code: "MT", fips: "30", name: "Montana" },
  { code: "NE", fips: "31", name: "Nebraska" },
  { code: "NV", fips: "32", name: "Nevada" },
  { code: "NH", fips: "33", name: "New Hampshire" },
  { code: "NJ", fips: "34", name: "New Jersey" },
  { code: "NM", fips: "35", name: "New Mexico" },
  { code: "NY", fips: "36", name: "New York" },
  { code: "NC", fips: "37", name: "North Carolina" },
  { code: "ND", fips: "38", name: "North Dakota" },
  { code: "OH", fips: "39", name: "Ohio" },
  { code: "OK", fips: "40", name: "Oklahoma" },
  { code: "OR", fips: "41", name: "Oregon" },
  { code: "PA", fips: "42", name: "Pennsylvania" },
  { code: "RI", fips: "44", name: "Rhode Island" },
  { code: "SC", fips: "45", name: "South Carolina" },
  { code: "SD", fips: "46", name: "South Dakota" },
  { code: "TN", fips: "47", name: "Tennessee" },
  { code: "TX", fips: "48", name: "Texas" },
  { code: "UT", fips: "49", name: "Utah" },
  { code: "VT", fips: "50", name: "Vermont" },
  { code: "VA", fips: "51", name: "Virginia" },
  { code: "WA", fips: "53", name: "Washington" },
  { code: "WV", fips: "54", name: "West Virginia" },
  { code: "WI", fips: "55", name: "Wisconsin" },
  { code: "WY", fips: "56", name: "Wyoming" },
];

const byCode = new Map(US_STATES.map((s) => [s.code, s]));
export const isUsState = (code: string): boolean => byCode.has(code);
export const usStateName = (code: string): string => byCode.get(code)?.name ?? code;
