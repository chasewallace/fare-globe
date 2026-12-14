// Trip postcard: turns the card's fare into a PNG and hands it to the share sheet (or downloads it).
import "./postcard.css";
// The markup is in svg.ts; this file only does browser work (rasterize, share).
import { H, W } from "./svg";

export { dateLine, kmBetween, nightsBetween, postcardSvg, seenLine, type PostcardInput } from "./svg";

/** The button on the country card, carrying the fare it shows (the card is HTML, so the fare rides along). */
export function postcardButtonHtml(f: { price: number; depart: string; return: string | null; originAirport: string; destAirport: string; destCity: string; destCityName: string; countryCode: string; seenDaysAgo: number; trip?: { kind?: string } }): string {
  if (!f.return) return "";
  const d: Record<string, string> = {
    action: "postcard",
    price: String(f.price),
    d: f.depart,
    r: f.return,
    o: f.originAirport,
    dest: f.destAirport,
    city: f.destCity,
    name: f.destCityName,
    cc: f.countryCode,
    seen: String(f.seenDaysAgo),
    kind: f.trip?.kind === "two-one-ways" ? "2" : "1",
  };
  const attrs = Object.entries(d)
    .map(([k, v]) => `data-${k}="${v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"`)
    .join(" ");
  return `<button type="button" class="pc-btn" ${attrs}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>Share as postcard</button>`;
}

/** SVG string -> PNG blob at 1080 x 1350. */
export async function svgToPng(svg: string): Promise<Blob> {
  const img = new Image();
  img.decoding = "async";
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("postcard image failed"));
    img.src = url;
  });
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  canvas.getContext("2d")!.drawImage(img, 0, 0, W, H);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png"));
}

/** Share the PNG (iOS share sheet), else download it. Resolves to what happened. */
export async function sharePng(blob: Blob, filename: string, title: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], filename, { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return "cancelled";
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return "downloaded";
}

/** "antipode-windhoek-2027-03-03.png" */
export function postcardFilename(name: string, depart: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `antipode-${slug || "trip"}-${depart}.png`;
}

/**
 * Show the finished postcard over the app with Share and Close. Sharing from a fresh tap (not straight after
 * the async render) keeps iOS Safari's share sheet working, and the picture can also be long-pressed to save.
 */
export function showPostcard(blob: Blob, filename: string, title: string, toast: (t: string) => void): void {
  document.querySelector(".pc-overlay")?.remove();
  const url = URL.createObjectURL(blob);
  const el = document.createElement("div");
  el.className = "pc-overlay";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Trip postcard");
  el.innerHTML = `<div class="pc-frame"><img class="pc-img" alt="" src="${url}"><div class="pc-actions"><button type="button" class="pc-share" data-pc="share">Share</button><button type="button" class="pc-close" data-pc="close">Close</button></div><div class="pc-hint">Or press and hold the picture to save it.</div></div>`;
  (el.querySelector(".pc-img") as HTMLImageElement).alt = title;
  const close = () => {
    el.remove();
    URL.revokeObjectURL(url);
  };
  el.addEventListener("click", async (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-pc]");
    if (!t) {
      if (e.target === el) close();
      return;
    }
    if (t.dataset.pc === "close") return close();
    const r = await sharePng(blob, filename, title);
    if (r === "downloaded") toast("Postcard saved");
  });
  document.body.appendChild(el);
}
