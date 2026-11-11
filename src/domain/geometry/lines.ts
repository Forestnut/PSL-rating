/**
 * Line, angle and projection helpers.
 *
 * Angles are reported in degrees. `angleAt` is always the *interior* angle at the vertex
 * (0–180), which matches how craniofacial angles (gonial, nasolabial, …) are defined when the
 * three points are given in anatomical order. `directedAngle` keeps the sign so that
 * orientation-sensitive measurements (jaw slope, eyebrow tilt) can distinguish left from right.
 */
import {
  EPSILON,
  type Point,
  type Segment,
  add,
  cross,
  distance,
  dot,
  length,
  midpoint,
  normalize,
  scale,
  sub,
  toDeg,
} from "./point";

/** Infinite line represented by two points. Use `lineCoefficients` for algebraic tests. */
export const line = (a: Point, b: Point): Segment => ({ a, b });

export const isValidSegment = (s: Segment | null | undefined): s is Segment =>
  !!s && distance(s.a, s.b) > EPSILON;

/** Direction vector of the line from `a` to `b`. */
export const direction = (s: Segment): Point => normalize(sub(s.b, s.a));

/** Angle of the line in degrees, normalised to (-90, 90]. */
export const lineAngleDeg = (s: Segment): number => {
  const d = sub(s.b, s.a);
  let ang = toDeg(Math.atan2(d.y, d.x));
  while (ang > 90) ang -= 180;
  while (ang <= -90) ang += 180;
  return ang;
};

/** Angle of the vector a→b in degrees in (-180, 180]. */
export const vectorAngleDeg = (a: Point, b: Point): number => toDeg(Math.atan2(b.y - a.y, b.x - a.x));

/** Interior angle at `vertex` between rays vertex→a and vertex→c, in degrees (0–180). */
export const angleAt = (a: Point, vertex: Point, c: Point): number => {
  const v1 = sub(a, vertex);
  const v2 = sub(c, vertex);
  const l1 = length(v1);
  const l2 = length(v2);
  if (l1 < EPSILON || l2 < EPSILON) return NaN;
  const cos = Math.min(1, Math.max(-1, dot(v1, v2) / (l1 * l2)));
  return toDeg(Math.acos(cos));
};

/** Signed angle from ray vertex→a to vertex→c, in (-180, 180]. Positive = clockwise on screen. */
export const directedAngle = (a: Point, vertex: Point, c: Point): number =>
  toDeg(Math.atan2(cross(sub(a, vertex), sub(c, vertex)), dot(sub(a, vertex), sub(c, vertex))));

/** Angle between two segments ignoring orientation, in degrees (0–90). */
export const angleBetweenSegments = (s1: Segment, s2: Segment): number => {
  const d1 = direction(s1);
  const d2 = direction(s2);
  const cos = Math.min(1, Math.max(-1, Math.abs(dot(d1, d2))));
  return toDeg(Math.acos(cos));
};

export interface Projection {
  /** Projected point on the (infinite) line. */
  point: Point;
  /** Parameter along a→b where 0 = a, 1 = b. */
  t: number;
  /** Signed distance from the line; positive on the left of a→b. */
  signedDistance: number;
  /** Absolute distance from the point to the line. */
  distance: number;
}

export const projectPointOnLine = (p: Point, s: Segment): Projection => {
  const ab = sub(s.b, s.a);
  const denom = dot(ab, ab);
  if (denom < EPSILON) {
    return { point: s.a, t: 0, signedDistance: distance(p, s.a), distance: distance(p, s.a) };
  }
  const ap = sub(p, s.a);
  const t = dot(ap, ab) / denom;
  const point = add(s.a, scale(ab, t));
  const signed = cross(ab, ap) / Math.sqrt(denom);
  return { point, t, signedDistance: signed, distance: Math.abs(signed) };
};

export const perpendicularDistance = (p: Point, s: Segment): number => projectPointOnLine(p, s).distance;

/** Line coefficients for ax + by + c = 0 with (a, b) normalised. */
export const lineCoefficients = (s: Segment): { a: number; b: number; c: number } => {
  const a = s.a.y - s.b.y;
  const b = s.b.x - s.a.x;
  const c = s.a.x * s.b.y - s.b.x * s.a.y;
  const n = Math.hypot(a, b);
  return n < EPSILON ? { a: 0, b: 0, c: 0 } : { a: a / n, b: b / n, c: c / n };
};

export const signedDistanceToLine = (p: Point, s: Segment): number => {
  const { a, b, c } = lineCoefficients(s);
  return a * p.x + b * p.y + c;
};

