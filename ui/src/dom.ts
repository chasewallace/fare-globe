// Tiny HTML helpers. Every dynamic string goes through esc().
export function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only https links leave the app; they open in Safari (target=_blank) even from the standalone PWA. */
export function extLink(url: string | null | undefined, text: string, cls = "link"): string {
  if (!url || !/^https:\/\//.test(url)) return "";
  return `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
}

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T | null;
