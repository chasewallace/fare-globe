// Hard rejects (docs/antipode-v1.md). Part 2 placeholder: accepts everything; rules land with their tests.
import type { Geo } from "./geo";
import type { Fare } from "./types";

export type RejectReason = "under-min-price" | "too-fast" | "past-date" | "bad-iata";

export function rejectReason(_f: Fare, _geo: Geo, _now: number): RejectReason | null {
  return null;
}
