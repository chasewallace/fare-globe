import { describe, expect, it } from "vitest";
import { OFFLINE_FLAG_KEY, offlineFromUrl, resolveOfflineFlag } from "./flag";

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("offline flag", () => {
  it("is off by default", () => {
    expect(resolveOfflineFlag("", store(), false)).toBe(false);
  });
  it("reads ?flags=offline and -offline among other flags", () => {
    expect(offlineFromUrl("?flags=-visa,offline")).toBe(true);
    expect(offlineFromUrl("?flags=+offline")).toBe(true);
    expect(offlineFromUrl("?flags=-offline")).toBe(false);
    expect(offlineFromUrl("?flags=visa")).toBe(null);
  });
  it("remembers a URL choice on the device for the home-screen app", () => {
    const s = store();
    expect(resolveOfflineFlag("?flags=offline", s, false)).toBe(true);
    expect(s.m.get(OFFLINE_FLAG_KEY)).toBe("1");
    expect(resolveOfflineFlag("", s, false)).toBe(true);
    expect(resolveOfflineFlag("?flags=-offline", s, false)).toBe(false);
    expect(resolveOfflineFlag("", s, true)).toBe(false);
  });
  it("works without storage", () => {
    expect(resolveOfflineFlag("?flags=offline", null, false)).toBe(true);
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(resolveOfflineFlag("", broken, false)).toBe(false);
    expect(resolveOfflineFlag("?flags=offline", broken, false)).toBe(true);
  });
});
