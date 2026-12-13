// One ntfy sender (docs.ntfy.sh/publish), signature from docs/trip-builder-spec.md §6.5.
//
// The topic is a secret (on ntfy.sh anyone who knows it can read and post): it comes only from the NTFY_TOPIC
// environment variable (the GitHub Actions secret Chase sets) and is never written to the repo, a log or
// public/api. Errors carry the topic replaced by "***". Unset/blank topic: logs "ntfy not configured" and
// returns false; delivery never fails the nightly.
//
// Same conventions as src/ntfy.ts on duet/rare-find (PR #14): NTFY_TOPIC, optional NTFY_SERVER (https only),
// topic limited to [-_A-Za-z0-9]{1,64}, non-ASCII titles sent as RFC 2047 encoded words. Whichever lands
// second keeps one implementation: rare-find's sendPing can call ntfyRequest below, or this file can call
// rare-find's ntfyTarget/sendPing. The behaviour is the same either way.

export const DEFAULT_NTFY_SERVER = "https://ntfy.sh";
const TOPIC = /^[-_A-Za-z0-9]{1,64}$/;

export interface NtfyNote {
  title: string;
  body: string;
  tags: string[];
  click?: string;
  priority?: 1 | 2 | 3 | 4 | 5;
}

export interface NotifyOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  /** ntfy sequence id ([-_A-Za-z0-9], <= 64): lets a later run update or cancel this message */
  seq?: string;
}

export interface NtfyTarget {
  server: string;
  topic: string;
}

/** The target from env, or null when NTFY_TOPIC is unset/blank. Throws on a malformed topic or server. */
export function ntfyTargetFromEnv(env: Record<string, string | undefined>): NtfyTarget | null {
  const topic = (env.NTFY_TOPIC ?? "").trim();
  if (!topic) return null;
  if (!TOPIC.test(topic)) throw new Error("NTFY_TOPIC must be 1-64 letters, digits, '-' or '_'");
  const server = (env.NTFY_SERVER ?? "").trim().replace(/\/+$/, "") || DEFAULT_NTFY_SERVER;
  if (!/^https:\/\//.test(server)) throw new Error("NTFY_SERVER must be an https URL");
  return { server, topic };
}

const redact = (s: string, t: NtfyTarget) => s.split(t.topic).join("***");

/** Header values must be ISO-8859-1; ntfy reads RFC 2047 encoded words for anything else. */
export function headerSafe(s: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

/** One POST (or DELETE) to <server>/<topic>[/<seq>]. Throws with the topic redacted. */
export async function ntfyRequest(t: NtfyTarget, method: "POST" | "DELETE", init: { seq?: string; headers?: Record<string, string>; body?: string }, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (init.seq !== undefined && !TOPIC.test(init.seq)) throw new Error("ntfy sequence id must be 1-64 letters, digits, '-' or '_'");
  const url = `${t.server}/${t.topic}${init.seq ? `/${init.seq}` : ""}`;
  let res: Response;
  try {
    res = await fetchImpl(url, { method, headers: init.headers, body: init.body });
  } catch (e) {
    throw new Error(redact(`ntfy ${method} failed: ${(e as Error).message}`, t));
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(redact(`ntfy ${method} ${res.status}: ${text.slice(0, 200)}`, t));
  }
}

/** Send one notification. true = delivered; false = not configured or failed (logged, topic redacted). */
export async function sendNtfy(n: NtfyNote, o: NotifyOptions = {}): Promise<boolean> {
  const log = o.log ?? ((l: string) => console.log(l));
  let target: NtfyTarget | null;
  try {
    target = ntfyTargetFromEnv(o.env ?? process.env);
  } catch (e) {
    log(`ntfy not configured: ${(e as Error).message}`);
    return false;
  }
  if (!target) {
    log("ntfy not configured");
    return false;
  }
  const headers: Record<string, string> = { Title: headerSafe(n.title), Tags: n.tags.join(","), Priority: String(n.priority ?? 3) };
  if (n.click) headers.Click = n.click;
  try {
    await ntfyRequest(target, "POST", { seq: o.seq, headers, body: n.body }, o.fetchImpl);
    return true;
  } catch (e) {
    log(redact((e as Error).message, target));
    return false;
  }
}
