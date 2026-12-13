// Front end build (ui/). Output goes to dist/, which wrangler.toml serves as static assets.
import { defineConfig } from "vite";
import { serviceWorkerPlugin } from "./ui/scripts/sw-plugin.ts";

export default defineConfig({
  root: "ui",
  publicDir: "public",
  base: "/",
  build: {
    rollupOptions: {
      output: {
        // Sample-data chunks get their own folder so the service worker never precaches them.
        chunkFileNames: (chunk) =>
          chunk.facadeModuleId && chunk.facadeModuleId.includes("/fixtures/")
            ? "assets/fixtures/[name]-[hash].js"
            : "assets/[name]-[hash].js",
      },
    },
    outDir: "../dist",
    emptyOutDir: true,
    target: ["safari15", "es2020"],
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
  },
  server: {
    // `npm run dev` proxies /api to a local `wrangler dev` (port 8787) when one is running.
    proxy: { "/api": { target: "http://127.0.0.1:8787", changeOrigin: true } },
  },
  plugins: [serviceWorkerPlugin()],
});
