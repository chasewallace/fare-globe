// Today's calendar day in Washington (America/New_York), YYYY-MM-DD. Built from formatToParts, not from a
// locale's date pattern: "en-CA" has printed M/D/YYYY in some browser releases, and a wrong shape here
// breaks every date compare downstream (Landfall's puzzle seed, saved days, the planner's "today").
const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

export function etDay(now: Date = new Date()): string {
  const p = Object.fromEntries(fmt.formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
