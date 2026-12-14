// Today's Travelpayouts call count, kept outside git so a rerun can't spend the day twice.
//
// The call ledger lives in data/antipode.sqlite, which only reaches main when the nightly commits it. If a
// run pulls fares and then fails before its push (build error, push rejected because main moved), the
// ledger it wrote is lost with the runner, and a second run the same UTC day would start from the old
// count. nightly.yml therefore carries the count in an Actions cache keyed by the UTC day:
//
//   npx tsx scripts/calls-today.ts budget  --carried-file .call-ledger/today.txt   -> prints --max-calls for tonight
//   npx tsx scripts/calls-today.ts record  --carried-file .call-ledger/today.txt   -> writes today's count back
//
// The count is the larger of the SQLite ledger and the carried number, so neither source can lower it.
// Tonight's budget is BUDGET.dailyScheduled (850) minus that count, and 0 once the count reaches it, which
// makes the export run offline (--max-calls 0). BUDGET.hardCap (900) is never reachable from here.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { BUDGET } from "../src/config";
import { utcDay } from "../src/pipeline";

/** Today's count: never lower than either source. Bad or missing values count as 0. */
export const callsToday = (ledger: number, carried: number) =>
  Math.max(Number.isFinite(ledger) ? ledger : 0, Number.isFinite(carried) ? carried : 0, 0);

/** Calls tonight's export may make, given what today has already spent. */
export const budgetFor = (spent: number, b: { dailyScheduled: number; hardCap: number } = BUDGET) =>
  spent >= b.hardCap ? 0 : Math.max(0, Math.min(b.dailyScheduled, b.hardCap) - spent);

/** The carried count, only if it was written for this UTC day ("YYYY-MM-DD N"). */
export function readCarried(text: string | null, day: string): number {
  const m = /^(\d{4}-\d{2}-\d{2})\s+(\d+)\s*$/.exec(text?.trim() ?? "");
  return m && m[1] === day ? Number(m[2]) : 0;
}

/** Today's scheduled calls in the SQLite ledger. Opened read-only: no migrations, no writes. */
export async function ledgerToday(dbPath: string, day: string): Promise<number> {
  if (!existsSync(dbPath)) return 0;
  const raw = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = raw.prepare("SELECT scheduled FROM call_ledger WHERE day = ?").get(day) as { scheduled?: number } | undefined;
    return Number(row?.scheduled ?? 0);
  } catch {
    return 0; // no call_ledger table yet
  } finally {
    raw.close();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [mode, ...rest] = process.argv.slice(2);
  const arg = (name: string, fallback: string) => {
    const i = rest.indexOf(name);
    return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
  };
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const dbPath = resolve(root, arg("--db", "data/antipode.sqlite"));
  const file = resolve(root, arg("--carried-file", ".call-ledger/today.txt"));
  const day = utcDay(Date.now());
  const carried = readCarried(existsSync(file) ? readFileSync(file, "utf8") : null, day);
  const spent = callsToday(await ledgerToday(dbPath, day), carried);
  if (mode === "budget") {
    console.error(`calls-today: ${day} spent ${spent} (carried ${carried}), budget ${budgetFor(spent)}`);
    console.log(String(budgetFor(spent)));
  } else if (mode === "record") {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${day} ${spent}\n`);
    console.error(`calls-today: recorded ${day} ${spent}`);
  } else {
    console.error("usage: calls-today.ts budget|record [--db PATH] [--carried-file PATH]");
    process.exit(2);
  }
}
