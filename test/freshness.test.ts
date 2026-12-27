import { expect, it } from "vitest";
import { ageDays, ageTier, byFitThenFresh, freshFirst, isShowable } from "../src/freshness";
const now = Date.UTC(2026, 11, 27, 12), d = (n: number) => new Date(now - n * 86_400_000).toISOString();
it("ages by days, and undated is never fresh", () => {
  expect([ageTier(d(0), now), ageTier(d(3), now), ageTier(d(3.1), now), ageTier(d(7), now), ageTier(d(7.1), now), ageTier(undefined, now)]).toEqual([0, 0, 1, 1, 2, 2]);
  expect([ageDays(d(2.5), now), isShowable("nope", now)]).toEqual([2, false]);
});
it("a fresh price beats an older cheaper one, and fit comes first", () => {
  const old = { price: 300, seenAt: d(5) }, fresh = { price: 500, seenAt: d(1) };
  expect([old, fresh].sort((a, b) => freshFirst(a, b, now))[0]).toBe(fresh);
  const long = { price: 200, seenAt: d(0), fit: 2 as const }, good = { price: 900, seenAt: d(2), fit: 0 as const };
  expect([long, good].sort((a, b) => byFitThenFresh(a, b, now))[0]).toBe(good);
});
