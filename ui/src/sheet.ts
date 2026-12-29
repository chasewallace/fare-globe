// The bottom sheet: four stops, dock / peek / half / full (Audit 2, 4.3; Audit 4 C91 to C104). Heights live
// only here (C92), from A2's four formulas, and the sheet writes `--sheet-top` for the CSS. It moves by
// transform only and snaps on a spring stepped in real time (A1 5.3). The content scrolls only at `full`;
// dragging a half-open sheet up grows it to `full` first and then scrolls (C98), and a pull down from the
// top of the content at `full` hands the gesture back to the sheet.
//
// Touch: each drag follows its own finger (A3 3.2), picks a direction once after 6 px and leaves sideways
// scrolling to the browser (A1 5.3), times with e.timeStamp, and calls preventDefault() only when the event
// can be cancelled (C103). A release lands on the stop nearest where 0.18 s of travel would take it, and one
// stop further when that's the stop it started from and the flick was over 600 pt/s (C100). Past `dock` or
// `full` it rubber-bands by 24 pt at most (C101). A tap on the grabber raises the sheet one stop (C99).
export type Detent = "dock" | "peek" | "half" | "full";

/** Lowest to highest. */
export const DETENTS: readonly Detent[] = ["dock", "peek", "half", "full"];

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Rubber band past either end (C101). */
export const RUBBER_MAX = 24;
/** A flick this fast (pt/s) that would land back where it started goes one stop further (C100). */
export const FLICK = 600;
/** How far ahead a release is projected, in seconds (the code's rule, C100). */
const PROJECT_S = 0.18;
/** A finger still for this long before lifting is a release, not a fling (A1 5.3). */
const HELD_MS = 80;
/** Pick a direction once the finger has moved this far (A1 5.3). */
const AXIS_PX = 6;

/**
 * A screen that sizes its own half stop (Landfall, A1 5.2) is capped at this share of the viewport, so a
 * short screen keeps a band of globe above it.
 */
export const HALF_MAX_FRACTION = 0.625;

export function halfDetentHeight(viewportH: number, fullH: number, halfH: number, sab: number): number {
  return Math.min(fullH, halfH + sab, Math.floor(viewportH * HALF_MAX_FRACTION));
}

export interface Insets {
  /** env(safe-area-inset-top) */
  top: number;
  /** env(safe-area-inset-bottom) */
  bottom: number;
}

/**
 * A2 4.3's four heights, measured from the bottom of the screen (home bar included). `vh` is 100dvh, the
 * window's inner height; never screen.height (A3 2.4).
 *   dock  174 + max(bottom, 8)          208, 208, 182 on a 17 Pro Max, 15 Pro, SE
 *   peek  max(42dvh, 286)               402, 358, 286
 *   half  62dvh                         593, 528, 414
 *   full  0.92 × (100dvh − safe top)    822, 730, 595, where safe top = max(top, 20)
 * Each is capped at `full`, so a very short window still orders them.
 */
export function stopHeights(vh: number, inset: Insets): Record<Detent, number> {
  const full = 0.92 * (vh - Math.max(inset.top, 20));
  return {
    dock: Math.min(full, 174 + Math.max(inset.bottom, 8)),
    peek: Math.min(full, Math.max(0.42 * vh, 286)),
    half: Math.min(full, 0.62 * vh),
    full,
  };
}

