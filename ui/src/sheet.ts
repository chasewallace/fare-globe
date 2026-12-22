// Bottom sheet with collapsed / half / full detents (spec §6.1). Moves by transform only, animated
// with a spring (response .35s, damping .85). The content scrolls only at the full detent; a pull
// down from the top of the content at full hands the gesture back to the sheet.
export type Detent = "collapsed" | "half" | "full";

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The half detent never takes more than this share of the viewport, so a short screen (iPhone SE, or any
 * iPhone in a Safari tab with its toolbars) keeps a band of globe above a 400/496 px card. 0.625 leaves
 * the iPhone 15 home-screen app as designed (496 + 34 = 530 <= 532).
 */
export const HALF_MAX_FRACTION = 0.625;

export function halfDetentHeight(viewportH: number, fullH: number, halfH: number, sab: number): number {
  return Math.min(fullH, halfH + sab, Math.floor(viewportH * HALF_MAX_FRACTION));
}

export class Sheet {
  private y = 0; // translateY in px (0 = full height visible)
  private target = 0;
  private velocity = 0;
  private raf = 0;
  detent: Detent = "half";
  private halfHeight = 400;
  private listeners: ((d: Detent, top: number) => void)[] = [];
  private collapseGuard: (() => boolean) | null = null;
  private drag: { startY: number; startPos: number; lastY: number; lastT: number; v: number; fromContent: boolean } | null =
    null;

  constructor(
    readonly el: HTMLElement,
    readonly body: HTMLElement,
  ) {
    const opts = { passive: false } as AddEventListenerOptions;
    el.addEventListener("touchstart", (e) => this.onStart(e.touches[0].clientY, e.target as Node), opts);
    el.addEventListener("touchmove", (e) => this.onMove(e.touches[0].clientY, e), opts);
    el.addEventListener("touchend", () => this.onEnd(), opts);
    el.addEventListener("touchcancel", () => this.onEnd(), opts);
    el.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("button, a, input, label")) return;
      this.onStart(e.clientY, e.target as Node);
      const move = (ev: MouseEvent) => this.onMove(ev.clientY, ev);
      const up = () => {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
        this.onEnd();
      };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
    });
    window.addEventListener("resize", () => this.snap(this.detent, false));
  }

  onChange(fn: (d: Detent, top: number) => void) {
    this.listeners.push(fn);
  }

  /**
   * Called before the sheet goes to the collapsed peek (a swipe down, or any other path). Return true to
   * take over instead: main.ts closes an open destination card back to the list, so a card is never left
   * as a ~98 px sliver with a small close button to hunt for (iPhone Safari).
   */
  onCollapse(fn: () => boolean) {
    this.collapseGuard = fn;
  }

  private safe(name: string) {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
  }

  private fullHeight() {
    return window.innerHeight - Math.max(this.safe("--sat"), 20) - 8;
  }

  heightOf(d: Detent) {
    const full = this.fullHeight();
    if (d === "full") return full;
    if (d === "collapsed") return Math.min(full, 98 + this.safe("--sab"));
    return halfDetentHeight(window.innerHeight, full, this.halfHeight, this.safe("--sab"));
  }

  /** Half-detent height (without the home-indicator inset): ~400 home, ~496 cards. */
  setHalfHeight(h: number) {
    this.halfHeight = h;
  }

  private posFor(d: Detent) {
    return this.fullHeight() - this.heightOf(d);
  }

  top() {
    return window.innerHeight - this.fullHeight() + this.y;
  }

  snap(d: Detent, animate = true) {
    if (d === "collapsed" && this.collapseGuard?.()) return;
    this.detent = d;
    this.el.style.height = `${this.fullHeight()}px`;
    this.el.dataset.detent = d;
    this.body.style.overflowY = d === "full" ? "auto" : "hidden";
    if (d !== "full") this.body.scrollTop = 0;
    this.target = this.posFor(d);
    if (!animate || reducedMotion()) {
      this.y = this.target;
      this.velocity = 0;
      this.apply();
      this.emit();
      return;
    }
    this.animate();
  }

  private emit() {
    const t = this.window_top();
    for (const fn of this.listeners) fn(this.detent, t);
  }

  private window_top() {
    return window.innerHeight - this.heightOf(this.detent);
  }

  private apply() {
    this.el.style.transform = `translate3d(0, ${this.y.toFixed(1)}px, 0)`;
  }

  private animate() {
    cancelAnimationFrame(this.raf);
    const k = 322; // stiffness for response .35s
    const c = 2 * 0.85 * Math.sqrt(k);
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const a = -k * (this.y - this.target) - c * this.velocity;
      this.velocity += a * dt;
      this.y += this.velocity * dt;
      this.apply();
      if (Math.abs(this.y - this.target) < 0.5 && Math.abs(this.velocity) < 5) {
        this.y = this.target;
        this.velocity = 0;
        this.apply();
        this.emit();
        return;
      }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  private onStart(clientY: number, target: Node) {
    cancelAnimationFrame(this.raf);
    const inContent = this.body.contains(target);
    this.drag = { startY: clientY, startPos: this.y, lastY: clientY, lastT: performance.now(), v: 0, fromContent: inContent };
  }

  private onMove(clientY: number, e: Event) {
    const d = this.drag;
    if (!d) return;
    const dy = clientY - d.startY;
    if (d.fromContent && this.detent === "full") {
      // Let the content scroll unless it's at the top and the finger moves down.
      if (this.body.scrollTop > 0 || dy < 0) {
        d.startY = clientY;
        d.startPos = this.y;
        return;
      }
    }
    if (Math.abs(dy) < 3) return;
    e.preventDefault();
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT);
    d.v = ((clientY - d.lastY) / dt) * 1000;
    d.lastY = clientY;
    d.lastT = now;
    const min = this.posFor("full");
    const max = this.posFor("collapsed");
    let pos = d.startPos + dy;
    if (pos < min) pos = min - (min - pos) * 0.55 * 0.3;
    if (pos > max) pos = max + (pos - max) * 0.55;
    this.y = pos;
    this.apply();
  }

  private onEnd() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (Math.abs(this.y - d.startPos) < 3 && Math.abs(d.v) < 50) {
      // a tap, not a drag
      if (this.y !== this.target) this.snap(this.detent);
      return;
    }
    const projected = this.y + d.v * 0.18;
    const options: Detent[] = ["full", "half", "collapsed"];
    let best: Detent = this.detent;
    let bestDist = Infinity;
    for (const o of options) {
      const dist = Math.abs(this.posFor(o) - projected);
      if (dist < bestDist) {
        bestDist = dist;
        best = o;
      }
    }
    this.velocity = d.v;
    this.snap(best);
  }
}
