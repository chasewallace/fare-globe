// Fails if the real token value appears in any file under spike-output/ (raw dumps, logs, report).
// Compares in code only; never prints the token.
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const token = process.env.TRAVELPAYOUTS_TOKEN ?? "";

describe("secret leak scan", () => {
  it.skipIf(!token)("token does not appear in any spike-output file", () => {
    const leaks = walk("spike-output").filter((f) => readFileSync(f).includes(token));
    // Only file names are reported, never the token.
    expect(leaks).toEqual([]);
  });

  it("no source file under scripts/, src/, test/ contains an Anthropic key prefix", () => {
    const files = [...walk("scripts"), ...walk("src"), ...walk("test")];
    const marker = ["sk", "ant", ""].join("-");
    const hits = files.filter((f) => readFileSync(f, "utf8").includes(marker));
    expect(hits).toEqual([]);
  });
});
