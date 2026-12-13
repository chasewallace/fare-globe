// Stitched two-ticket rungs (docs/antipode-v1.md). Part 2 placeholder: none yet; the rule lands with its tests.
import type { Stitched as ApiStitched } from "../ui/src/types";
import type { TripCtx } from "./trips";

export type { ApiStitched };

export function buildStitched(_ctx: TripCtx): Map<string, ApiStitched[]> {
  return new Map();
}
