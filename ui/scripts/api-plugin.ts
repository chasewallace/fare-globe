// Vite plugin: the nightly snapshot lives in <repo>/public/api/*.json (written by scripts/export-snapshot.ts).
// - build: copies it to dist/api/ so the static host serves it next to the app.
// - dev: serves /api/<name>(.json) from it; a missing file falls through (the UI then uses sample data).
import { cpSync, existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

export function staticApiPlugin(apiDir: string): Plugin {
  let config: ResolvedConfig;
  const root = resolve(apiDir);
  return {
    name: "antipode-static-api",
    configResolved(c) {
      config = c;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://dev.local");
        if (!url.pathname.startsWith("/api/")) return next();
        let rel = url.pathname.slice("/api/".length);
        if (rel === "combos" && url.searchParams.get("country")) rel = `combos/${url.searchParams.get("country")!.toUpperCase()}`;
        if (!rel.endsWith(".json")) rel += ".json";
        const file = normalize(join(root, rel));
        if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.setHeader("cache-control", "no-cache");
        res.end(readFileSync(file));
      });
    },
    closeBundle() {
      if (config.command !== "build" || !existsSync(root)) return;
      cpSync(root, join(resolve(config.root, config.build.outDir), "api"), { recursive: true });
    },
  };
}
