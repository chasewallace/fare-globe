// After `npm run build`: every icon, favicon and splash path referenced by dist/index.html,
// dist/manifest.webmanifest and the built CSS must exist in dist/. Also checks the app name (spec 17.1).
//   node scripts/check-icons.mjs
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dist = "dist";
const html = readFileSync(join(dist, "index.html"), "utf8");
const manifest = JSON.parse(readFileSync(join(dist, "manifest.webmanifest"), "utf8"));
const css = readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".css")).map((f) => readFileSync(join(dist, "assets", f), "utf8")).join("\n");

const refs = new Set();
const problems = [];
for (const m of html.matchAll(/<link[^>]+rel="(?:apple-touch-icon|icon|apple-touch-startup-image|manifest)"[^>]*href="([^"]+)"/g)) if (!m[1].startsWith("data:")) refs.add(m[1]);
// The 180x180 home-screen icon is inlined as a data: URL (ui/scripts/icon-plugin.ts), so it needs no request.
if (!/<link rel="apple-touch-icon" sizes="180x180" href="data:image\/png;base64,[A-Za-z0-9+/=]{1000,}"/.test(html)) problems.push("index.html needs the inline 180x180 apple-touch-icon");
for (const i of manifest.icons ?? []) refs.add(i.src);
for (const m of css.matchAll(/url\((\/(?:brand|icons)\/[^)]+)\)/g)) refs.add(m[1]);

for (const r of refs) if (!existsSync(join(dist, r))) problems.push(`missing in dist: ${r}`);
if (manifest.name !== "Antipode" || manifest.short_name !== "Antipode") problems.push("manifest name/short_name must be Antipode");
if (!/<title>Antipode<\/title>/.test(html)) problems.push("<title> must be Antipode");
if (!/name="apple-mobile-web-app-title" content="Antipode"/.test(html)) problems.push("apple-mobile-web-app-title must be Antipode");
const maskable = (manifest.icons ?? []).filter((i) => i.purpose === "maskable").map((i) => i.sizes);
if (!maskable.includes("192x192") || !maskable.includes("512x512")) problems.push("manifest needs maskable 192 and 512 entries");
if ((manifest.icons ?? []).some((i) => /any maskable|maskable any/.test(i.purpose ?? ""))) problems.push('do not combine "any maskable" in one entry');
if (existsSync(join(dist, "icons"))) problems.push("old dist/icons/ placeholder folder still present");
const splash = [...refs].filter((r) => r.includes("/splash/")).length;
if (splash !== 10) problems.push(`expected 10 splash links, found ${splash}`);

console.log(`${refs.size} referenced paths checked (${splash} splash)`);
for (const r of [...refs].sort()) console.log(`  ok ${r}`);
if (problems.length) {
  for (const p of problems) console.error(`FAIL ${p}`);
  process.exit(1);
}
console.log("PASS every referenced icon path exists in dist; names are Antipode");
