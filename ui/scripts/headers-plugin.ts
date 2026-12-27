// Vite plugin: `vite preview` sends the same headers and rewrites as vercel.json (Audit 4 P0.12), so the
// end-to-end suite runs with the Content-Security-Policy on, as the site does. Preview only: the dev server
// injects inline scripts of its own that the policy would rightly refuse.
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

interface VercelJson {
  headers?: { source: string; headers: { key: string; value: string }[] }[];
  rewrites?: { source: string; destination: string }[];
}

/** Vercel's `source` patterns, as used in vercel.json: literal paths with `(.*)` groups. */
export function sourceRegex(source: string): RegExp {
  const parts = source.split("(.*)").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join("(.*)")}$`);
}

/** The headers vercel.json sends for a path, later rules overriding earlier ones (Vercel's own order). */
export function headersFor(cfg: VercelJson, path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of cfg.headers ?? []) if (sourceRegex(rule.source).test(path)) for (const h of rule.headers) out[h.key] = h.value;
  return out;
}

/** The first rewrite that matches, with `$1` filled in; null when none does. */
export function rewriteFor(cfg: VercelJson, path: string): string | null {
  for (const r of cfg.rewrites ?? []) {
    const m = sourceRegex(r.source).exec(path);
    if (m) return r.destination.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? "");
  }
  return null;
}

export function vercelHeadersPlugin(vercelJson: string): Plugin {
  return {
    name: "antipode-vercel-headers",
    configurePreviewServer(server) {
      const cfg = JSON.parse(readFileSync(vercelJson, "utf8")) as VercelJson;
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://preview.local");
        for (const [k, v] of Object.entries(headersFor(cfg, url.pathname))) {
          // Content-Type comes from the file served; the rest as vercel.json says.
          if (k.toLowerCase() !== "content-type") res.setHeader(k, v);
        }
        const to = url.pathname.startsWith("/api/") && !url.pathname.endsWith(".json") ? rewriteFor(cfg, url.pathname) : null;
        if (to && to !== url.pathname && to.endsWith(".json")) req.url = to + url.search;
        next();
      });
    },
  };
}
