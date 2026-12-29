// globe.gl wrapper (Audit 3, 2.1 to 2.6; Audit 4 C68 to C88): the baked map coloured per theme, price pins and
// city dots, routes in the scene, the origin dot, fly-to, and the "↑ Washington · IAD" edge chip.
//
// It draws only while something moves (A3 2.3): wake() / rest() / sleep(), to the letter. The library adds pins
// from timers of its own, so rest() queues behind them eight times and draws two more frames before it stops;
// don't simplify it. Taps are found in our own `pointerup`, one ray per tap: the nearest city dot within 22 pt
// first, then the country (C80). A finger that lands on a pin can still turn the globe. No auto-turn.
import Globe, { type GlobeInstance } from "globe.gl";
import { BufferGeometry, Float32BufferAttribute, NoColorSpace, Points, ShaderMaterial, SRGBColorSpace, TextureLoader, type Texture } from "three";
// @ts-ignore three.js addons ship without types here (no @types/three)
import { Line2 } from "three/addons/lines/Line2.js";
// @ts-ignore
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
// @ts-ignore
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { geoInterpolate } from "d3-geo";
import type { GlobeRoute } from "./routes";
import { applySkin, applyStyle, globeMaterial, linear, pageTheme, SKINS, type GlobeSkin, type GlobeStyle, type GlobeTheme } from "./globe-skin";
import maskUrl from "./globe-mask.webp";
import { ANTIPODE } from "./antipode";
import { ORIGIN } from "./geo";

export interface Pill {
  cc: string;
  lat: number;
  lng: number;
  /** The airport the fare lands at (C79). The pin and its city dot sit here; [lat, lng] when absent. */
  at?: [number, number];
  name: string;
  price: string;
  /** small muted label after the price, e.g. "one-way" in round-trip view */
  note?: string;
  color: string;
  /** "deal" is a rare find. */
  kind: "default" | "deal" | "selected";
  rank: number; // lower = more important: the cheapest first, then C22's order
  dx?: number;
  dy?: number;
  /** 3 to 6 days old: the pin gets the dashed `stale` look (C18). Over 7 days never becomes a pin. */
  stale?: boolean;
}

export interface RouteArc {
  from: [number, number]; // [lat, lng]
  to: [number, number];
  style: "solid" | "dashed" | "dotted";
}

export interface RouteNode {
  lat: number;
  lng: number;
  label?: string;
  n?: number; // numbered disc (chains)
  /** extra class on the dot, e.g. "node-you" / "node-answer" (Landfall) */
  cls?: string;
}

export interface RouteDraw {
  arcs: RouteArc[];
  ground: { from: [number, number]; to: [number, number] }[];
  nodes: RouteNode[];
}

interface HtmlDatum {
  key: string;
  lat: number;
  lng: number;
  alt: number;
  el: HTMLElement;
  pill?: Pill;
}

const DEG = Math.PI / 180;
const FOV = 50;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Home camera (C68): perspective over the North Atlantic. */
export const HOME = { lat: 43, lng: -35 };
/** C86: the camera goes in over 640 ms and comes back over 320. */
export const FLY_IN_MS = 640;
export const FLY_BACK_MS = 320;
/** C76: pins at any zoom. */
export const MAX_PINS = 12;
/** C80: a tap this close to a city dot opens it. */
export const DOT_HIT = 22;
/** C71: route widths in points. Normal, selected, and the one route of an open fare. */
export const ROUTE_W = { normal: 1.35, selected: 2.1, spotlight: 2.6 } as const;
/** Up to 12 routes (C71, §6.5). */
export const MAX_ROUTES = 12;
/** City dot: 3.2 pt with a 1.3 pt ring in the canvas colour (§6.6). */
const DOT_PT = 3.2 + 2 * 1.3;

export interface GlobeViewOptions {
  onTap: (lat: number, lng: number) => void;
  onPillTap: (cc: string) => void;
  onEdgeChip: () => void;
  /** The antipode pin was tapped. */
  onAntipode: () => void;
  /** WebGL context lost and not restored within a moment: the owner should rebuild the globe. */
  onContextLost: () => void;
}

export interface GlobeSnapshot {
  pov: { lat: number; lng: number; altitude: number };
  route: RouteDraw | null;
  routes: GlobeRoute[];
  pills: Pill[];
  offsetY: number;
  rotateAllowed: boolean;
  paused: boolean;
  theme: GlobeTheme;
  style: GlobeStyle;
}

