// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { ageHtml, ageLabel, dayText, refreshAges, seenAtOf, showable, updatedText } from "./age";

const now = Date.UTC(2026, 11, 27, 19, 14);
const H = 3_600_000, D = 24 * H;
const at = (ms: number) => ({ seenAt: new Date(now - ms).toISOString() });

describe("price age (A2 4.7; C16 to C20)", () => {
  it("days, never hours", () => {
    expect(ageLabel(at(2 * H), now)!.text).toBe("Cached · today");
    expect(ageLabel(at(30 * H), now)!.text).toBe("Cached · yesterday");
    expect(ageLabel(at(2 * D + 5 * H), now)!.text).toBe("Cached · 2 days ago");
  });
  it("dashes from 3 to 6 days, hidden at 7 or more, or undated", () => {
    expect(ageLabel(at(2.9 * D), now)!.dashed).toBe(false);
    expect(ageLabel(at(3.5 * D), now)).toMatchObject({ text: "Cached · 3 days ago", dashed: true });
    expect(ageLabel(at(6.9 * D), now)).toMatchObject({ text: "Cached · 6 days ago", dashed: true });
    expect(ageLabel(at(7.1 * D), now)).toBeNull();
    expect(ageLabel({}, now)).toBeNull();
    expect(ageLabel({ seenAt: "not a date" }, now)).toBeNull();
    expect([showable(at(6 * D), now), showable(at(8 * D), now), showable(null, now)]).toEqual([true, false, false]);
  });
  it("Live only for a live answer under an hour old; then Cached · today", () => {
    const live = new Date(now - 10 * 60_000).toISOString();
    expect(ageLabel(at(5 * D), now, live, "UTC")).toMatchObject({ text: "Live · 7:04 PM", live: true });
    expect(ageLabel(at(5 * D), now, new Date(now - 2 * H).toISOString())!.text).toBe("Cached · today");
  });
  it("an older snapshot's seenDaysAgo still ages", () => {
    expect(seenAtOf({ seenDaysAgo: 2 }, now)).toBe(new Date(now - 2 * D).toISOString());
    expect(ageLabel({ seenDaysAgo: 9 }, now)).toBeNull();
  });
  it("markup is a <time>, dashed when old, and empty when hidden", () => {
    expect(ageHtml(at(4 * D), now)).toMatch(/^<time class="age-tag dashed" datetime="[^"]+" aria-label="Cached · 4 days ago, seen 3 to 6 days ago">Cached · 4 days ago<\/time>$/);
    expect(ageHtml(at(8 * D), now)).toBe("");
  });
  it("the list's first line and the day a whole list is from", () => {
    expect(updatedText(new Date(now - 3 * H - 60_000).toISOString(), now)).toBe("Prices updated 3 hours ago");
    expect(updatedText(new Date(now - 30_000).toISOString(), now)).toBe("Prices updated just now");
    expect(dayText("2026-12-26T15:00:00Z")).toBe("Dec 26");
  });
});

describe("refreshAges (C143)", () => {
  it("rewrites ages in place as time passes, and drops one past 7 days", () => {
    const el = document.createElement("div");
    el.innerHTML = ageHtml(at(2.5 * D), now) + ageHtml(at(6.9 * D), now);
    refreshAges(el, now + 0.6 * D);
    const [a, b] = [...el.querySelectorAll("time")];
    expect([a.textContent, a.classList.contains("dashed")]).toEqual(["Cached · 3 days ago", true]);
    expect(b.textContent).toBe("");
  });
});
