// Freshness badge text. It reports the age of the nightly snapshot (generatedAt in every exported file),
// never anything that could read as live: the fares inside were already a few days old when it was made,
// and each fare card keeps its own "seen N days ago".

/** "under 1 hour old", "5 hours old", "1 day old", "3 days old"; null when the time can't be read. */
export function snapshotAge(generatedAt: string | null | undefined, now: number): string | null {
  const t = generatedAt ? Date.parse(generatedAt) : NaN;
  if (!Number.isFinite(t)) return null;
  const hours = Math.max(0, Math.floor((now - t) / 3_600_000));
  if (hours < 1) return "under 1 hour old";
  if (hours < 48) return hours === 1 ? "1 hour old" : `${hours} hours old`;
  const days = Math.floor(hours / 24);
  return `${days} days old`;
}

/** Badge shows its quieter "old" style once the snapshot is this old (nightly runs make it ~1 day at most). */
export const SNAPSHOT_OLD_HOURS = 36;

export interface Badge {
  text: string;
  /** full sentence for the tooltip and screen readers */
  label: string;
  old: boolean;
  offline: boolean;
}

/**
 * offline = the app is showing its saved copy (network failed, or the device says it's offline).
 * Online: "Snapshot · 5 hours old". Offline: "Offline · snapshot 2 days old".
 */
export function badgeFor(generatedAt: string | null | undefined, offline: boolean, now: number): Badge {
  const age = snapshotAge(generatedAt, now);
  const t = generatedAt ? Date.parse(generatedAt) : NaN;
  const old = Number.isFinite(t) && now - t >= SNAPSHOT_OLD_HOURS * 3_600_000;
  const when = Number.isFinite(t) ? ` It was made ${madeAt(t)} ET.` : "";
  const base = "Fares come from a nightly snapshot and were already a few days old when it was made; they are not live.";
  if (offline) {
    return {
      text: age ? `Offline · snapshot ${age}` : "Offline · saved snapshot",
      label: `You're offline, so this is the saved snapshot.${when} ${base}`,
      old,
      offline,
    };
  }
  return { text: age ? `Snapshot · ${age}` : "Snapshot", label: `${base}${when}`, old, offline };
}

function madeAt(t: number): string {
  const d = new Date(t);
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  return `${day}, ${time}`;
}
