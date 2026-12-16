import { describe, expect, it } from "vitest";
import { textureWidthFor } from "./texture";

const IPHONE_15 =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

describe("textureWidthFor", () => {
  it("gives every iPhone the 2048 map, whatever its pixel ratio", () => {
    expect(textureWidthFor({ userAgent: IPHONE_15, devicePixelRatio: 3 })).toBe(2048);
    expect(textureWidthFor({ userAgent: IPHONE_15, devicePixelRatio: 2 })).toBe(2048);
  });
  it("keeps 4096 for high-DPR desktops and 2048 for low memory or DPR 1", () => {
    expect(textureWidthFor({ userAgent: MAC, devicePixelRatio: 2 })).toBe(4096);
    expect(textureWidthFor({ userAgent: MAC, devicePixelRatio: 2, deviceMemory: 2 })).toBe(2048);
    expect(textureWidthFor({ userAgent: MAC, devicePixelRatio: 1 })).toBe(2048);
  });
});
