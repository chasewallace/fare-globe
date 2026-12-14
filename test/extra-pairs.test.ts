// Wishlist hop fares (src/extra-pairs.ts, data/extra-pairs.json): city groups whose pairs join the non-DC pull.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runExport } from "../scripts/export-snapshot";
import { checkExtraPairs, expandGroups, loadExtraPairs, MAX_EXTRA_PAIRS } from "../src/extra-pairs";
import { sqliteD1 } from "./helpers/sqlite-d1";
import { pfd, syntheticApi } from "./helpers/synthetic-api";

const NOW = Date.parse("2026-12-13T14:00:00Z");
const TOKEN = "FAKE_test_token_not_real_zzz";
const DC = ["WAS", "BWI", "IAD", "DCA"];

function file(body: unknown): string {
  const p = join(mkdtempSync(join(tmpdir(), "extra-pairs-")), "pairs.json");
  writeFileSync(p, JSON.stringify(body));
  return p;
}

describe("extra pairs file", () => {
  it("every city in a group goes to every other, both ways, once", () => {
    const pairs = expandGroups([{ label: "Morocco trip", cities: ["MAD", "RAK", "WDH"] }, { label: "dup", cities: ["RAK", "MAD"] }]);
    expect(pairs).toEqual([
      { from: "MAD", to: "RAK" }, { from: "MAD", to: "WDH" },
      { from: "RAK", to: "MAD" }, { from: "RAK", to: "WDH" },
      { from: "WDH", to: "MAD" }, { from: "WDH", to: "RAK" },
    ]);
  });

  it("stops at the cap so saved trips keep their share", () => {
    const cities = Array.from({ length: 10 }, (_, i) => `A${String.fromCharCode(65 + i)}A`);
    expect(expandGroups([{ label: "big", cities }]).length).toBe(MAX_EXTRA_PAIRS);
  });

  it("names what's wrong with a bad file and pulls nothing from it", () => {
    expect(checkExtraPairs({ enabled: "yes", groups: [{ cities: ["Madrid"] }] })).toEqual(["enabled must be true or false", 'group 1: "Madrid" is not a 3-letter code']);
    const lines: string[] = [];
    expect(loadExtraPairs(file({ enabled: true, groups: [{ label: "x", cities: ["mad"] }] }), (l) => lines.push(l))).toEqual([]);
    expect(lines[0]).toMatch(/extra pairs skipped/);
    expect(loadExtraPairs("/nope/missing.json")).toEqual([]);
  });

  it("an off file pulls nothing", () => {
    expect(loadExtraPairs(file({ enabled: false, groups: [{ label: "x", cities: ["MAD", "RAK"] }] }))).toEqual([]);
  });

  it("the committed file is valid, off, and holds Chase's Madrid, Morocco and Namibia group", () => {
    const f = JSON.parse(readFileSync(resolve(__dirname, "../data/extra-pairs.json"), "utf8"));
    expect(checkExtraPairs(f)).toEqual([]);
    expect(f.enabled).toBe(false);
    expect(expandGroups(f.groups)).toHaveLength(12);
  });
});

describe("extra pairs in the nightly", () => {
  it("pairs go out as one-way route calls in the non-DC pull and their real fares are kept", async () => {
    const dir = mkdtempSync(join(tmpdir(), "extra-export-"));
    const api = syntheticApi();
    const away: URL[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (!DC.includes(u.searchParams.get("origin") ?? "") && !DC.includes(u.searchParams.get("destination") ?? "")) {
        away.push(u);
        const data = u.searchParams.get("origin") === "MAD" && u.searchParams.get("destination") === "RAK" ? [pfd("MAD", "RAK", "2027-03-10", null, 61)] : [];
        return new Response(JSON.stringify({ success: true, currency: "usd", data }), { headers: { "content-type": "application/json" } });
      }
      return api.fetchImpl(url, init);
    }) as typeof fetch;
    const r = await runExport({
      dbPath: join(dir, "db.sqlite"), outDir: join(dir, "api"), maxCalls: 850, pull: true, token: TOKEN, fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {},
      nondc: false, trips: { enabled: false }, extraPairsPath: file({ enabled: true, groups: [{ label: "test", cities: ["MAD", "RAK"] }] }),
    });
    expect(r.extraPairs).toBe(2);
    expect(r.nondc).toMatchObject({ requests: 2, cells: 2, withRows: 1 });
    expect(away.map((u) => `${u.searchParams.get("origin")}-${u.searchParams.get("destination")}`).sort()).toEqual(["MAD-RAK", "RAK-MAD"]);
    expect(away.every((u) => u.searchParams.get("one_way") === "true")).toBe(true);
    expect(r.calls).toBe(850);
    const raw = sqliteD1(join(dir, "db.sqlite")).raw;
    expect(raw.prepare("SELECT origin_city, dest_city, price_usd FROM fares WHERE origin_city = 'MAD'").all()).toEqual([{ origin_city: "MAD", dest_city: "RAK", price_usd: 61 }]);
    raw.close();
  });

  it("with the file off, the nightly makes no extra calls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "extra-export-"));
    const api = syntheticApi();
    const r = await runExport({
      dbPath: join(dir, "db.sqlite"), outDir: join(dir, "api"), maxCalls: 850, pull: true, token: TOKEN, fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {},
      nondc: false, trips: { enabled: false }, extraPairsPath: file({ enabled: false, groups: [{ label: "test", cities: ["MAD", "RAK"] }] }),
    });
    expect(r.extraPairs).toBeUndefined();
    expect(r.nondc).toBeUndefined();
  });
});
