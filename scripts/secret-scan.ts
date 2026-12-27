// Scans the whole git history plus tracked files for secrets. Never prints a matched value.
// Checks:
//   - every version of every file ever committed, on every branch this clone has (binary files such as
//     data/antipode.sqlite included), plus every commit message, for:
//       the Anthropic key prefix, and the literal value of each secret below that is set in the environment
//   - 32-char hex strings in tracked files (snapshot excluded)
//   - spike-output/ never tracked
// Secrets compared by value (set the ones you have; none is required):
//   TRAVELPAYOUTS_TOKEN, SERPAPI_KEY, IGNAV_KEY, VERIFY_PASSCODE, NTFY_TOPIC, DEPLOY_HOOK_URL, CF_API_TOKEN
// Before going public, fetch every branch first so the scan sees all of them:
//   git fetch origin '+refs/heads/*:refs/remotes/origin/*'
// Run: npx tsx scripts/secret-scan.ts   (exit 1 on any finding)
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SECRET_NAMES, shapesIn } from "./lib/secret-shapes";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
const anthropicPrefix = ["sk", "ant", ""].join("-"); // split so this file does not match itself
// Values shorter than this would match by chance (and a passcode that short should be changed anyway).
const MIN_LEN = 8;
let failed = false;

function report(name: string, hits: string[]) {
  if (hits.length) failed = true;
  console.log(`${hits.length ? "FAIL" : "PASS"}  ${name}${hits.length ? ` (in: ${hits.join(", ")})` : ""}`);
}

const secrets = SECRET_NAMES.map((name) => ({ name, value: (process.env[name] ?? "").trim() })).filter((s) => s.value);
for (const s of secrets) if (s.value.length < MIN_LEN) report(`${s.name} is shorter than ${MIN_LEN} characters: too short to scan for (and to be safe)`, ["env"]);
const needles = [{ name: `"${anthropicPrefix}" prefix`, value: anthropicPrefix }, ...secrets.filter((s) => s.value.length >= MIN_LEN)];

// Every blob reachable from any ref, with one path it was stored at.
const pathOf = new Map<string, string>();
for (const line of git("rev-list", "--all", "--objects").split("\n")) {
  const sp = line.indexOf(" ");
  if (sp > 0 && !pathOf.has(line.slice(0, sp))) pathOf.set(line.slice(0, sp), line.slice(sp + 1));
}
const ids = [...pathOf.keys(), ...git("rev-list", "--all").split("\n").filter(Boolean)];
const batch = spawnSync("git", ["cat-file", "--batch"], { input: ids.join("\n") + "\n", maxBuffer: 4 * 1024 * 1024 * 1024 });
if (batch.status !== 0) throw new Error("git cat-file failed");
const out = batch.stdout as Buffer;

const shaped = new Set<string>();
const hits = new Map<string, Set<string>>(needles.map((n) => [n.name, new Set<string>()]));
let pos = 0;
let scanned = 0;
while (pos < out.length) {
  const nl = out.indexOf(10, pos);
  const [sha, type, size] = out.subarray(pos, nl).toString("utf8").split(" ");
  const start = nl + 1;
  const end = start + Number(size);
  if (type === "blob" || type === "commit") {
    const body = out.subarray(start, end);
    scanned++;
    for (const n of needles) {
      // This file names the prefix in a comment; skip only that check for this script's own versions.
      if (n.value === anthropicPrefix && pathOf.get(sha) === "scripts/secret-scan.ts") continue;
      if (body.includes(n.value)) hits.get(n.name)!.add(type === "commit" ? `commit ${sha.slice(0, 7)}` : `${pathOf.get(sha)} @ blob ${sha.slice(0, 7)}`);
    }
    const path = type === "commit" ? "commit" : pathOf.get(sha);
    if (path !== "package-lock.json") for (const s of shapesIn(body.toString("latin1"))) shaped.add(`${s}: ${path} @ ${sha.slice(0, 7)}`);
  }
  pos = end + 1;
}
const refs = git("for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes").split("\n").filter(Boolean).length;
console.log(`scanned ${scanned} objects (every file version and commit message reachable from ${refs} refs)`);
for (const n of needles) report(`${n.name} value anywhere in git history`, [...hits.get(n.name)!]);
report("anything shaped like a secret, in git history", [...shaped]);

// What the phone downloads: no shape, no value and no name of a secret. dist/api is fares.
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
if (existsSync("dist")) {
  report("secrets or their names in dist/", files("dist").filter((f) => !f.startsWith(join("dist", "api"))).flatMap((f) => {
    const text = readFileSync(f, "latin1");
    return [...shapesIn(text), ...SECRET_NAMES.filter((n) => text.includes(n)), ...secrets.filter((x) => x.value.length >= MIN_LEN && text.includes(x.value)).map((x) => `value of ${x.name}`)].map((h) => `${h}: ${f}`);
  }));
} else console.log("skip  dist/ isn't built yet");
const unset = SECRET_NAMES.filter((n) => !secrets.some((s) => s.name === n));
if (unset.length) console.log(`note  not compared (not set here): ${unset.join(", ")}`);

// The nightly snapshot (fare data: Aviasales link tokens can contain long hex-like runs) is exempt from the
// hex heuristic; the value checks above cover it.
const SNAPSHOT = /^(public\/api\/|data\/antipode\.sqlite$)/;
const hexHits: string[] = [];
for (const f of git("ls-files").split("\n").filter(Boolean)) {
  if (SNAPSHOT.test(f)) continue;
  const content = git("show", `HEAD:${f}`);
  const n = (content.match(/(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/g) ?? []).length;
  if (n) hexHits.push(`${f} x${n}`);
}
report("32-char hex strings in tracked files (snapshot excluded)", hexHits);

// Belt and braces: spike-output must never be tracked.
report("spike-output/ files tracked in any commit", git("log", "--all", "--name-only", "--format=").split("\n").filter((l) => l.startsWith("spike-output/")));

process.exit(failed ? 1 : 0);
