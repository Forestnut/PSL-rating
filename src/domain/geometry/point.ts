/**
 * Primitive 2D geometry for the metric engine.
 *
 * All coordinates are in *image pixel space* of the original, untransformed photograph.
 * Editor rotation/zoom/crop are display transforms only — they never mutate landmark
 * coordinates, so measurements stay stable no matter how the user manipulates the view.
 * Distances are therefore pixel units; every reported metric must normalise them into a
 * ratio or an angle (see `metrics`), because pixel units carry no anatomical meaning.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Segment {
  readonly a: Point;
  readonly b: Point;
}

export const EPSILON = 1e-9;

export const pt = (x: number, y: number): Point => ({ x, y });

export const isValidPoint = (p: Point | null | undefined): p is Point =>
  !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
export const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
export const length = (a: Point): number => Math.hypot(a.x, a.y);
export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const distanceSq = (a: Point, b: Point): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
export const normalize = (a: Point): Point => {
  const l = length(a);
  return l < EPSILON ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};
export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const toDeg = (rad: number): number => (rad * 180) / Math.PI;
export const toRad = (deg: number): number => (deg * Math.PI) / 180;

/** Round to a fixed number of decimals without accumulating float noise. */
export const round = (v: number, decimals = 2): number => {
  const f = 10 ** decimals;
  return Math.round((v + Number.EPSILON) * f) / f;
};

/** Rotate a point around an origin by `deg` (clockwise in screen space, y-down). */
export const rotateAround = (p: Point, origin: Point, deg: number): Point => {
  const r = toRad(deg);
  const c = Math.cos(r);
  const s = Math.sin(r);
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  return { x: origin.x + dx * c - dy * s, y: origin.y + dx * s + dy * c };
};

/** Uniform scale about an origin (used by the editor's fit/zoom maths). */
export const scaleAround = (p: Point, origin: Point, k: number): Point => ({
  x: origin.x + (p.x - origin.x) * k,
  y: origin.y + (p.y - origin.y) * k,
});

export const boundingBox = (points: readonly Point[]): { min: Point; max: Point } | null => {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (!isValidPoint(p)) continue;
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  if (!Number.isFinite(minX)) return null;
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
};

export const centroid = (points: readonly Point[]): Point | null => {
  const valid = points.filter(isValidPoint);
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, p) => add(acc, p), pt(0, 0));
  return scale(sum, 1 / valid.length);
};

/**
 * Weighted centroid. Weights correspond to landmark detection confidence so that a shaky
 * landmark contributes less to derived constructions such as the facial midline.
 */
export const weightedCentroid = (points: readonly Point[], weights: readonly number[]): Point | null => {
  let wx = 0;
  let wy = 0;
  let wsum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const w = weights[i] ?? 1;
    if (!isValidPoint(p) || !Number.isFinite(w) || w <= 0) continue;
    wx += p.x * w;
    wy += p.y * w;
    wsum += w;
  }
  return wsum < EPSILON ? null : { x: wx / wsum, y: wy / wsum };
};
