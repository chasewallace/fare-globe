// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
it("boots", async () => {
  const html = readFileSync(join(import.meta.dirname, "../index.html"), "utf8");
  document.documentElement.innerHTML = html.slice(html.indexOf("<head>"), html.lastIndexOf("</html>")).replace(/<script[\s\S]*?<\/script>/g, "");
  const errors: unknown[] = [];
  window.addEventListener("error", (e) => errors.push(e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e: any) => errors.push(e.reason));
  globalThis.fetch = vi.fn(async (u: any) => {
    const p = String(u);
    if (p.includes("/api/globe")) {
      const at = new Date(Date.now() - 2 * 86400000).toISOString();
      const f = { price: 389, depart: "2027-05-08", return: "2027-05-16", oneWay: false, originAirport: "IAD", destAirport: "LIS", destCity: "LIS", destCityName: "Lisbon", countryCode: "PT", airline: "TP", stops: 0, market: "us", seenDaysAgo: 2, stale: false, seenAt: at };
      return new Response(JSON.stringify({ asOf: new Date(Date.now() - 3 * 3600e3).toISOString(), countries: { PT: { cheapestTrip: f } } }), { headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
  }) as any;
  await import("./main");
  await new Promise((r) => setTimeout(r, 800));
  const body = document.getElementById("sheet-body")!;
  console.log("BODY", body.textContent!.replace(/\s+/g, " ").slice(0, 600));
  console.log("ERRORS", errors.map(String));
  console.log("NOGLOBE", document.body.className);
  const a: any = (window as any).antipode;
  await a.openCountry("PT");
  await new Promise((r) => setTimeout(r, 300));
  console.log("CARD", body.textContent!.replace(/\s+/g, " ").slice(0, 700));
  console.log("TOP", document.querySelector(".topbar")!.textContent);
  (document.querySelector("[data-action=check-live]") as HTMLElement)?.click();
  await new Promise((r) => setTimeout(r, 300));
  console.log("AFTER", body.querySelector(".fare-sheet")!.textContent!.replace(/\s+/g, " ").slice(0, 300));
  expect(errors).toEqual([]);
});
