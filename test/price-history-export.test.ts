// The nightly export writes public/api/history/CC.json next to the rest of the snapshot (task 8).
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runExport } from "../scripts/export-snapshot";
import { syntheticApi } from "./helpers/synthetic-api";

const NOW = Date.parse("2026-12-13T09:00:00Z");

describe("export-snapshot writes price history files", () => {
  it("history/AR.json holds the merged DC routes for the day's pull", async () => {
    const dir = mkdtempSync(join(tmpdir(), "antipode-history-"));
    const api = syntheticApi();
    await runExport({ dbPath: join(dir, "db.sqlite"), outDir: join(dir, "api"), maxCalls: 120, pull: true, token: "FAKE_test_token_not_real_zzz", fetchImpl: api.fetchImpl, clientClock: api.clientClock, now: () => NOW, log: () => {} });
    const file = join(dir, "api", "history", "AR.json");
    expect(existsSync(file)).toBe(true);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    expect(doc.start).toBe("2026-12-13");
    expect(Object.keys(doc.routes).some((k) => k.startsWith("DC-") && k.endsWith("-rt"))).toBe(true);
    expect(existsSync(join(dir, "api", "history", "US.json"))).toBe(false);
  });
});
