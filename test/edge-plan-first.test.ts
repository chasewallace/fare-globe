// A build with nothing left to show must still plan the next pulls, or the Worker never gets anything to fetch (Audit 1, 2.4).
import { copyFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { buildEdge } from "../scripts/build-edge";
import { fakeD1 } from "../scripts/lib/fake-d1";

const DB = "data/antipode.sqlite";
it.skipIf(!existsSync(DB))("a failed export still queues the next pulls, and doesn't count as a good build", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "plan-first-")), cf = fakeD1(join(tmp, "d1.sqlite")), seedPath = join(tmp, "seed.sqlite");
  copyFileSync(DB, seedPath); // the build writes to its seed
  const build = (at: number) => buildEdge({ rest: cf.rest, outDir: join(tmp, "api"), workDir: join(tmp, "work"), seedPath, now: () => at, log: () => {} });
  const first = Date.now(), late = first + 400 * 86_400_000; // by then every stored trip has left
  await build(first);
  await expect(build(late)).rejects.toThrow(/no RT fares/);
  const queued = cf.db.prepare("SELECT COUNT(*) AS n FROM pull_queue WHERE day = ?").get(new Date(late).toISOString().slice(0, 10)) as { n: number };
  expect(queued.n).toBeGreaterThan(100);
  const state = Object.fromEntries((cf.db.prepare("SELECT key, value FROM edge_state").all() as { key: string; value: string }[]).map((r) => [r.key, Number(r.value)]));
  expect([state.last_build_at, state.last_good_at]).toEqual([late, first]);
  expect((cf.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('live_spend','live_answers','watches')").get() as { n: number }).n).toBe(3);
}, 120_000);
