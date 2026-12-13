// Loads public/api/antipode.json (or the sample file in fixtures mode). Null when absent or unreachable:
// the card then picks today's trip from the fares it already has (view.ts progressView).
import { usingFixtures } from "../api";
import { snapshotUrl } from "../static-api";
import type { ProgressDoc } from "./rule";

export async function loadProgress(): Promise<ProgressDoc | null> {
  if (usingFixtures()) {
    const mod = (await import("../../fixtures/antipode.json")) as unknown as { default: ProgressDoc };
    return { ...structuredClone(mod.default), asOf: new Date(Date.now() - 2 * 3600 * 1000).toISOString() };
  }
  try {
    const res = await fetch(snapshotUrl("antipode"), { headers: { accept: "application/json" } });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return null;
    return (await res.json()) as ProgressDoc;
  } catch {
    return null;
  }
}