/** Thrown by the constructor when the browser refuses WebGL. main.ts's makeGlobe() catches it (A3 2.6, C88). */
export class NoWebGL extends Error {
  constructor(cause?: unknown) {
    super("The globe can't run here: WebGL was refused");
    this.name = "NoWebGL";
    (this as { cause?: unknown }).cause = cause;
  }
}

type Line = { obj: any; color: "arc" | "arcActive" | "arcRare" };

export class GlobeView {
  readonly g: GlobeInstance;
  private material: ShaderMaterial;
  private satTexture: Texture | null = null;
  private satLoading = false;
  private theme: GlobeTheme = pageTheme();
  private style: GlobeStyle = "globe";
  private pills: Pill[] = [];
  private shownPills = new Set<string>();
  private pillEls = new Map<string, HTMLElement>();
  private dots: Points | null = null;
  private dotMaterial: ShaderMaterial;
  private route: RouteDraw | null = null;
  private routes: GlobeRoute[] = [];
  private routeEls: HtmlDatum[] = [];
  private legacyLines: Line[] = [];
  private routeLines: Line[] = [];
  private originEl: HTMLElement;
  private pinEl: HTMLElement;
  private edgeChip: HTMLButtonElement;
  private canvas: HTMLCanvasElement;
  private layoutTimers = new Set<number>();
  private interacting = false;
  private offsetY = 0;
  /** Half the height of the band between the top bar and the sheet, in px (setSheetTop). */
  private zoneHalf = 0;
  private paused = false;
  private seenDeal = new Set<string>();
  // Sleep (A3 2.3)
  private awake = false;
  private until = 0;
  private step = 0;
  private last = 0;
  private sleepTimer = 0;
  private press: { x: number; y: number; pin: boolean } | null = null;
  /** The pin under a finger that went down on it (its own click may never come once the canvas has the finger). */
  private pinPress: { tap: () => void } | null = null;
  private pinTapAt = -Infinity;
  private onLost: (e: Event) => void = () => {};
  private onRestored: () => void = () => {};
  private onResize = () => this.resize();
  private onVisibility = () => this.applyPause();

  constructor(
    private container: HTMLElement,
    private opts: GlobeViewOptions,
  ) {
    const skin = SKINS[this.theme];
    let g: GlobeInstance;
    try {
      g = new Globe(container, { rendererConfig: { antialias: true, alpha: false, powerPreference: "high-performance" }, animateIn: false });
      const gl = g.renderer().getContext?.() as WebGLRenderingContext | null | undefined;
      if (!gl || gl.isContextLost?.()) throw new Error("no context");
    } catch (e) {
      // Refused (A3 2.6): leave nothing behind, so the stand-in starts clean and a later retry can build again.
      container.innerHTML = "";
      throw new NoWebGL(e);
    }
    this.g = g;
    this.material = globeMaterial(null, skin);
    this.dotMaterial = dotMaterial(skin);
    new TextureLoader().load(maskUrl, (t) => {
      t.colorSpace = NoColorSpace; // shapes, not colours
      this.material.uniforms.mask.value = t;
      this.wake();
    });

    this.g
      .enablePointerInteraction(false) // no hover rays; taps come from our own pointerup (A3 2.3)
      .backgroundColor(skin.canvas)
      .showAtmosphere(true)
      .atmosphereColor(skin.halo)
      .atmosphereAltitude(0.045)
      .showGraticules(false)
      .globeCurvatureResolution(4)
      .globeMaterial(this.material as never)
      .htmlElementsData([])
      .htmlLat((d: any) => d.lat)
      .htmlLng((d: any) => d.lng)
      .htmlAltitude((d: any) => d.alt)
      .htmlElement((d: any) => d.el)
      .htmlTransitionDuration(0)
      .htmlElementVisibilityModifier((elx: HTMLElement, visible: boolean) => {
        elx.classList.toggle("behind", !visible);
      });

    const renderer = this.g.renderer();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // iPhone Safari drops WebGL contexts under memory pressure or after backgrounding. Ask for a restore
    // (preventDefault); three.js re-creates its GL state on restore. If no restore arrives, the owner rebuilds.
    const canvas = (this.canvas = renderer.domElement as HTMLCanvasElement);
    let lostTimer = 0;
    this.onLost = (e: Event) => {
      e.preventDefault();
      this.sleep();
      lostTimer = window.setTimeout(() => this.opts.onContextLost(), 1500);
    };
    this.onRestored = () => {
      window.clearTimeout(lostTimer);
      this.material.needsUpdate = true;
      this.applyPause();
    };
    canvas.addEventListener("webglcontextlost", this.onLost, false);
    canvas.addEventListener("webglcontextrestored", this.onRestored, false);

    // One ray, for this finger, when it lifts (A3 2.3).
    canvas.addEventListener("pointerdown", (e) => {
      this.press = e.isPrimary ? { x: e.clientX, y: e.clientY, pin: !e.bubbles } : null; // a second finger is a pinch
      if (e.bubbles) this.pinPress = null;
      this.wake();
    });
    canvas.addEventListener("pointercancel", () => {
      this.press = null;
      this.pinPress = null;
    });
    canvas.addEventListener("pointerup", (e) => {
      const p = this.press;
      const pin = this.pinPress;
      this.press = null;
      this.pinPress = null;
      if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) return;
      if (p.pin) {
        // A finger went down on a pin and barely moved: that pin's tap.
        if (pin) {
          this.pinTapAt = performance.now();
          pin.tap();
        }
        return;
      }
      this.tapAt(e.clientX, e.clientY);
    });

