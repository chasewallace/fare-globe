// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyTheme, readThemePref, resolveTheme, startTheme, THEME_KEY } from "./theme";

const mem = (v: Record<string, string> = {}) => ({ getItem: (k: string) => v[k] ?? null, setItem: (k: string, x: string) => void (v[k] = x), v });

describe("theme (build-spec §3)", () => {
  it("missing or odd preference is Auto; Auto follows the phone", () => {
    expect(readThemePref(mem())).toBe("auto");
    expect(readThemePref(mem({ [THEME_KEY]: "purple" }))).toBe("auto");
    expect(readThemePref(mem({ [THEME_KEY]: "flight-deck" }))).toBe("flight-deck");
    expect([resolveTheme("auto", false), resolveTheme("auto", true), resolveTheme("atlantic", true)]).toEqual(["atlantic", "flight-deck", "atlantic"]);
  });
  it("sets data-theme and the status bar colour", () => {
    document.head.innerHTML = `<meta name="theme-color" content="#0A1626">`;
    expect(applyTheme(document, "flight-deck", false)).toBe("flight-deck");
    expect(document.documentElement.dataset.theme).toBe("flight-deck");
    expect(document.querySelector("meta[name=theme-color]")!.getAttribute("content")).toBe("#05070B");
    applyTheme(document, "auto", false);
    expect(document.querySelector("meta[name=theme-color]")!.getAttribute("content")).toBe("#0A1626");
  });
  it("a pick is stored and wins over the phone until Auto", () => {
    const store = mem();
    const seen: string[] = [];
    const t = startTheme(document, store, (x) => seen.push(x));
    t.set("flight-deck");
    expect(store.v[THEME_KEY]).toBe("flight-deck");
    t.set("atlantic");
    expect(seen.slice(-2)).toEqual(["flight-deck", "atlantic"]);
  });
});

describe("index.html head (C117, C118, A2 4.3)", () => {
  const html = readFileSync(join(import.meta.dirname, "../index.html"), "utf8");
  it("theme-color tag, then the script, and no color-scheme tag", () => {
    const tag = html.indexOf('<meta name="theme-color"'), script = html.indexOf("<script>");
    expect(tag).toBeGreaterThan(0);
    expect(script).toBeGreaterThan(tag);
    expect(html.indexOf("<link")).toBeGreaterThan(script); // before any stylesheet or manifest
    expect(html).not.toMatch(/name="color-scheme"/);
  });
  it("the script's hash is the one vercel.json allows", () => {
    const body = html.slice(html.indexOf("<script>") + 8, html.indexOf("</script>"));
    const hash = createHash("sha256").update(body).digest("base64");
    const csp = JSON.stringify(JSON.parse(readFileSync(join(import.meta.dirname, "../../vercel.json"), "utf8")).headers);
    expect(csp).toContain(`'sha256-${hash}'`);
  });
  it("the manifest uses Atlantic's navy (§5.6, C120)", () => {
    const m = JSON.parse(readFileSync(join(import.meta.dirname, "../public/manifest.webmanifest"), "utf8"));
    expect([m.background_color, m.theme_color]).toEqual(["#0A1626", "#0A1626"]);
  });
});
