// Routes drawn in the globe's scene as Line2 (Audit 3, 2.5; Audit 4 C71 to C74). Owned by Globe.
// Interface agreed before the lanes split, so Screens can call globe.setRoutes() on its own branch.
export type RouteKind = "default" | "active" | "rare"; // a route that's both active and rare is active (C74)
export interface GlobeRoute {
  key: string;
  from: [number, number]; // [lat, lng]
  to: [number, number];
  kind: RouteKind;
}
