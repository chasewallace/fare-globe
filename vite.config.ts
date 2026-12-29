// Front end build (ui/). Output goes to dist/ (static site, deployed by Vercel; see vercel.json).
// The nightly snapshot in public/api/*.json is copied to dist/api/ and served in dev by staticApiPlugin.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { serviceWorkerPlugin } from "./ui/scripts/sw-plugin.ts";
import { staticApiPlugin } from "./ui/scripts/api-plugin.ts";
import { offlineIndexPlugin } from "./ui/scripts/offline-plugin.ts";
import { inlineIconPlugin } from "./ui/scripts/icon-plugin.ts";
import { vercelHeadersPlugin } from "./ui/scripts/headers-plugin.ts";

export default defineConfig({
  root: "ui",
  publicDir: "public",
  base: "/",
  resolve: {
    // Audit 3, 2.7: globe.gl imports three.js's WebGPU half and a hexagon library that Antipode never calls.
    alias: [
      { find: /^three\/webgpu$/, replacement: fileURLToPath(new URL("./ui/stubs/three-webgpu.js", import.meta.url)) },
      { find: /^three\/tsl$/, replacement: fileURLToPath(new URL("./ui/stubs/three-tsl.js", import.meta.url)) },
      { find: /^h3-js$/, replacement: fileURLToPath(new URL("./ui/stubs/h3-js.js", import.meta.url)) },
    ],
  },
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
    chunkSizeWarningLimit: 2500,
  },
  plugins: [
    // The iPhone home-screen icon inside index.html, so it needs no request (ui/scripts/icon-plugin.ts).
    inlineIconPlugin(fileURLToPath(new URL("./ui/public/brand/apple-touch-icon.png", import.meta.url))),
    serviceWorkerPlugin(),
    staticApiPlugin(fileURLToPath(new URL("./public/api", import.meta.url))),
    // After serviceWorkerPlugin, so offline-snapshot.json stays out of the precache list.
    offlineIndexPlugin(fileURLToPath(new URL("./public/api", import.meta.url))),
    // `vite preview` sends vercel.json's headers, so the e2e suite runs with the security policy on.
    vercelHeadersPlugin(fileURLToPath(new URL("./vercel.json", import.meta.url))),
  ],
});
