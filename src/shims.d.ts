// Minimal types for the d3-geo / topojson-client calls in src/water.ts (no @types packages installed).
declare module "d3-geo" {
  export interface GeoProjection {
    (point: [number, number]): [number, number] | null;
    scale(k: number): GeoProjection;
    translate(t: [number, number]): GeoProjection;
    precision(p: number): GeoProjection;
  }
  export interface GeoPathContext {
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    closePath(): void;
    arc(...args: number[]): void;
    beginPath(): void;
  }
  export function geoEquirectangular(): GeoProjection;
  export function geoPath(projection?: GeoProjection, context?: GeoPathContext): (object: unknown) => unknown;
  export function geoDistance(a: [number, number], b: [number, number]): number;
  export function geoInterpolate(a: [number, number], b: [number, number]): (t: number) => [number, number];
  export function geoContains(object: unknown, point: [number, number]): boolean; // scripts/build-us-states.ts
}

declare module "topojson-client" {
  export function feature(topology: unknown, object: unknown): unknown;
}
