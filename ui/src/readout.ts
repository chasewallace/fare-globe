// The phone readout (Audit 3, 6.4): hold the title for a second to show it, tap it to hide it. It costs nothing
// while hidden: no timers, no frames, one listener on the document. Screens imports it for its side effects;
// the title is any element with `data-readout`, or the top bar's <h1>.
//
//   page 60 fps, slowest 5% 17 ms, worst 17 ms
//   globe 0 frames in 2 s, lost 0
//   page 440x956 of 440x956, top 62, bottom 34
//   keyboard shift 0, prices 2026-12-13 06:22
const HOLD_MS = 1000;
const WINDOW_MS = 2000;
const TITLE = "[data-readout], header h1, .top h1";

let lost = 0;
// A lost context doesn't bubble; the capture phase still passes the window.
window.addEventListener("webglcontextlost", () => void lost++, true);

interface App {
  globe?: () => { g: { renderer(): { info: { render: { frame: number } } } } };
  state?: { globe?: { asOf?: string } | null };
}
const app = () => (window as unknown as { antipode?: App }).antipode;

/** Frame stats from a list of frame durations (ms): fps over the window, the slowest 5% and the worst. */
export function frameLine(times: number[], spanMs: number): string {
  if (!times.length) return "page 0 fps, slowest 5% 0 ms, worst 0 ms";
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const fps = Math.round((times.length / Math.max(spanMs, 1)) * 1000);
  return `page ${fps} fps, slowest 5% ${Math.round(p95)} ms, worst ${Math.round(sorted[sorted.length - 1])} ms`;
}

/** "2026-12-13 06:22" in the phone's own time, from the snapshot's ISO time. */
export function pricesLine(asOf: string | undefined | null): string {
  if (!asOf || Number.isNaN(Date.parse(asOf))) return "prices unknown";
  const d = new Date(asOf);
  const p = (n: number) => String(n).padStart(2, "0");
  return `prices ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

let box: HTMLPreElement | null = null;
let raf = 0;
let timer = 0;

function inset(name: string) {
  return Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0);
}

function globeFrames(): number | null {
  try {
    return app()?.globe?.().g.renderer().info.render.frame ?? null;
  } catch {
    return null; // no globe (WebGL refused): the stand-in has no renderer
  }
}

function open() {
  if (box) return;
  box = document.createElement("pre");
  box.className = "readout";
  box.setAttribute("role", "status");
  box.style.cssText =
    "position:fixed;left:8px;right:8px;top:calc(max(var(--sat,0px),20px) + 48px);z-index:9999;margin:0;padding:8px 10px;" +
    "font:12px/1.45 ui-monospace,Menlo,monospace;color:#fff;background:rgba(0,0,0,.82);border-radius:8px;white-space:pre-wrap";
  box.addEventListener("click", close);
  document.body.append(box);
  const frames: { t: number; d: number }[] = [];
  const globe: { t: number; n: number }[] = [];
  let last = performance.now();
  const tick = (now: number) => {
    frames.push({ t: now, d: now - last });
    last = now;
    while (frames.length && now - frames[0].t > WINDOW_MS) frames.shift();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  const draw = () => {
    const now = performance.now();
    const n = globeFrames();
    if (n != null) globe.push({ t: now, n });
    while (globe.length > 1 && now - globe[0].t > WINDOW_MS) globe.shift();
    const drawn = globe.length > 1 ? globe[globe.length - 1].n - globe[0].n : 0;
    const span = frames.length ? now - frames[0].t : 0;
    const vv = window.visualViewport;
    const shift = Math.round(window.scrollY + (vv?.offsetTop ?? 0));
    const full = `${document.documentElement.clientWidth}x${document.documentElement.clientHeight}`;
    box!.textContent = [
      // The readout's own frames: the page is drawing because it's open, so the globe's count is the one that matters.
      frameLine(frames.slice(1).map((f) => f.d), span),
      n == null ? `globe off, lost ${lost}` : `globe ${drawn} frames in ${Math.round(WINDOW_MS / 1000)} s, lost ${lost}`,
      `page ${window.innerWidth}x${window.innerHeight} of ${full}, top ${inset("--sat")}, bottom ${inset("--sab")}`,
      `keyboard shift ${shift}, ${pricesLine(app()?.state?.globe?.asOf)}`,
    ].join("\n");
  };
  draw();
  timer = window.setInterval(draw, 500);
}

function close() {
  cancelAnimationFrame(raf);
  clearInterval(timer);
  box?.remove();
  box = null;
}

let hold = 0;
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!(e.target as Element | null)?.closest?.(TITLE)) return;
    clearTimeout(hold);
    hold = window.setTimeout(() => (box ? close() : open()), HOLD_MS);
  },
  { passive: true },
);
for (const type of ["pointerup", "pointercancel", "pointerleave"]) document.addEventListener(type, () => clearTimeout(hold), { passive: true });
// iOS shows its own menu on a long press of text; the title's hold is ours.
document.addEventListener("contextmenu", (e) => {
  if ((e.target as Element | null)?.closest?.(TITLE)) e.preventDefault();
});