    const controls = this.g.controls();
    controls.enablePan = false;
    controls.rotateSpeed = 0.4;
    controls.zoomSpeed = 0.8;
    controls.minPolarAngle = 15 * DEG; // latitude clamp ±75° (spec §10)
    controls.maxPolarAngle = 165 * DEG;
    controls.autoRotate = false; // C70: the auto-turn is gone
    controls.addEventListener("start", () => {
      this.interacting = true;
      this.wake();
    });
    controls.addEventListener("end", () => {
      this.interacting = false;
      this.wake();
      this.scheduleLayout(120);
    });
    controls.addEventListener("change", () => {
      this.wake();
      this.updateEdgeChip();
    });

    this.originEl = document.createElement("div");
    this.originEl.className = "origin-dot";
    this.originEl.setAttribute("aria-hidden", "true");
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "antipode-pin";
    pin.setAttribute("aria-label", "Antipode of Washington");
    pin.innerHTML = `<span class="pin-label">Antipode</span>`;
    this.pinLike(pin, () => this.opts.onAntipode());
    this.pinEl = pin;
    for (const el of [this.originEl, this.pinEl]) el.style.willChange = "transform"; // C78

    this.edgeChip = document.createElement("button");
    this.edgeChip.className = "edge-chip hidden";
    this.edgeChip.type = "button";
    this.edgeChip.textContent = `↑ Washington · ${ORIGIN.code}`;
    this.edgeChip.addEventListener("click", () => this.opts.onEdgeChip());
    container.parentElement?.appendChild(this.edgeChip);

