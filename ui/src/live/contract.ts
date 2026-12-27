// The live-check contract (Audit 4, 5.3). The body of api/live.ts must match it. Owned by Data.
export type LiveOp = "list" | "returns" | "sellers" | "calendar" | "sweep" | "rail";
export type LiveStatus = "live" | "none" | "busy" | "limit" | "off" | "denied" | "bad" | "error";
export interface LiveRequest {
  op: LiveOp; from: string[]; to: string[]; adults: number;
  out: string; back?: string;                   // calendar: the first and last day to price
  nights?: number; stops?: 2; noBasic?: true;   // noBasic only when both ends are in the US (C53)
  next?: string;                                // departure_token for returns, booking_token for sellers
}
export interface LiveLeg { from: string; to: string; departs: string; arrives: string; minutes: number; airline: string; number: string; layover: number | null }
export interface LiveAnswer {
  status: LiveStatus; checkedAt?: string;
  left?: number; nextAt?: number | null;        // C42
  usual?: [number, number]; google?: string;    // Google's range, and its own link to this search
  flights?: { price: number; next: string | null; legs: LiveLeg[] }[];
  days?: { out: string; back: string | null; price: number; from: string | null }[];   // calendar, already merged (3.4)
}
