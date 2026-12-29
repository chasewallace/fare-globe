// The committed snapshot is from one day. Tests run an hour after it, whatever today is (Audit 1, 5.1).
import { readFileSync } from "node:fs";
import { beforeEach, vi } from "vitest";

const built = JSON.parse(readFileSync("public/api/globe.json", "utf8")).generatedAt as string;
const freeze = () => void vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(built) + 3_600_000 });
freeze();
beforeEach(freeze);