    this.resize();
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.g.pointOfView({ ...HOME, altitude: this.defaultAltitude() }, 0);
    this.refreshHtml();
    // The library's loop is already running: count it as awake, and let rest() stop it.
    this.awake = true;
    this.until = performance.now() + 600;
    this.rest();
  }

  snapshot(): GlobeSnapshot {
    return {
      pov: this.g.pointOfView(),
      route: this.route,
      routes: this.routes,
      pills: this.pills,
      offsetY: this.offsetY,
      rotateAllowed: false,
      paused: this.paused,
      theme: this.theme,
      style: this.style,
    };
  }

  restore(s: GlobeSnapshot) {
    this.offsetY = s.offsetY;
    this.applyOffset();
    this.g.pointOfView(s.pov, 0);
    this.setTheme(s.theme ?? this.theme);
    this.setMapStyle(s.style ?? "globe");
    this.setRoute(s.route);
    this.setRoutes(s.routes ?? []);
    this.setPills(s.pills);
    this.setPaused(s.paused);
    this.scheduleLayout(120); // once the new camera has drawn a frame, so pins are chosen where they really are
  }

  /** Tear down after a lost WebGL context; a fresh GlobeView takes its place. */
  destroy() {
    this.sleep();
    for (const t of this.layoutTimers) window.clearTimeout(t);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.edgeChip.remove();
    this.clearLines(this.legacyLines);
    this.clearLines(this.routeLines);
    this.dots?.geometry.dispose();
    this.dotMaterial.dispose();
    this.material.uniforms.mask.value?.dispose();
    this.satTexture?.dispose();
    this.material.dispose();
    try {
      this.g._destructor();
    } catch {
      /* already gone */
    }
    this.container.innerHTML = "";
  }

  // ---- drawing only while something moves (A3 2.3) --------------------------------------------------

  /** Draw for at least `ms` more, then stop. Anything that changes the picture calls this first. */
  wake(ms = 300) {
    if (this.paused || document.hidden) return;
    this.until = Math.max(this.until, performance.now() + ms);
    this.step = 0; // even when it's awake: it may be about to stop
    if (this.awake) return;
    this.awake = true; // set it first: resuming draws a frame at once, and that frame can call wake() again
    this.g.resumeAnimation();
    this.rest();
  }

  /** Time up? Queue behind the library's own timers eight times, draw two more frames, and only then stop. */
  private rest() {
    const left = this.interacting ? 300 : this.until - performance.now();
    const drawn = (this.g.renderer() as any).info.render.frame as number;
    let wait = 20;
    if (left > 0) wait = left;
    else if (this.step < 8) {
      if (++this.step === 8) this.last = drawn + 2;
      wait = 1;
    } else if (drawn >= this.last) return this.sleep();
    this.sleepTimer = window.setTimeout(() => this.rest(), wait);
  }

  private sleep() {
    clearTimeout(this.sleepTimer);
    this.awake = false;
    this.until = 0;
    this.g.pauseAnimation();
  }

  // ---- sizing / camera -------------------------------------------------------------------------

  resize() {
    this.g.width(window.innerWidth).height(window.innerHeight);
    for (const l of [...this.legacyLines, ...this.routeLines]) l.obj.material.resolution.set(window.innerWidth, window.innerHeight);
    this.applyOffset();
  }

  /** Visible globe zone is above the sheet; shift the globe so it is centered there (C85: today's shift stays until P1). */
  setSheetTop(sheetTopPx: number) {
    const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sat")) || 0;
    const top = Math.max(safeTop, 20) + 40;
    const zoneCenter = (top + sheetTopPx) / 2;
    const next = zoneCenter - window.innerHeight / 2;
    this.zoneHalf = Math.max(0, (sheetTopPx - top) / 2);
    if (Math.abs(next - this.offsetY) < 0.5) return;
    this.offsetY = next;
    this.applyOffset();
    this.scheduleLayout(60); // the pins moved on screen: choose again once the camera has its new offset
  }

  private applyOffset() {
    this.wake();
    this.g.globeOffset([0, this.offsetY]);
  }

  /** Camera altitude that gives the globe an on-screen radius of rPx CSS px. */
  altitudeForRadius(rPx: number) {
    const focal = window.innerHeight / 2 / Math.tan((FOV / 2) * DEG);
    const theta = Math.atan(rPx / focal);
    const d = 1 / Math.sin(theta);
    return Math.max(0.15, d - 1);
  }

  defaultAltitude() {
    const zoneH = window.innerHeight * 0.48;
    const r = Math.min(window.innerWidth, zoneH) / 2 - 20;
    return this.altitudeForRadius(Math.max(120, r));
  }

  /** C86: 640 ms in by default. wake(ms + 300) comes first, so a sleeping globe still moves (A3 2.3). */
  flyTo(lat: number, lng: number, altitude = this.g.pointOfView().altitude, ms = FLY_IN_MS) {
    const t = reducedMotion() ? 0 : ms;
    this.wake(t + 300);
    this.g.pointOfView({ lat, lng, altitude }, t);
    this.scheduleLayout(t + 60);
    this.later(() => this.updateEdgeChip(), t + 80);
  }

  /** C86: back to where the camera was before a fare opened, over 320 ms. */
  flyBack(pov: { lat: number; lng: number; altitude: number }) {
    this.flyTo(pov.lat, pov.lng, pov.altitude, FLY_BACK_MS);
  }

  /** C87: both ends of a route in view up to 120° apart; past that, centre the destination. */
  frameRoute(to: [number, number], from: [number, number] = [ORIGIN.lat, ORIGIN.lng], ms = FLY_IN_MS) {
    if (angle(from, to) <= 120) this.fit([from, to], ms);
    else this.flyTo(to[0], to[1], Math.max(this.altitudeForRadius(200), Math.min(this.g.pointOfView().altitude, this.defaultAltitude())), ms);
  }

  /** Fit a set of points (degrees) on screen: center on their spherical mean, altitude by spread. */
  fit(points: [number, number][], ms = FLY_IN_MS, extra = 1) {
    if (!points.length) return;
    let x = 0,
      y = 0,
      z = 0;
    for (const [lat, lng] of points) {
      x += Math.cos(lat * DEG) * Math.cos(lng * DEG);
      y += Math.cos(lat * DEG) * Math.sin(lng * DEG);
      z += Math.sin(lat * DEG);
    }
    const lat = Math.atan2(z, Math.hypot(x, y)) / DEG;
    const lng = Math.atan2(y, x) / DEG;
    let spread = 0;
    for (const p of points) spread = Math.max(spread, angle([lat, lng], p));
    // A point `spread` degrees from center sits at sin(spread)·R from the middle; keep it inside ~70%.
    // Keep both ends inside the band above the sheet, not the whole screen (C87 on a short Safari tab too)
    const zoneH = this.zoneHalf > 0 ? this.zoneHalf : Math.max(200, window.innerHeight / 2 - Math.abs(this.offsetY));
    const maxR = Math.max(40, Math.min(window.innerWidth * 0.42, zoneH * 0.75, zoneH - 32)); // a pin is 24 pt tall around its dot, plus a margin
    const s = Math.max(Math.sin(Math.min(spread, 80) * DEG), 0.12);
    const r = Math.min(480, Math.max(this.minRadius(), (maxR / s) * extra));
    this.flyTo(lat, lng, this.altitudeForRadius(r), ms);
  }

  private minRadius() {
    return Math.min(window.innerWidth, window.innerHeight * 0.5) / 2 - 20;
  }

  /** The home camera (C68). */
  home(ms = FLY_IN_MS) {
    this.flyTo(HOME.lat, HOME.lng, this.defaultAltitude(), ms);
  }

  // ---- render loop -----------------------------------------------------------------------------

  /** The auto-turn is gone (C70). Kept so a caller from Release 1 still compiles; does nothing. */
  setRotateAllowed(_allowed: boolean) {}

  /** Pause rendering (sheet fully open over the globe, or page hidden). */
  setPaused(p: boolean) {
    this.paused = p;
    this.applyPause();
  }

  private applyPause() {
    if (this.paused || document.hidden) this.sleep();
    else this.wake();
  }

  // ---- theme and map style (C82, C83) -----------------------------------------------------------

  /** Atlantic Timetable or Flight Deck. Instant: uniforms and line colours only, no repaint or upload. */
  setTheme(theme: GlobeTheme) {
    if (!SKINS[theme]) return;
    this.theme = theme;
    const skin = SKINS[theme];
    applySkin(this.material, skin);
    applyDotSkin(this.dotMaterial, skin);
    for (const l of [...this.legacyLines, ...this.routeLines]) l.obj.material.color.set(skin[l.color]);
    this.g.backgroundColor(skin.canvas).atmosphereColor(skin.halo);
    this.wake();
  }

  /** `Globe` or `Satellite` (C82). Satellite's picture loads the first time it's picked. */
  setMapStyle(style: GlobeStyle) {
    this.style = style === "satellite" ? "satellite" : "globe";
    if (this.style === "satellite" && !this.satTexture && !this.satLoading) {
      this.satLoading = true;
      new TextureLoader().load(
        new URL("../../design/satellite-2048.jpg", import.meta.url).href,
        (t) => {
          t.colorSpace = SRGBColorSpace;
          this.satTexture = t;
          this.satLoading = false;
          applyStyle(this.material, this.style, t);
          this.wake();
        },
        undefined,
        () => void (this.satLoading = false),
      );
    }
    applyStyle(this.material, this.style, this.satTexture);
    this.wake();
  }

  /** Release 1's painted texture. The map is baked now (C83), so this only wakes the globe. */
  setTextureCanvas(_canvas: HTMLCanvasElement) {
    this.wake();
  }

  /** Release 1's map-style look. Only its style still means something: Satellite or the globe. */
  setLook(look: { style?: string }) {
    this.setMapStyle(look.style === "satellite" ? "satellite" : "globe");
  }

  // ---- pins and dots ---------------------------------------------------------------------------

  /** A pin-like element: its tap is its own, and a finger that lands on it can still turn the globe (A3 2.3). */
  private pinLike(el: HTMLElement, tap: (e: Event | null) => void) {
    el.style.willChange = "transform"; // C78: its own layer, without touching the library's transform
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (performance.now() - this.pinTapAt < 600) return; // the finger's pointerup already tapped it
      tap(e);
    });
    el.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (e.pointerType !== "touch") return;
      const target = e.target as Element;
      this.pinPress = { tap: () => tap({ target } as unknown as Event) };
      this.canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: false,
          pointerId: e.pointerId,
          pointerType: "touch",
          isPrimary: e.isPrimary,
          button: 0,
          buttons: 1,
          clientX: e.clientX,
          clientY: e.clientY,
        }),
      );
    });
  }

  setPills(pills: Pill[]) {
    this.pills = pills;
    for (const p of pills) {
      let el = this.pillEls.get(p.cc);
      if (!el) {
        const btn = document.createElement("button");
        btn.type = "button";
        el = btn;
        this.pinLike(el, (e) => {
          const cc = btn.dataset.cc!;
          if ((e?.target as Element | null)?.closest?.(".more")) return this.zoomInOn(cc);
          this.opts.onPillTap(cc);
        });
        this.pillEls.set(p.cc, el);
      }
      el.dataset.cc = p.cc;
      el.className = `pill pill-${p.kind}${p.stale ? " stale" : ""}${p.price ? "" : " no-price"}`;
      el.style.setProperty("--dot", p.color);
      el.style.setProperty("--dx", `${p.dx ?? 0}px`);
      el.style.setProperty("--dy", `${p.dy ?? 0}px`);
      el.setAttribute("aria-label", p.price ? `${p.name}, ${p.price}${p.note ? ` ${p.note}` : ""}` : p.name); // C29: a picked place with no price shows its code alone
      const leader = p.dx || p.dy ? `<span class="leader" aria-hidden="true"></span>` : "";
      el.innerHTML = `${leader}<span class="dot"></span><span class="nm"></span>${p.price ? `<span class="pr"></span>` : ""}${p.note ? `<span class="nt"></span>` : ""}<span class="more" hidden></span>`;
      el.querySelector(".nm")!.textContent = p.name;
      if (p.price) el.querySelector(".pr")!.textContent = p.price;
      if (p.note) el.querySelector(".nt")!.textContent = p.note;
      if (p.kind === "deal" && !this.seenDeal.has(p.cc)) {
        this.seenDeal.add(p.cc);
        el.classList.add("pop");
      }
    }
    this.setDots();
    this.layoutPills();
  }

  /** Every priced place as one Points object (C75): a dot under each pin, and a dot for each place without one. */
  private setDots() {
    const pos: number[] = [];
    for (const p of this.pills) {
      const [lat, lng] = where(p);
      const c = this.g.getCoords(lat, lng, 0.004);
      pos.push(c.x, c.y, c.z);
    }
    if (this.dots) {
      this.dots.removeFromParent();
      this.dots.geometry.dispose();
      this.dots = null;
    }
    if (pos.length) {
      const geo = new BufferGeometry().setAttribute("position", new Float32BufferAttribute(pos, 3));
      this.dots = new Points(geo, this.dotMaterial);
      this.dots.frustumCulled = false;
      this.dots.renderOrder = 2;
      this.g.scene().add(this.dots);
    }
    this.wake();
  }

  /** `+N` on a pin: zoom in on it so the places it covered get room. */
  private zoomInOn(cc: string) {
    const p = this.pills.find((x) => x.cc === cc);
    if (!p) return;
    const [lat, lng] = where(p);
    this.flyTo(lat, lng, Math.max(0.25, this.g.pointOfView().altitude * 0.5));
  }

  private scheduleLayout(ms: number) {
    this.later(() => this.layoutPills(), ms);
  }

  private later(fn: () => void, ms: number) {
    const t = window.setTimeout(() => {
      this.layoutTimers.delete(t);
      fn();
    }, ms);
    this.layoutTimers.add(t);
  }

  /**
   * Which places get a pin (C76): selected, then rare, then the cheapest, then C22's order (the caller's `rank`).
   * 12 at most, at any zoom, never overlapping. A pin that covers others shows `+N`. No layout reads: widths
   * come from the text.
   */
  layoutPills() {
    const pov = this.g.pointOfView();
    const center: [number, number] = [pov.lat, pov.lng];
    const W = window.innerWidth;
    const H = window.innerHeight;
    const placed: { cc: string; x: number; y: number; w: number; h: number }[] = [];
    const show = new Set<string>();
    const more = new Map<string, number>();
    for (const p of orderPills(this.pills)) {
      const must = p.kind === "selected";
      const [lat, lng] = where(p);
      if (angle(center, [lat, lng]) > 78) continue;
      const sc = this.g.getScreenCoords(lat, lng, 0.01);
      const x = sc.x + (p.dx ?? 0);
      const y = sc.y + (p.dy ?? 0);
      const w = 22 + 7 * (p.name.length + p.price.length);
      const h = p.kind === "default" ? 24 : 30;
      if (x < w / 2 + 8 || x > W - w / 2 - 8 || y < 70 || y > H - 20) continue;
      const box = { cc: p.cc, x: x - w / 2, y: y - h / 2, w, h };
      const over = placed.find((b) => overlap(b, box, 4));
      if (!must && over) {
        more.set(over.cc, (more.get(over.cc) ?? 0) + 1);
        continue;
      }
      if (!must && placed.length >= MAX_PINS) continue;
      placed.push(box);
      show.add(p.cc);
    }
    this.shownPills = show;
    for (const [cc, el] of this.pillEls) {
      const m = el.querySelector<HTMLElement>(".more");
      if (!m) continue;
      const n = more.get(cc) ?? 0;
      m.hidden = !n;
      m.textContent = n ? `+${n}` : "";
    }
    this.refreshHtml();
  }

  // ---- routes ----------------------------------------------------------------------------------

  /** Today's one route (and the planner's chains and Landfall's guess), drawn in the scene like the rest (C71). */
  setRoute(route: RouteDraw | null) {
    this.route = route;
    this.clearLines(this.legacyLines);
    const solid = (route?.arcs ?? []).filter((a) => a.style === "solid").length;
    for (const a of route?.arcs ?? []) {
      const active = a.style === "solid";
      this.legacyLines.push(
        this.addLine(a.from, a.to, {
          color: active ? "arcActive" : "arc",
          width: active ? (solid === 1 ? ROUTE_W.spotlight : ROUTE_W.selected) : ROUTE_W.normal,
          dash: a.style === "solid" ? null : a.style,
          lift: true,
        }),
      );
    }
    for (const gl of route?.ground ?? []) this.legacyLines.push(this.addLine(gl.from, gl.to, { color: "arc", width: ROUTE_W.normal, dash: "dashed", lift: false }));
    this.routeEls = (route?.nodes ?? []).map((n, i) => {
      const el = document.createElement("div");
      el.className = (n.n ? "node node-num" : "node") + (n.cls ? ` ${n.cls}` : "");
      el.style.willChange = "transform";
      if (n.n) el.textContent = String(n.n);
      if (n.label) {
        const lab = document.createElement("span");
        lab.className = "node-label";
        lab.textContent = n.label;
        el.appendChild(lab);
      }
      return { key: `node-${i}`, lat: n.lat, lng: n.lng, alt: 0.004, el };
    });
    this.refreshHtml();
    this.updateEdgeChip();
  }

  /**
   * Up to 12 routes in the scene (A3 2.5; C71 to C74): solid colours, no glow. `default` is 1.35 pt in `--arc`;
   * `active` is 2.1 pt in `--arc-active`, or 2.6 when it's the only route (an open fare); `rare` is 1.35 pt in
   * `--arc-rare`. A route that's both active and rare is active (the caller sends `active`).
   */
  setRoutes(routes: GlobeRoute[]) {
    const rankOf = (r: GlobeRoute) => (r.kind === "active" ? 0 : r.kind === "rare" ? 1 : 2);
    this.routes = [...routes].sort((a, b) => rankOf(a) - rankOf(b)).slice(0, MAX_ROUTES);
    this.clearLines(this.routeLines);
    const alone = this.routes.length === 1;
    // Drawn lowest first, so active sits on top.
    for (const r of [...this.routes].reverse()) {
      const color = r.kind === "active" ? "arcActive" : r.kind === "rare" ? "arcRare" : "arc";
      const width = r.kind === "active" ? (alone ? ROUTE_W.spotlight : ROUTE_W.selected) : ROUTE_W.normal;
      this.routeLines.push(this.addLine(r.from, r.to, { color, width, dash: null, lift: true, order: 3 - rankOf(r) }));
    }
    this.updateEdgeChip();
    this.wake();
  }

  private addLine(
    from: [number, number],
    to: [number, number],
    o: { color: Line["color"]; width: number; dash: "dashed" | "dotted" | null; lift: boolean; order?: number },
  ): Line {
    const f = geoInterpolate([from[1], from[0]], [to[1], to[0]]);
    const pts: number[] = [];
    for (let i = 0; i <= 48; i++) {
      const [lng, lat] = f(i / 48);
      const alt = o.lift ? 0.002 + 0.03 * Math.sin((Math.PI * i) / 48) : 0.003; // rises a little in the middle
      const p = this.g.getCoords(lat, lng, alt);
      pts.push(p.x, p.y, p.z);
    }
    const material = new LineMaterial({
      color: SKINS[this.theme][o.color],
      linewidth: o.width,
      dashed: !!o.dash,
      dashSize: o.dash === "dotted" ? 0.5 : 2.4,
      gapSize: o.dash === "dotted" ? 1.5 : 2,
    });
    material.resolution.set(window.innerWidth, window.innerHeight);
    const line = new Line2(new LineGeometry().setPositions(pts), material);
    if (o.dash) line.computeLineDistances();
    line.renderOrder = o.order ?? 1;
    this.g.scene().add(line);
    this.wake();
    return { obj: line, color: o.color };
  }

  private clearLines(list: Line[]) {
    for (const l of list) {
      l.obj.removeFromParent();
      l.obj.geometry.dispose();
      l.obj.material.dispose();
    }
    list.length = 0;
    this.wake();
  }

  // ---- taps --------------------------------------------------------------------------------------

  /** C80: the nearest city dot within 22 pt opens that place; otherwise the country under the finger. */
  private tapAt(clientX: number, clientY: number) {
    const r = this.canvas.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const cc = nearestDot(this.pills, x, y, (lat, lng) => this.visible(lat, lng) ? this.g.getScreenCoords(lat, lng, 0.004) : null);
    if (cc) return this.opts.onPillTap(cc);
    const at = this.g.toGlobeCoords(x, y);
    if (at) this.opts.onTap(at.lat, at.lng);
  }

  private visible(lat: number, lng: number) {
    const pov = this.g.pointOfView();
    return angle([pov.lat, pov.lng], [lat, lng]) < 80;
  }

  private refreshHtml() {
    const data: HtmlDatum[] = [
      { key: "origin", lat: ORIGIN.lat, lng: ORIGIN.lng, alt: 0.003, el: this.originEl },
      { key: "antipode", lat: ANTIPODE.lat, lng: ANTIPODE.lng, alt: 0.003, el: this.pinEl },
    ];
    data.push(...this.routeEls);
    for (const p of this.pills) {
      const el = this.pillEls.get(p.cc)!;
      const on = this.shownPills.has(p.cc);
      el.classList.toggle("off", !on);
      const [lat, lng] = where(p);
      if (on) data.push({ key: p.cc, lat, lng, alt: 0.01, el, pill: p });
    }
    this.wake();
    this.g.htmlElementsData(data);
  }

  /** Show "↑ Washington · IAD" when a route is drawn and the origin is off screen or behind the globe. */
  private updateEdgeChip() {
    let show = false;
    if ((this.route && this.route.arcs.length) || this.routes.some((r) => r.kind === "active")) {
      const pov = this.g.pointOfView();
      const behind = angle([pov.lat, pov.lng], [ORIGIN.lat, ORIGIN.lng]) > 85;
      const sc = this.g.getScreenCoords(ORIGIN.lat, ORIGIN.lng, 0);
      const off = sc.x < 0 || sc.x > window.innerWidth || sc.y < 60 || sc.y > window.innerHeight * 0.55;
      show = behind || off;
    }
    this.edgeChip.classList.toggle("hidden", !show);
  }
}