/** Where a release lands (C100). `positions` are translateY values per stop (bigger = lower on screen). */
export function landing(positions: Record<Detent, number>, y: number, v: number, from: Detent): Detent {
  const projected = y + v * PROJECT_S;
  let best: Detent = from;
  let bestDist = Infinity;
  for (const d of DETENTS) {
    const dist = Math.abs(positions[d] - projected);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  if (best === from && Math.abs(v) > FLICK) {
    const i = DETENTS.indexOf(from) + (v < 0 ? 1 : -1); // a flick up (v < 0) raises the sheet
    if (i >= 0 && i < DETENTS.length) best = DETENTS[i];
  }
  return best;
}

/** How far past an end the sheet shows for `over` pt of finger travel: 0.55 at first, never 24 or more. */
export function rubber(over: number): number {
  if (over <= 0) return 0;
  const k = 0.55;
  return (RUBBER_MAX * k * over) / (RUBBER_MAX + k * over);
}

interface Drag {
  id: number | null; // the touch's identifier; null for the mouse
  from: Detent;
  startX: number;
  startY: number;
  startPos: number;
  lastY: number;
  lastT: number;
  v: number;
  fromContent: boolean;
  fromGrabber: boolean;
  sideways: boolean;
  axis: "x" | "y" | null;
  /** The sheet itself has moved in this gesture. */
  moved: boolean;
  /** After growing to `full` mid-drag (C98): content scroll at the start of the hand-driven scroll. */
  scrollFrom: number;
}

export class Sheet {
  private y = 0; // translateY in px (0 = full height visible)
  private target = 0;
  private velocity = 0;
  private raf = 0;
  detent: Detent = "half";
  private halfOverride: number | null = null;
  private listeners: ((d: Detent, top: number) => void)[] = [];
  private collapseGuard: (() => boolean) | null = null;
  private drag: Drag | null = null;
  /** A drag that grew the sheet to `full` now scrolls the content by hand (iOS can't start a native scroll mid-gesture). */
  private handScroll = false;
  /** Insets read once per drag or snap, never inside a drag frame. */
  private inset: Insets = { top: 0, bottom: 0 };

  constructor(
    readonly el: HTMLElement,
    readonly body: HTMLElement,
  ) {
    const opts = { passive: false } as AddEventListenerOptions;
    // touches[0] can be a finger on the globe (A3 3.2): follow the one that started on the sheet.
    const mine = (e: TouchEvent) => [...e.changedTouches].find((t) => t.identifier === this.drag?.id);
    el.addEventListener(
      "touchstart",
      (e) => {
        const t = e.changedTouches[0];
        if (!this.drag && t) this.onStart(t.clientX, t.clientY, e.target as Node, t.identifier, e.timeStamp);
      },
      opts,
    );
    el.addEventListener(
      "touchmove",
      (e) => {
        const t = mine(e);
        if (t) this.onMove(t.clientX, t.clientY, e);
      },
      opts,
    );
    el.addEventListener("touchend", (e) => void (mine(e) && this.onEnd(e.timeStamp)), opts);
    // iOS took the touch (a call, Control Center): go back where it was, don't fling.
    el.addEventListener(
      "touchcancel",
      (e) => {
        if (!mine(e)) return;
        this.drag = null;
        this.handScroll = false;
        this.velocity = 0;
        this.snap(this.detent);
      },
      opts,
    );
    el.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("button, a, input, label, select, textarea")) return;
      e.preventDefault(); // no text selection, so the next press can't start a native drag (A1 5.3)
      this.onStart(e.clientX, e.clientY, e.target as Node, null, e.timeStamp);
      const move = (ev: MouseEvent) => this.onMove(ev.clientX, ev.clientY, ev);
      const up = (ev: MouseEvent) => {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
        this.onEnd(ev.timeStamp);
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
   * Called before the sheet goes to `dock` (a swipe down, or any other path). Return true to take over
   * instead: main.ts closes an open fare back to the list (C99), so a card is never left as a sliver.
   */
  onCollapse(fn: () => boolean) {
    this.collapseGuard = fn;
  }

  private readInsets() {
    const cs = getComputedStyle(document.documentElement);
    const n = (name: string) => parseFloat(cs.getPropertyValue(name)) || 0;
    this.inset = { top: n("--sat"), bottom: n("--sab") };
  }

  private heights() {
    const h = stopHeights(window.innerHeight, this.inset);
    if (this.halfOverride != null) h.half = halfDetentHeight(window.innerHeight, h.full, this.halfOverride, this.inset.bottom);
    return h;
  }

  private fullHeight() {
    return this.heights().full;
  }

  /** A stop's height from the bottom of the screen, home bar included. */
  heightOf(d: Detent) {
    return this.heights()[d];
  }

  /**
   * A screen that sizes its own half stop: Landfall's answer panel (A1 5.2), the only caller left (C104).
   * In pt, without the home bar. `null` goes back to A2's 62dvh.
   */
  setHalfHeight(h: number | null) {
    this.halfOverride = h;
  }

  private positions(): Record<Detent, number> {
    const h = this.heights();
    return { dock: h.full - h.dock, peek: h.full - h.peek, half: h.full - h.half, full: 0 };
  }

  private posFor(d: Detent) {
    return this.positions()[d];
  }

  /** The sheet's top edge on screen, now (moving or not). */
  top() {
    return window.innerHeight - this.fullHeight() + this.y;
  }

  /** Go to a stop. `"collapsed"` is the Release 1 name for `dock`. */
  snap(d: Detent | "collapsed", animate = true) {
    if (d === "collapsed") d = "dock";
    if (d === "dock" && this.collapseGuard?.()) return;
    cancelAnimationFrame(this.raf);
    this.readInsets();
    this.detent = d;
    this.el.style.height = `${this.fullHeight()}px`;
    this.el.dataset.detent = d;
    this.body.style.overflowY = d === "full" ? "auto" : "hidden";
    if (d !== "full") this.body.scrollTop = 0;
    this.target = this.posFor(d);
    // C92: the CSS reads the stop's top edge from here, never its own copy of the heights.
    document.documentElement.style.setProperty("--sheet-top", `${Math.round(this.restingTop())}px`);
    if (!animate) return this.settle();
    if (reducedMotion()) {
      // C102: with reduced motion, an 80 ms fade instead of the spring.
      this.settle();
      this.el.animate?.([{ opacity: 0.4 }, { opacity: 1 }], { duration: 80, easing: "linear" });
      return;
    }
    this.animate();
  }

  /** The grabber's tap raises any sheet one stop (A2 4.3, C99). */
  raise() {
    const i = DETENTS.indexOf(this.detent);
    if (i < DETENTS.length - 1) this.snap(DETENTS[i + 1]);
  }

  private settle() {
    this.y = this.target;
    this.velocity = 0;
    this.apply();
    this.emit();
  }

  private emit() {
    const t = this.restingTop();
    for (const fn of this.listeners) fn(this.detent, t);
  }

  private restingTop() {
    return window.innerHeight - this.heightOf(this.detent);
  }

  private apply() {
    this.el.style.transform = `translate3d(0, ${this.y.toFixed(1)}px, 0)`;
  }

  /** The spring (response .35 s, damping .85), stepped in real time so a slow frame doesn't slow it (A1 5.3). */
  private animate() {
    cancelAnimationFrame(this.raf);
    const k = 322;
    const c = 2 * 0.85 * Math.sqrt(k);
    let last = performance.now();
    const step = (now: number) => {
      for (let dt = Math.min(0.5, (now - last) / 1000); dt > 0; dt -= 0.016) {
        const h = Math.min(dt, 0.016);
        this.velocity += (-k * (this.y - this.target) - c * this.velocity) * h;
        this.y += this.velocity * h;
      }
      last = now;
      this.apply();
      if (Math.abs(this.y - this.target) < 0.5 && Math.abs(this.velocity) < 5) return this.settle();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  private onStart(clientX: number, clientY: number, target: Node, id: number | null, t: number) {
    cancelAnimationFrame(this.raf);
    this.readInsets();
    this.handScroll = false;
    const start = target instanceof Element ? target : target.parentElement;
    let sideways = false;
    for (let n: Element | null = start; n && n !== this.el && !sideways; n = n.parentElement)
      sideways = n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX);
    this.drag = {
      id,
      from: this.detent,
      startX: clientX,
      startY: clientY,
      startPos: this.y,
      lastY: clientY,
      lastT: t,
      v: 0,
      fromContent: this.body.contains(target),
      fromGrabber: !!start?.closest(".grabber"),
      sideways,
      axis: null,
      moved: false,
      scrollFrom: 0,
    };
  }

  private block(e: Event) {
    if (e.cancelable) e.preventDefault();
  }

  private track(d: Drag, clientY: number, t: number) {
    const dt = Math.max(1, t - d.lastT);
    d.v = ((clientY - d.lastY) / dt) * 1000;
    d.lastY = clientY;
    d.lastT = t;
  }

  private onMove(clientX: number, clientY: number, e: Event) {
    const d = this.drag;
    if (!d) return;
    if (!d.axis) {
      const dx = Math.abs(clientX - d.startX);
      const dy = Math.abs(clientY - d.startY);
      if (Math.max(dx, dy) < AXIS_PX) return;
      // Sideways on something that scrolls sideways is the browser's (the month strip). A mostly sideways move
      // anywhere else doesn't drag the sheet either: it has nowhere sideways to go.
      d.axis = dx > dy && (d.sideways || dx > 2 * dy) ? "x" : "y";
      d.startY = clientY; // the drag starts here, so the first 6 px don't make it jump
      d.lastY = clientY;
      d.lastT = e.timeStamp;
    }
    if (d.axis === "x") return;

    if (this.handScroll) {
      // C98, second half: the sheet is at `full` and the same finger scrolls the content.
      this.block(e);
      this.track(d, clientY, e.timeStamp);
      const want = d.scrollFrom - (clientY - d.startY);
      this.body.scrollTop = Math.max(0, want);
      if (want < 0) {
        // Back at the top and still going down: the sheet takes the finger again.
        this.handScroll = false;
        d.startY = clientY;
        d.startPos = this.y;
      }
      return;
    }

    if (d.fromContent && this.detent === "full" && !d.moved) {
      // At full, inside the content: the browser scrolls it, unless it's at the top and the finger goes down.
      if (this.body.scrollTop > 0 || clientY < d.startY) {
        d.startY = clientY;
        return;
      }
    }

    this.block(e);
    d.moved = true;
    this.track(d, clientY, e.timeStamp);
    const pos = this.positions();
    let y = d.startPos + (clientY - d.startY);
    if (y < pos.full) {
      if (d.fromContent && d.from !== "full" && this.body.scrollHeight > this.body.clientHeight + 1) {
        // C98: a half-open sheet dragged up grows to full first, then the same finger scrolls.
        const over = pos.full - y;
        this.y = pos.full;
        this.apply();
        this.detent = "full";
        this.el.dataset.detent = "full";
        this.body.style.overflowY = "auto";
        this.handScroll = true;
        d.scrollFrom = this.body.scrollTop;
        d.startY = clientY + over;
        this.body.scrollTop = d.scrollFrom + over;
        return;
      }
      y = pos.full - rubber(pos.full - y);
    } else if (y > pos.dock) {
      y = pos.dock + rubber(y - pos.dock);
    }
    this.y = y;
    this.apply();
  }

  private onEnd(t: number) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (this.handScroll) {
      this.handScroll = false;
      this.snap("full");
      return;
    }
    if (!d.moved) {
      // A tap, or a scroll of the content. A tap on the grabber raises the sheet a stop.
      if (d.fromGrabber && !d.axis) return this.raise();
      if (this.y !== this.target) this.snap(this.detent);
      return;
    }
    if (t - d.lastT > HELD_MS) d.v = 0; // held still, then let go: no fling
    if (Math.abs(this.y - d.startPos) < 3 && Math.abs(d.v) < 50) return this.snap(this.detent);
    const best = landing(this.positions(), this.y, d.v, d.from);
    this.velocity = d.v;
    this.snap(best);
  }
}
