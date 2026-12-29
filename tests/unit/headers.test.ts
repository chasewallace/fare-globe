// The security headers (Audit 3, 4.4; Audit 4 C118, C146) and `vite preview` sending them (Audit 4 P0.12).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { headersFor, rewriteFor, sourceRegex } from "../../ui/scripts/headers-plugin";

const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));
const csp: string = headersFor(vercel, "/")["Content-Security-Policy"];
const scriptSrc = /script-src ([^;]+)/.exec(csp)![1].split(/\s+/);
const sha = (s: string) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;

// build-spec §3.3, byte for byte (C118). Its hash is the one in vercel.json.
const THEME_SCRIPT = `
(function () {
  var pref = "auto";
  try { pref = localStorage.getItem("antipode.theme") || "auto"; } catch (e) {}
  if (pref !== "atlantic" && pref !== "flight-deck") pref = "auto";
  var dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  var theme = pref === "auto" ? (dark ? "flight-deck" : "atlantic") : pref;
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.setAttribute("data-theme-pref", pref);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "flight-deck" ? "#05070B" : "#0A1626");
})();
`;

describe("Content-Security-Policy", () => {
  it("has Audit 3's directives, with form-action https: for the booking form", () => {
    for (const d of ["default-src 'none'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "connect-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action https:", "frame-ancestors 'none'"])
      expect(csp).toContain(d);
    expect(headersFor(vercel, "/assets/x.js")["X-Content-Type-Options"]).toBe("nosniff");
    expect(headersFor(vercel, "/")["Referrer-Policy"]).toBe("no-referrer");
  });
  it("lets build-spec §3.3's theme script run (A3's hash)", () => {
    expect(sha(THEME_SCRIPT)).toBe("'sha256-2CMdpH+7FgmCM+RlEkAnsKTP1DusK81ju2ycv3trN2s='");
    expect(scriptSrc).toContain(sha(THEME_SCRIPT));
  });
  it("lists the hash of every inline script in ui/index.html, so one changed space can't stop the theme", () => {
    const html = readFileSync("ui/index.html", "utf8");
    const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    for (const body of inline) expect(scriptSrc, `inline script ${body.slice(0, 60)}...`).toContain(sha(body));
  });
});

describe("vite preview speaks vercel.json", () => {
  it("matches Vercel's source patterns", () => {
    expect(sourceRegex("/(.*)").test("/anything/at.all")).toBe(true);
    expect(sourceRegex("/api/(.*)").test("/assets/x.js")).toBe(false);
    expect(sourceRegex("/sw.js").test("/swxjs")).toBe(false);
  });
  it("rewrites /api/live to the function (above the catch-all, for Data, C48) and the rest to their JSON", () => {
    expect(rewriteFor(vercel, "/api/live")).toBe("/api/live");
    expect(rewriteFor(vercel, "/api/globe")).toBe("/api/globe.json");
    expect(vercel.rewrites.map((r: { source: string }) => r.source)).not.toContain("/api/verify");
  });
  it("sends the security headers on every path and the worker's own on /sw.js", () => {
    const h = headersFor(vercel, "/sw.js");
    expect(h["Content-Security-Policy"]).toBe(csp);
    expect(h["Service-Worker-Allowed"]).toBe("/");
  });
});
