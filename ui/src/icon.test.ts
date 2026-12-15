// The iPhone home-screen icon is inlined into index.html (ui/scripts/icon-plugin.ts), so Add to Home
// Screen needs no request that Vercel Authentication could turn away.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ICON_LINK, inlineIcon } from "../scripts/icon-plugin";

const html = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");
const png = readFileSync(fileURLToPath(new URL("../public/brand/apple-touch-icon.png", import.meta.url)));

describe("home-screen icon", () => {
  it("index.html has the 180 icon link the plugin replaces", () => {
    expect(html).toContain(ICON_LINK);
  });

  it("the built page carries the icon itself as a PNG data URL", () => {
    const out = inlineIcon(html, png);
    expect(out).not.toContain(ICON_LINK);
    const m = out.match(/<link rel="apple-touch-icon" sizes="180x180" href="data:image\/png;base64,([^"]+)" \/>/);
    expect(m).not.toBeNull();
    expect(Buffer.from(m![1], "base64").equals(png)).toBe(true);
    // the smaller sizes still point at their files
    expect(out).toContain('href="/brand/apple-touch-icon-120.png"');
  });

  it("the icon is a 180x180 PNG", () => {
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(180);
    expect(png.readUInt32BE(20)).toBe(180);
  });

  it("the manifest is fetched with the sign-in cookie", () => {
    expect(html).toMatch(/<link rel="manifest" href="\/manifest.webmanifest" crossorigin="use-credentials" \/>/);
  });
});
