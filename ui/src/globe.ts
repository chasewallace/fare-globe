// globe.gl wrapper: the baked texture, price pills, the origin dot, route arcs and ground legs,
// idle rotation, fly-to and the "↑ Washington · IAD" edge chip.
import Globe, { type GlobeInstance } from "globe.gl";
import type { GlobeRoute } from "./routes";
import type { GlobeTheme } from "./globe-skin";
import { CanvasTexture, MeshBasicMaterial, SRGBColorSpace } from "three";
import { geoInterpolate } from "d3-geo";
import { ANTIPODE } from "./antipode";
import { ORIGIN } from "./geo";

export interface Pill {
  cc: string;
  lat: number;
  lng: number;
  name: string;
  price: string;
  /** small muted label after the price, e.g. "one-way" in round-trip view */
  note?: string;
  color: string;
  kind: "default" | "deal" | "selected";
  rank: number; // lower = more important
  dx?: number;
  dy?: number;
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
  pills: Pill[];
  offsetY: number;
  rotateAllowed: boolean;
  paused: boolean;
}

export class GlobeView {
  readonly g: GlobeInstance;
  private texture: CanvasTexture | null = null;
  private material = new MeshBasicMaterial({ color: 0x182434 });
  private pills: Pill[] = [];
  private shownPills = new Set<string>();
  private pillEls = new Map<string, HTMLElement>();
  private route: RouteDraw | null = null;
  private routeEls: HtmlDatum[] = [];
  private originEl: HTMLElement;
  private pinEl: HTMLElement;
  private edgeChip: HTMLButtonElement;
  private idleTimer = 0;
  private layoutTimer = 0;
  private rotateAllowed = true;
  private interacting = false;
  private offsetY = 0;
  private paused = false;
  private arcColor = "rgba(255,255,255,0.95)";
  private seenDeal = new Set<string>();
  private onLost: (e: Event) => void = () => {};
  private onRestored: () => void = () => {};
  private onResize = () => this.resize();
  private onVisibility = () => this.applyPause();

