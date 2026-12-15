// Vite plugin: puts the 180x180 home-screen icon straight into index.html as a data: URL.
//
// Why (Dec 15): Add to Home Screen on Chase's iPhone showed no icon. The icon files are fine and are in
// dist/, so the likely cause is that the site sits behind Vercel Authentication: the icon (and manifest)
// requests that iOS makes for the home-screen tile can arrive without the sign-in cookie and get the
// Vercel login redirect instead of the PNG. An icon inside the page needs no request at all, so it shows
// whatever the protection does. The file links for the other sizes stay as they were.
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

export const ICON_LINK = '<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png" />';

/** The <link> for a 180x180 PNG as a data: URL. */
export function inlineIconLink(png: Buffer): string {
  return `<link rel="apple-touch-icon" sizes="180x180" href="data:image/png;base64,${png.toString("base64")}" />`;
}

/** index.html with the 180 icon link swapped for its inline copy (unchanged if the link isn't there). */
export function inlineIcon(html: string, png: Buffer): string {
  return html.includes(ICON_LINK) ? html.replace(ICON_LINK, inlineIconLink(png)) : html;
}

export function inlineIconPlugin(pngPath: string): Plugin {
  return {
    name: "antipode-inline-touch-icon",
    transformIndexHtml: (html) => inlineIcon(html, readFileSync(pngPath)),
  };
}