/** Intersection of two infinite lines; null when parallel/coincident. */
export const intersectLines = (s1: Segment, s2: Segment): Point | null => {
  const d1 = sub(s1.b, s1.a);
  const d2 = sub(s2.b, s2.a);
  const denom = cross(d1, d2);
  if (Math.abs(denom) < EPSILON * 1000) return null;
  const diff = sub(s2.a, s1.a);
  const t = cross(diff, d2) / denom;
  return add(s1.a, scale(d1, t));
};

/** Intersection restricted to both finite segments. */
export const intersectSegments = (s1: Segment, s2: Segment): Point | null => {
  const d1 = sub(s1.b, s1.a);
  const d2 = sub(s2.b, s2.a);
  const denom = cross(d1, d2);
  if (Math.abs(denom) < EPSILON * 1000) return null;
  const diff = sub(s2.a, s1.a);
  const t = cross(diff, d2) / denom;
  const u = cross(diff, d1) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return add(s1.a, scale(d1, t));
};

/** Point at fraction `t` along a→b (t may exceed 0..1 for extended lines). */
export const pointAlong = (a: Point, b: Point, t: number): Point => add(a, scale(sub(b, a), t));

/** Extend a segment by a factor on both ends (for drawing reference lines across the image). */
export const extendSegment = (s: Segment, factor = 3): Segment => ({
  a: pointAlong(s.a, s.b, -factor),
  b: pointAlong(s.a, s.b, 1 + factor),
});

/** Perpendicular segment through a point, of given half-length. */
export const perpendicularThrough = (p: Point, s: Segment, halfLength: number): Segment => {
  const d = direction(s);
  const n = { x: -d.y, y: d.x };
  return { a: add(p, scale(n, -halfLength)), b: add(p, scale(n, halfLength)) };
};

/** Mirror a point across the infinite line through axis.a→axis.b. */
export const mirrorPoint = (p: Point, axis: Segment): Point => {
  const proj = projectPointOnLine(p, axis);
  return add(proj.point, scale(sub(proj.point, p), 1));
};

/**
 * Axis of bilateral symmetry estimated from homologous (left/right) landmark pairs.
 * Uses total least squares on the midpoints plus a direction perpendicular to the
 * average inter-pair vector. Returns null when fewer than two usable pairs exist.
 */
export const symmetryAxis = (pairs: readonly (readonly [Point, Point])[]): Segment | null => {
  const usable = pairs.filter(([l, r]) => Number.isFinite(l?.x) && Number.isFinite(r?.x));
  if (usable.length === 0) return null;
  const mids = usable.map(([l, r]) => midpoint(l, r));
  const center = mids.reduce((acc, m) => add(acc, m), { x: 0, y: 0 });
  const c = scale(center, 1 / mids.length);
  if (usable.length === 1) {
    // Degenerate: fall back to a vertical axis through the single midpoint.
    return { a: { x: c.x, y: c.y - 1 }, b: { x: c.x, y: c.y + 1 } };
  }
  // Principal direction of the midpoints (these lie on the facial midline).
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const m of mids) {
    const dx = m.x - c.x;
    const dy = m.y - c.y;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const dir = { x: Math.cos(theta), y: Math.sin(theta) };
  // The midline runs roughly vertically; choose the more vertical of the two eigen directions.
  const axisDir = Math.abs(dir.y) >= Math.abs(dir.x) ? dir : { x: -dir.y, y: dir.x };
  const half = Math.max(
    1,
    Math.max(...mids.map((m) => Math.abs(m.y - c.y))) * 1.25
  );
  return {
    a: { x: c.x - axisDir.x * half, y: c.y - axisDir.y * half },
    b: { x: c.x + axisDir.x * half, y: c.y + axisDir.y * half },
  };
};

/**
 * Signed perpendicular deviation of a point from the symmetry axis as a fraction of the
 * axis half-width. Used by the symmetry metric family.
 */
export const asymmetryOf = (p: Point, axis: Segment): number => signedDistanceToLine(p, axis);

/** Barycentric interpolation along a polyline, used to place thirds/fifths guides. */
export const pointAlongPolyline = (points: readonly Point[], t: number): Point | null => {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0];
  const clamped = Math.min(1, Math.max(0, t));
  const segs: Segment[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const s = { a: points[i], b: points[i + 1] };
    segs.push(s);
    total += distance(s.a, s.b);
  }
  if (total < EPSILON) return points[0];
  let target = total * clamped;
  for (const s of segs) {
    const l = distance(s.a, s.b);
    if (target <= l) return pointAlong(s.a, s.b, l < EPSILON ? 0 : target / l);
    target -= l;
  }
  return points[points.length - 1];
};

/**
 * Interprets a rotation angle from the image's gravity/verticals, derived from the
 * inter-pupillary line. Positive = the head is rolled clockwise.
 */
export const rollFromPair = (left: Point, right: Point): number => toDeg(Math.atan2(right.y - left.y, right.x - left.x));
