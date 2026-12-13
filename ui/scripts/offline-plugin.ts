// Vite plugin (build only): writes /offline-snapshot.json, the list of files the offline home-screen app
// saves (FLAGS.offline; ui/src/offline/snapshot.ts). It lists every file of the nightly snapshot in
// <repo>/public/api as the URL the app fetches it at, plus static files the app loads at runtime but the
// service worker doesn't precache. The nightly bot commits a new snapshot to main, which redeploys, so the
// list always matches the deployed snapshot. Must come after serviceWorkerPlugin in vite.config.ts so this
// file is never precached (the page always fetches it fresh).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

/** Loaded at runtime, skipped by the shell precache (see SKIP_PUBLIC in sw-plugin.ts). The 4096 map is left out on purpose. */
const EXTRAS = ["generated/places.json"];

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(relative(base, p).split(sep).join("/"));
  }
  return out;
}

export function buildOfflineIndex(apiDir: string, publicDir: string) {
  const files: { url: string; bytes: number }[] = [];
  if (existsSync(apiDir)) {
    for (const f of walk(apiDir).sort()) {
      if (!f.endsWith(".json")) continue;
      files.push({ url: `/api/${f}`, bytes: statSync(join(apiDir, f)).size });
    }
  }
  for (const f of EXTRAS) {
    const p = join(publicDir, f);
    if (existsSync(p)) files.push({ url: `/${f}`, bytes: statSync(p).size });
  }
  let generatedAt = "";
  try {
    generatedAt = String(JSON.parse(readFileSync(join(apiDir, "globe.json"), "utf8")).generatedAt ?? "");
  } catch {
    /* no snapshot in this checkout */
  }
  return { version: 1 as const, generatedAt, totalBytes: files.reduce((n, f) => n + f.bytes, 0), files };
}

export function offlineIndexPlugin(apiDir: string): Plugin {
  let config: ResolvedConfig;
  return {
    name: "antipode-offline-index",
    apply: "build",
    configResolved(c) {
      config = c;
    },
    generateBundle() {
      const index = buildOfflineIndex(apiDir, config.publicDir);
      if (!index.generatedAt) return; // no snapshot: nothing to save offline
      this.emitFile({ type: "asset", fileName: "offline-snapshot.json", source: JSON.stringify(index) });
    },
  };
}
