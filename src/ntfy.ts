// ntfy delivery for rare-find alerts (docs.ntfy.sh/publish). One POST per ping to <server>/<topic>/<seq>,
// so each ping has its own sequence id: later pings use ntfy's scheduled delivery (the Delay header) and
// can be cancelled with DELETE <server>/<topic>/<seq> before they go out.
//
// The topic is a secret (anyone who knows it can read and post): it comes from NTFY_TOPIC and is never
// logged. Errors are reported with the topic replaced by "***".
import type { Ping, PushMessage } from "./alerts";

export const DEFAULT_NTFY_SERVER = "https://ntfy.sh";
const TOPIC = /^[-_A-Za-z0-9]{1,64}$/;

export interface NtfyTarget {
  server: string;
  topic: string;
}

/** The target from env, or null when NTFY_TOPIC is unset/blank (alerts then skip delivery). Throws on a malformed topic. */
export function ntfyTarget(env: Record<string, string | undefined>): NtfyTarget | null {
  const topic = (env.NTFY_TOPIC ?? "").trim();
  if (!topic) return null;
  if (!TOPIC.test(topic)) throw new Error("NTFY_TOPIC must be 1-64 letters, digits, '-' or '_'");
  const server = (env.NTFY_SERVER ?? "").trim().replace(/\/+$/, "") || DEFAULT_NTFY_SERVER;
  if (!/^https:\/\//.test(server)) throw new Error("NTFY_SERVER must be an https URL");
  return { server, topic };
}

const redact = (s: string, t: NtfyTarget) => s.split(t.topic).join("***");

/** Header values must be ISO-8859-1; ntfy reads RFC 2047 encoded words for anything else. */
function headerSafe(s: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

export async function sendPing(t: NtfyTarget, ping: Ping, msg: PushMessage, fetchImpl: typeof fetch = fetch): Promise<void> {
  const headers: Record<string, string> = {
    Title: headerSafe(msg.title),
    Tags: msg.tags.join(","),
    Priority: String(msg.priority),
  };
  if (msg.click) headers.Click = msg.click;
  if (ping.delayHours > 0) headers.Delay = `${ping.delayHours}h`;
  await call(t, "POST", ping.seq, fetchImpl, { headers, body: msg.body });
}

export async function cancelPing(t: NtfyTarget, ping: Ping, fetchImpl: typeof fetch = fetch): Promise<void> {
  await call(t, "DELETE", ping.seq, fetchImpl);
}

async function call(t: NtfyTarget, method: string, seq: string, fetchImpl: typeof fetch, init: { headers?: Record<string, string>; body?: string } = {}): Promise<void> {
  const url = `${t.server}/${t.topic}/${encodeURIComponent(seq)}`;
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
