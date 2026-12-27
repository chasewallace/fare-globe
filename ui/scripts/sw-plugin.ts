// Vite plugin: emits sw.js from ui/sw-template.js with the app-shell precache list and a version
// hash filled in at build time. Fixture chunks (sample data) are never precached.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

// iOS fetches startup images itself; the icon masters are not referenced by the app.
// Satellite and Calm bases load only when picked (the service worker caches them then).
const SKIP_PUBLIC = [/^generated\/textures\/standard-4096\.jpg$/, /^generated\/textures\/(satellite|calm)-\d+\.jpg$/, /^generated\/places\.json$/, /^startup\//, /^brand\/splash\//, /^brand\/antipode-icon(-1024\.png|\.svg)$/];

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, base));
    else out.push(relative(base, p).split(sep).join("/"));
  }
  return out;
}

export function serviceWorkerPlugin(): Plugin {
  let config: ResolvedConfig;
  let list: string[] = [];
  return {
    name: "fare-globe-sw",
    apply: "build",
    configResolved(c) {
      config = c;
    },
    generateBundle(_opts, bundle) {
      const files = new Set<string>(["/"]);
      for (const name of Object.keys(bundle)) {
        if (name.startsWith("assets/fixtures/") || name.endsWith(".map")) continue;
        if (/^assets\/satellite-[\w-]+\.jpg$/.test(name)) continue; // Satellite's picture loads when picked (C82); the worker caches it then
        files.add("/" + name);
      }
      try {
        for (const f of walk(config.publicDir)) {
          if (SKIP_PUBLIC.some((r) => r.test(f)) || f.startsWith(".")) continue;
          files.add("/" + f);
        }
      } catch {
        /* no public dir */
      }
      list = [...files].sort();
    },
    // Once index.html is on disk. The version covers what is in the files: a new theme script or icon has no new name.
    closeBundle() {
      const out = resolve(config.root, config.build.outDir), hash = createHash("sha256");
      for (const f of list) hash.update(f).update(readFileSync(join(out, f === "/" ? "index.html" : f)));
      const template = readFileSync(join(config.root, "sw-template.js"), "utf8");
      const version = hash.update(template).digest("hex").slice(0, 12);
      writeFileSync(join(out, "sw.js"), template.replace("__PRECACHE__", () => JSON.stringify(list)).replace("__VERSION__", JSON.stringify(version)));
    },
  };
}
