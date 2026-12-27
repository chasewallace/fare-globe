// @vitest-environment happy-dom
// Pin order (C76), pins on the airport (C79) and the 22 pt tap on a city dot (C80).
import { describe, expect, it } from "vitest";
import { nearestDot, orderPills, where, type Pill } from "./globe";

const pill = (cc: string, kind: Pill["kind"], rank: number, extra: Partial<Pill> = {}): Pill => ({ cc, lat: 0, lng: 0, name: cc, price: "$1", color: "#fff", kind, rank, ...extra });

describe("pins", () => {
  it("go selected, then rare, then the caller's rank", () => {
    const out = orderPills([pill("A", "default", 0), pill("B", "deal", 5), pill("C", "selected", 9), pill("D", "default", -1)]);
    expect(out.map((p) => p.cc)).toEqual(["C", "B", "D", "A"]);
  });
  it("sit on the airport when the caller gives one", () => {
    expect(where(pill("PT", "default", 0, { lat: 39.6, lng: -8, at: [38.77, -9.13] }))).toEqual([38.77, -9.13]);
    expect(where(pill("PT", "default", 0, { lat: 39.6, lng: -8 }))).toEqual([39.6, -8]);
  });
});

describe("a tap near a city dot", () => {
  const pills = [pill("A", "default", 0, { lat: 10, lng: 0 }), pill("B", "default", 1, { lat: 20, lng: 0 }), pill("C", "default", 2, { lat: 30, lng: 0 })];
  const project = (lat: number) => (lat === 30 ? null : { x: 100, y: lat * 10 }); // C is behind the globe
  it("opens the nearest within 22 pt", () => {
    expect(nearestDot(pills, 100, 112, project)).toBe("A");
    expect(nearestDot(pills, 110, 190, project)).toBe("B");
  });
  it("opens nothing beyond 22 pt, or for a dot out of sight, so the country underneath decides", () => {
    expect(nearestDot(pills, 100, 150, project)).toBeNull();
    expect(nearestDot(pills, 100, 300, project)).toBeNull();
  });
});