/** Where a place's pin and dot go: its airport when known (C79), else the point the caller gave. */
export function where(p: Pill): [number, number] {
  return p.at ?? [p.lat, p.lng];
}

/** C76's order: selected, then rare, then the caller's rank (the cheapest first, then C22's order). */
export function orderPills(pills: Pill[]): Pill[] {
  const k = (p: Pill) => (p.kind === "selected" ? 0 : p.kind === "deal" ? 1 : 2);
  return [...pills].sort((a, b) => k(a) - k(b) || a.rank - b.rank);
}

/** The place whose dot is nearest (x, y), within 22 pt (C80). `project` returns null for a dot out of sight. */
export function nearestDot(pills: Pill[], x: number, y: number, project: (lat: number, lng: number) => { x: number; y: number } | null): string | null {
  let best: string | null = null;
  let bestD = DOT_HIT;
  for (const p of pills) {
    const [lat, lng] = where(p);
    const s = project(lat, lng);
    if (!s) continue;
    const d = Math.hypot(s.x - x, s.y - y);
    if (d <= bestD) {
      bestD = d;
      best = p.cc;
    }
  }
  return best;
}

function dotMaterial(skin: GlobeSkin): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      u_size: { value: DOT_PT * Math.min(window.devicePixelRatio || 1, 2) },
      u_inner: { value: 3.2 / DOT_PT },
      u_dot: { value: linear(skin.dot) },
      u_ring: { value: linear(skin.canvas) },
    },
    vertexShader: /* glsl */ `
      uniform float u_size;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = u_size;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 u_dot;
      uniform vec3 u_ring;
      uniform float u_inner;
      void main() {
        float r = length(gl_PointCoord * 2.0 - 1.0);
        if (r > 1.0) discard;
        gl_FragColor = vec4(r < u_inner ? u_dot : u_ring, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

function applyDotSkin(m: ShaderMaterial, skin: GlobeSkin) {
  linear(skin.dot, m.uniforms.u_dot.value);
  linear(skin.canvas, m.uniforms.u_ring.value);
}

function angle(a: [number, number], b: [number, number]) {
  const [la1, lo1] = [a[0] * DEG, a[1] * DEG];
  const [la2, lo2] = [b[0] * DEG, b[1] * DEG];
  const c = Math.sin(la1) * Math.sin(la2) + Math.cos(la1) * Math.cos(la2) * Math.cos(lo1 - lo2);
  return Math.acos(Math.max(-1, Math.min(1, c))) / DEG;
}

function overlap(a: { x: number; y: number; w: number; h: number }, b: typeof a, pad: number) {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}
