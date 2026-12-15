// Minimal type declarations for untyped dependencies (no @types packages are installed).
declare module "three" {
  export const SRGBColorSpace: string;
  export class Texture {
    needsUpdate: boolean;
    colorSpace: string;
    anisotropy: number;
    generateMipmaps: boolean;
    minFilter: number;
    dispose(): void;
  }
  export class CanvasTexture extends Texture {
    constructor(canvas: HTMLCanvasElement | OffscreenCanvas);
  }
  export class MeshBasicMaterial {
    constructor(params?: Record<string, unknown>);
    map: Texture | null;
    color: unknown;
    needsUpdate: boolean;
    dispose(): void;
  }
  export const LinearFilter: number;
  export const LinearMipmapLinearFilter: number;
  // Types globe.gl's declarations refer to.
  export type WebGLRendererParameters = Record<string, unknown>;
  export type Object3D = any;
  export type Light = any;
  export type Scene = any;
  export type Camera = any;
  export type WebGLRenderer = any;
  export type Material = any;
  export type Color = any;
}
declare module "three/examples/jsm/controls/OrbitControls.js" {
  export type OrbitControls = any;
}
declare module "three/examples/jsm/postprocessing/EffectComposer.js" {
  export type EffectComposer = any;
}

declare module "d3-geo" {
  import type { Feature, Geometry, FeatureCollection } from "geojson";
  type GeoObject = Feature | Geometry | FeatureCollection;
  export interface GeoProjection {
    (point: [number, number]): [number, number] | null;
    scale(k: number): GeoProjection;
    translate(t: [number, number]): GeoProjection;
    precision(p: number): GeoProjection;
    rotate(r: [number, number] | [number, number, number]): GeoProjection;
    clipAngle(a: number): GeoProjection;
  }
  export interface GeoPath {
    (object: GeoObject): string | null;
    context(ctx: CanvasRenderingContext2D | null): GeoPath;
  }
  export function geoEquirectangular(): GeoProjection;
  export function geoOrthographic(): GeoProjection;
  export function geoGraticule10(): Geometry;
  export function geoPath(projection?: GeoProjection, context?: CanvasRenderingContext2D | null): GeoPath;
  export function geoContains(object: GeoObject, point: [number, number]): boolean;
  export function geoBounds(object: GeoObject): [[number, number], [number, number]];
  export function geoCentroid(object: GeoObject): [number, number];
  export function geoArea(object: GeoObject): number;
  export function geoDistance(a: [number, number], b: [number, number]): number;
  export function geoInterpolate(a: [number, number], b: [number, number]): (t: number) => [number, number];
}

declare module "topojson-client" {
  import type { Feature, FeatureCollection, MultiLineString } from "geojson";
  export function feature(topology: any, object: any): FeatureCollection | Feature;
  export function mesh(topology: any, object?: any, filter?: (a: any, b: any) => boolean): MultiLineString;
}