  constructor(
    private container: HTMLElement,
    private opts: GlobeViewOptions,
  ) {
    this.g = new Globe(container, { rendererConfig: { antialias: true, alpha: false, powerPreference: "high-performance" }, animateIn: false })
      .backgroundColor("#000000")
      .showAtmosphere(true)
      .atmosphereColor("#78aaff")
      .atmosphereAltitude(0.045)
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
      })
      .arcsData([])
      .arcStartLat((d: any) => d.from[0])
      .arcStartLng((d: any) => d.from[1])
      .arcEndLat((d: any) => d.to[0])
      .arcEndLng((d: any) => d.to[1])
      .arcColor(() => this.arcColor)
      .arcStroke((d: any) => (d.style === "dotted" ? 0.32 : 0.42))
      .arcAltitudeAutoScale(0.38)
      .arcDashLength((d: any) => (d.style === "solid" ? 1 : d.style === "dashed" ? 0.035 : 0.006))
      .arcDashGap((d: any) => (d.style === "solid" ? 0 : d.style === "dashed" ? 0.03 : 0.018))
      .arcDashInitialGap(() => 0)
      .arcDashAnimateTime(() => 0)
      .arcsTransitionDuration(reducedMotion() ? 0 : 450)
      .pathsData([])
      .pathPoints((d: any) => d.points)
      .pathPointLat((p: any) => p[0])
      .pathPointLng((p: any) => p[1])
      .pathPointAlt(() => 0.003)
      .pathColor(() => this.arcColor)
      .pathStroke(0.55)
      .pathDashLength(0.012)
      .pathDashGap(0.03)
      .pathTransitionDuration(0)
      .onGlobeClick(({ lat, lng }) => this.opts.onTap(lat, lng));

    const renderer = this.g.renderer();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    // iPhone Safari drops WebGL contexts under memory pressure or after backgrounding. Ask for a restore
    // (preventDefault); three.js re-creates its GL state on restore, but our canvas texture must be
    // re-uploaded. If no restore arrives, the owner rebuilds the whole globe.
    const canvas = renderer.domElement as HTMLCanvasElement;
    let lostTimer = 0;
    this.onLost = (e: Event) => {
      e.preventDefault();
      this.g.pauseAnimation();
      lostTimer = window.setTimeout(() => this.opts.onContextLost(), 1500);
    };
    this.onRestored = () => {
      window.clearTimeout(lostTimer);
      if (this.texture) this.texture.needsUpdate = true;
      this.material.needsUpdate = true;
      this.applyPause();
    };
    canvas.addEventListener("webglcontextlost", this.onLost, false);
    canvas.addEventListener("webglcontextrestored", this.onRestored, false);

    const controls = this.g.controls();
    controls.enablePan = false;
    controls.rotateSpeed = 0.4;
    controls.zoomSpeed = 0.8;
    controls.minPolarAngle = 15 * DEG; // latitude clamp ±75° (spec §10)
    controls.maxPolarAngle = 165 * DEG;
    controls.autoRotateSpeed = 0.33; // ≈ 2°/s
    controls.addEventListener("start", () => {
      this.interacting = true;
      this.stopIdle();
    });
    controls.addEventListener("end", () => {
      this.interacting = false;
      this.scheduleIdle();
      this.scheduleLayout(120);
    });
    controls.addEventListener("change", () => this.updateEdgeChip());

    this.originEl = document.createElement("div");
    this.originEl.className = "origin-dot";
    this.originEl.setAttribute("aria-hidden", "true");
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "antipode-pin";
    pin.setAttribute("aria-label", "Antipode of Washington");
    pin.innerHTML = `<span class="pin-label">Antipode</span>`;
    pin.addEventListener("click", (e) => {
      e.stopPropagation();
      this.opts.onAntipode();
    });
    pin.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.pinEl = pin;

    this.edgeChip = document.createElement("button");
    this.edgeChip.className = "edge-chip hidden";
    this.edgeChip.type = "button";
    this.edgeChip.textContent = `↑ Washington · ${ORIGIN.code}`;
    this.edgeChip.addEventListener("click", () => this.opts.onEdgeChip());
    container.parentElement!.appendChild(this.edgeChip);

    this.resize();
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.g.pointOfView({ lat: 22, lng: -55, altitude: this.defaultAltitude() }, 0);
    this.refreshHtml();
    this.scheduleIdle(1500);
  }

  snapshot(): GlobeSnapshot {
    return {
      pov: this.g.pointOfView(),
      route: this.route,
      pills: this.pills,
      offsetY: this.offsetY,
      rotateAllowed: this.rotateAllowed,
      paused: this.paused,
    };
  }

  restore(s: GlobeSnapshot) {
    this.offsetY = s.offsetY;
    this.applyOffset();
    this.g.pointOfView(s.pov, 0);
    this.setRoute(s.route);
    this.setPills(s.pills);
    this.setRotateAllowed(s.rotateAllowed);
    this.setPaused(s.paused);
  }

  /** Tear down after a lost WebGL context; a fresh GlobeView takes its place. */
  destroy() {
    window.clearTimeout(this.idleTimer);
    window.clearInterval(this.layoutTimer);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    const canvas = this.g.renderer().domElement as HTMLCanvasElement;
    canvas.removeEventListener("webglcontextlost", this.onLost);
    canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.edgeChip.remove();
    this.texture?.dispose();
    this.material.dispose();
    try {
      this.g._destructor();
    } catch {
      /* already gone */
    }
    this.container.innerHTML = "";
  }

  // ---- sizing / camera -------------------------------------------------------------------------

  resize() {
    this.g.width(window.innerWidth).height(window.innerHeight);
    this.applyOffset();
  }

  /** Visible globe zone is above the sheet; shift the globe so it is centered there. */
  setSheetTop(sheetTopPx: number) {
    const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sat")) || 0;
    const top = Math.max(safeTop, 20) + 40;
    const zoneCenter = (top + sheetTopPx) / 2;
    this.offsetY = zoneCenter - window.innerHeight / 2;
    this.applyOffset();
  }

  private applyOffset() {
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

  flyTo(lat: number, lng: number, altitude = this.g.pointOfView().altitude, ms = 900) {
    this.stopIdle();
    this.g.pointOfView({ lat, lng, altitude }, reducedMotion() ? 0 : ms);
    this.scheduleLayout(ms + 60);
    window.setTimeout(() => this.updateEdgeChip(), ms + 80);
  }

  /** Fit a set of points (degrees) on screen: center on their spherical mean, altitude by spread. */
  fit(points: [number, number][], ms = 900, extra = 1) {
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
    const zoneH = Math.max(200, window.innerHeight / 2 - Math.abs(this.offsetY));
    const maxR = Math.min(window.innerWidth * 0.42, zoneH * 0.8);
    const s = Math.max(Math.sin(Math.min(spread, 80) * DEG), 0.12);
    const r = Math.min(480, Math.max(this.minRadius(), (maxR / s) * extra));
    this.flyTo(lat, lng, this.altitudeForRadius(r), ms);
  }

  private minRadius() {
    return Math.min(window.innerWidth, window.innerHeight * 0.5) / 2 - 20;
  }

  home(ms = 900) {
    this.flyTo(25, -50, this.defaultAltitude(), ms);
  }

  // ---- rotation / render loop ------------------------------------------------------------------

  setRotateAllowed(allowed: boolean) {
    this.rotateAllowed = allowed && !reducedMotion();
    if (!this.rotateAllowed) this.stopIdle();
    else this.scheduleIdle();
  }

  private stopIdle() {
    window.clearTimeout(this.idleTimer);
    const c = this.g.controls();
    c.autoRotate = false;
    window.clearInterval(this.layoutTimer);
  }

  private scheduleIdle(ms = 4000) {
    window.clearTimeout(this.idleTimer);
    if (!this.rotateAllowed) return;
    this.idleTimer = window.setTimeout(() => {
      if (this.interacting || !this.rotateAllowed) return;
      this.g.controls().autoRotate = true;
      window.clearInterval(this.layoutTimer);
      this.layoutTimer = window.setInterval(() => this.layoutPills(), 1500);
    }, ms);
  }

  /** Pause rendering (sheet fully open over the globe, or page hidden). */
  setPaused(p: boolean) {
    this.paused = p;
    this.applyPause();
  }

  private applyPause() {
    if (this.paused || document.hidden) this.g.pauseAnimation();
    else this.g.resumeAnimation();
  }

  // ---- texture ---------------------------------------------------------------------------------

  setTextureCanvas(canvas: HTMLCanvasElement) {
    if (!this.texture) {
      this.texture = new CanvasTexture(canvas);
      this.texture.colorSpace = SRGBColorSpace;
      const r = this.g.renderer() as any;
      this.texture.anisotropy = Math.min(4, r.capabilities?.getMaxAnisotropy?.() ?? 1);
      this.material.map = this.texture;
      (this.material as any).color.set(0xffffff);
      this.material.needsUpdate = true;
    }
    this.texture.needsUpdate = true;
  }

  /** Map style (ui/src/map-style.ts): route line color and the atmosphere glow. */
  setLook(look: { arc: string; atmosphere: string }) {
    if (look.arc !== this.arcColor) {
      this.arcColor = look.arc;
      this.g.arcColor(() => this.arcColor).pathColor(() => this.arcColor);
    }
    this.g.atmosphereColor(look.atmosphere);
  }

  // ---- pills -----------------------------------------------------------------------------------

  /** Release 2 interface (Audit 4, 5.3): up to 12 routes in the scene. Globe fills this in; until then it does nothing. */
  setRoutes(_routes: GlobeRoute[]): void {}
  /** Release 2 interface: Atlantic Timetable or Flight Deck colours on the globe. */
  setTheme(_theme: GlobeTheme): void {}

  setPills(pills: Pill[]) {
    this.pills = pills;
    for (const p of pills) {
      let el = this.pillEls.get(p.cc);
      if (!el) {
        const btn = document.createElement("button");
        btn.type = "button";
        el = btn;
        el.className = "pill";
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          this.opts.onPillTap(el!.dataset.cc!);
        });
        el.addEventListener("pointerdown", (e) => e.stopPropagation());
        this.pillEls.set(p.cc, el);
      }
      el.dataset.cc = p.cc;
      el.className = `pill pill-${p.kind}`;
      el.style.setProperty("--dot", p.color);
      el.style.setProperty("--dx", `${p.dx ?? 0}px`);
      el.style.setProperty("--dy", `${p.dy ?? 0}px`);
      el.setAttribute("aria-label", `${p.name}, ${p.price}${p.note ? ` ${p.note}` : ""}`);
      el.innerHTML = `<span class="dot"></span><span class="nm"></span><span class="pr"></span>${p.note ? `<span class="nt"></span>` : ""}`;
      el.querySelector(".nm")!.textContent = p.name;
      el.querySelector(".pr")!.textContent = p.price;
      if (p.note) el.querySelector(".nt")!.textContent = p.note;
      if (p.kind === "deal" && !this.seenDeal.has(p.cc)) {
        this.seenDeal.add(p.cc);
        el.classList.add("pop");
      }
    }
    this.layoutPills();
  }

  private scheduleLayout(ms: number) {
    window.setTimeout(() => this.layoutPills(), ms);
  }

  /** Greedy placement (spec §5.3): selected and deal first, then by price; ≤ 7 pills, no overlaps. */
  layoutPills() {
    const pov = this.g.pointOfView();
    const center: [number, number] = [pov.lat, pov.lng];
    const W = window.innerWidth;
    const H = window.innerHeight;
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const show = new Set<string>();
    const order = [...this.pills].sort((a, b) => a.rank - b.rank);
    let count = 0;
    for (const p of order) {
      const must = p.kind !== "default";
      if (!must && count >= 7) continue;
      if (angle(center, [p.lat, p.lng]) > 78) continue;
      const sc = this.g.getScreenCoords(p.lat, p.lng, 0.01);
      const x = sc.x + (p.dx ?? 0);
      const y = sc.y + (p.dy ?? 0);
      const w = 22 + 7 * (p.name.length + p.price.length);
      const h = p.kind === "default" ? 24 : 30;
      if (x < w / 2 + 8 || x > W - w / 2 - 8 || y < 70 || y > H - 20) continue;
      const box = { x: x - w / 2, y: y - h / 2, w, h };
      if (!must && placed.some((b) => overlap(b, box, 4))) continue;
      placed.push(box);
      show.add(p.cc);
      count++;
    }
    this.shownPills = show;
    this.refreshHtml();
  }

  // ---- route -----------------------------------------------------------------------------------

  setRoute(route: RouteDraw | null) {
    this.route = route;
    this.g.arcsData(route?.arcs ?? []);
    this.g.pathsData(
      (route?.ground ?? []).map((gl) => {
        const f = geoInterpolate([gl.from[1], gl.from[0]], [gl.to[1], gl.to[0]]);
        const pts: [number, number][] = [];
        for (let i = 0; i <= 40; i++) {
          const [lng, lat] = f(i / 40);
          pts.push([lat, lng]);
        }
        return { points: pts };
      }),
    );
    this.routeEls = (route?.nodes ?? []).map((n, i) => {
      const el = document.createElement("div");
      el.className = (n.n ? "node node-num" : "node") + (n.cls ? ` ${n.cls}` : "");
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
      if (on) data.push({ key: p.cc, lat: p.lat, lng: p.lng, alt: 0.01, el, pill: p });
    }
    this.g.htmlElementsData(data);
  }

  /** Show "↑ Washington · IAD" when a route is drawn and the origin is off screen or behind the globe. */
  private updateEdgeChip() {
    let show = false;
    if (this.route && this.route.arcs.length) {
      const pov = this.g.pointOfView();
      const behind = angle([pov.lat, pov.lng], [ORIGIN.lat, ORIGIN.lng]) > 85;
      const sc = this.g.getScreenCoords(ORIGIN.lat, ORIGIN.lng, 0);
      const off = sc.x < 0 || sc.x > window.innerWidth || sc.y < 60 || sc.y > window.innerHeight * 0.55;
      show = behind || off;
    }
    this.edgeChip.classList.toggle("hidden", !show);
  }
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
