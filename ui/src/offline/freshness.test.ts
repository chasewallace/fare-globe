import { describe, expect, it } from "vitest";
import { badgeFor, snapshotAge } from "./freshness";

const made = "2026-12-13T13:37:38.765Z";
const at = (h: number) => Date.parse(made) + h * 3_600_000;

describe("freshness badge", () => {
  it("states the snapshot's age plainly", () => {
    expect(snapshotAge(made, at(0.2))).toBe("under 1 hour old");
    expect(snapshotAge(made, at(1))).toBe("1 hour old");
    expect(snapshotAge(made, at(5.5))).toBe("5 hours old");
    expect(snapshotAge(made, at(47))).toBe("47 hours old");
    expect(snapshotAge(made, at(50))).toBe("2 days old");
    expect(snapshotAge(made, at(-3))).toBe("under 1 hour old");
    expect(snapshotAge("nonsense", at(1))).toBeNull();
    expect(snapshotAge(undefined, at(1))).toBeNull();
  });
  it("online: names it a snapshot, never live", () => {
    const b = badgeFor(made, false, at(5));
    expect(b.text).toBe("Snapshot · 5 hours old");
    expect(b.offline).toBe(false);
    expect(b.old).toBe(false);
    expect(b.label).toContain("not live");
    expect(b.label).toContain("Dec 13, 8:37 AM ET");
    expect(`${b.text} ${b.label}`.toLowerCase()).not.toMatch(/live fares|real-time|up to date|estimate/);
  });
  it("offline: says it's the saved copy and how old", () => {
    const b = badgeFor(made, true, at(72));
    expect(b.text).toBe("Offline · snapshot 3 days old");
    expect(b.old).toBe(true);
    expect(b.label).toMatch(/^You're offline/);
    expect(badgeFor(null, true, at(1)).text).toBe("Offline · saved snapshot");
  });
});
