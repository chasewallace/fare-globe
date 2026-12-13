// Scans the whole git history plus tracked files for secrets. Never prints a matched value.
// Checks: Anthropic key prefix in any commit diff, the literal TRAVELPAYOUTS_TOKEN in any
// commit diff, and 32-char hex strings in tracked files.
// Run: npx tsx scripts/secret-scan.ts   (exit 1 on any finding)
import { execFileSync } from "node:child_process";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
const token = process.env.TRAVELPAYOUTS_TOKEN ?? "";
const anthropicPrefix = ["sk", "ant", ""].join("-"); // split so this file does not match itself
let failed = false;

const history = git("log", "-p", "--all", "--full-history", "--no-color", "--format=commit %H%n%B"); // diffs + commit messages
const commits = history.split(/^commit (?=[0-9a-f]{40}$)/m).filter(Boolean);

function report(name: string, hits: string[]) {
  if (hits.length) failed = true;
  console.log(`${hits.length ? "FAIL" : "PASS"}  ${name}${hits.length ? ` (in: ${hits.join(", ")})` : ""}`);
}

report(`"${anthropicPrefix}" in git history (${commits.length} commits)`, commits.filter((c) => c.includes(anthropicPrefix)).map((c) => c.slice(0, 7)));

if (token) {
  report("TRAVELPAYOUTS_TOKEN value in git history", commits.filter((c) => c.includes(token)).map((c) => c.slice(0, 7)));
} else {
  failed = true;
  console.log("FAIL  TRAVELPAYOUTS_TOKEN not set, cannot compare against history");
}

// The nightly snapshot (fare data: Aviasales link tokens can contain long hex-like runs) is exempt from the
// hex heuristic; instead every tracked file, snapshot included, must not contain the token value itself.
const SNAPSHOT = /^(public\/api\/|data\/antipode\.sqlite$)/;
const hexHits: string[] = [];
const tokenHits: string[] = [];
for (const f of git("ls-files").split("\n").filter(Boolean)) {
  const content = git("show", `HEAD:${f}`);
  if (token && content.includes(token)) tokenHits.push(f);
  if (SNAPSHOT.test(f)) continue;
  const n = (content.match(/(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/g) ?? []).length;
  if (n) hexHits.push(`${f} x${n}`);
}
report("32-char hex strings in tracked files (snapshot excluded)", hexHits);
if (token) report("TRAVELPAYOUTS_TOKEN value in any tracked file (snapshot + binary SQLite included)", tokenHits);

// Belt and braces: spike-output must never be tracked.
report("spike-output/ files tracked in any commit", git("log", "--all", "--name-only", "--format=").split("\n").filter((l) => l.startsWith("spike-output/")));

process.exit(failed ? 1 : 0);
