import { describe, expect, it } from "vitest";
import { ALERT_CONFIG, alertGates, isInsaneFare, nextPing, pingSchedule, robustZ, type Observation } from "./alerts";

const NOW = "2027-01-31T12:00:00Z";
/** 30 observations, one a day through January, around $1,000 with a little spread */
const history: Observation[] = Array.from({ length: 30 }, (_, i) => ({
  at: `2027-01-${String(i + 1).padStart(2, "0")}`,
  price: 1000 + ((i * 37) % 120) - 60,
}));
const insane = { price: 380, seenDaysAgo: 1, estimate: false };

describe("rare-find alert gates", () => {
  it("fires when every gate holds", () => {
    expect(alertGates(history, insane, NOW)).toEqual({
      history: true, belowMedian: true, belowAllTimeMin: true, robustZ: true, fresh: true, notEstimate: true,
    });
    expect(isInsaneFare(history, insane, NOW)).toBe(true);
  });
  it("needs 10 observations", () => {
    expect(alertGates(history.slice(0, 9), insane, NOW).history).toBe(false);
    expect(isInsaneFare(history.slice(0, 9), insane, NOW)).toBe(false);
  });
  it("needs 21 days of history", () => {
    const short = history.slice(0, 15); // 10+ observations over 14 days
    expect(alertGates(short, insane, NOW).history).toBe(false);
  });
  it("needs a price at or below 45% of the 60-day median", () => {
    expect(alertGates(history, { ...insane, price: 470 }, NOW).belowMedian).toBe(false);
    expect(isInsaneFare(history, { ...insane, price: 470 }, NOW)).toBe(false);
  });
  it("needs a price 15% under the all-time minimum", () => {
    const withLow = [...history, { at: "2026-06-01", price: 420 }]; // old low, outside the 60-day window
    expect(alertGates(withLow, insane, NOW).belowAllTimeMin).toBe(false); // 380 > 0.85 × 420
    expect(alertGates(withLow, { ...insane, price: 350 }, NOW).belowAllTimeMin).toBe(true);
  });
  it("needs a robust z-score of log price at or below -4", () => {
    const noisy: Observation[] = history.map((o, i) => ({ ...o, price: i % 2 ? 400 : 1600 }));
    expect(robustZ(380, noisy.map((o) => o.price))).toBeGreaterThan(-4);
    expect(alertGates(noisy, { ...insane, price: 300 }, NOW).robustZ).toBe(false);
  });
  it("needs the fare seen within 3 days", () => {
    expect(alertGates(history, { ...insane, seenDaysAgo: 4 }, NOW).fresh).toBe(false);
    expect(alertGates(history, { ...insane, seenDaysAgo: 3 }, NOW).fresh).toBe(true);
  });
  it("never fires on an estimate built from separate searches", () => {
    expect(isInsaneFare(history, { ...insane, estimate: true }, NOW)).toBe(false);
  });
  it("keeps every threshold in one config", () => {
    expect(ALERT_CONFIG).toMatchObject({ minObservations: 10, minSpanDays: 21, medianWindowDays: 60, maxFractionOfMedian: 0.45, maxRobustZ: -4 });
    expect(isInsaneFare(history, { ...insane, price: 470 }, NOW, { ...ALERT_CONFIG, maxFractionOfMedian: 0.5 })).toBe(true);
  });
});

describe("escalation", () => {
  const detectedAt = "2027-01-31T12:00:00.000Z";
  it("pings at detection, +3h and +8h", () => {
    expect(pingSchedule(detectedAt)).toEqual(["2027-01-31T12:00:00.000Z", "2027-01-31T15:00:00.000Z", "2027-01-31T20:00:00.000Z"]);
  });
  it("caps at 3 pings for one find", () => {
    expect(nextPing({ detectedAt, sent: 2, inLatestSnapshot: true })).toBe("2027-01-31T20:00:00.000Z");
    expect(nextPing({ detectedAt, sent: 3, inLatestSnapshot: true })).toBeNull();
    expect(pingSchedule(detectedAt, { ...ALERT_CONFIG, pingOffsetsHours: [0, 1, 2, 3, 4] })).toHaveLength(3);
  });
  it("stops when the fare drops out of the latest snapshot", () => {
    expect(nextPing({ detectedAt, sent: 1, inLatestSnapshot: false })).toBeNull();
  });
});
