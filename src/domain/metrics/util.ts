/**
 * Shared geometry helpers for metric definitions.
 *
 * Front-view measurements are taken along the *facial axis* (the estimated midline) rather than
 * the image's axes, so head roll does not corrupt vertical proportions. Profile measurements use
 * the Frankfurt horizontal (tragion → orbitale) as their reference plane for the same reason.
 */
import { type Point, type Segment, direction, distance, normalize, projectPointOnLine, sub, dot } from "../geometry";
import type { LandmarkResolver } from "../landmarks/resolver";

export const mean = (values: readonly (number | null | undefined)[]): number | null => {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (v.length === 0) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
};

/** Unit vector of the facial midline (defaults to the image vertical). */
export const facialAxisDir = (r: LandmarkResolver): Point => {
  const axis = r.symmetryAxis();
  if (!axis) return { x: 0, y: 1 };
  const d = direction(axis);
  return Math.abs(d.y) >= Math.abs(d.x) ? d : { x: d.x, y: d.y };
};

/** Unit vector perpendicular to the facial midline (the horizontal direction of the face). */
export const facialHorizontalDir = (r: LandmarkResolver): Point => {
  const d = facialAxisDir(r);
  return { x: -d.y, y: d.x };
};

/** Vertical (along-axis) distance between two landmarks. */
export const verticalExtent = (r: LandmarkResolver, a: string, b: string): number | null => {
  const pa = r.get(a);
  const pb = r.get(b);
  if (!pa || !pb) return null;
  const dir = facialAxisDir(r);
  return Math.abs(dot(sub(pb, pa), dir));
};

/** Horizontal (across-axis) distance between two landmarks. */
export const horizontalExtent = (r: LandmarkResolver, a: string, b: string): number | null => {
  const pa = r.get(a);
  const pb = r.get(b);
  if (!pa || !pb) return null;
  const dir = facialHorizontalDir(r);
  return Math.abs(dot(sub(pb, pa), dir));
};

/** Signed offset of `p` along the facial horizontal, relative to `origin`. */
export const lateralOffset = (r: LandmarkResolver, p: Point | null, origin: Point | null): number | null => {
  if (!p || !origin) return null;
  return dot(sub(p, origin), facialHorizontalDir(r));
};

/** Signed offset of `p` along the facial vertical, relative to `origin`. */
export const verticalOffset = (r: LandmarkResolver, p: Point | null, origin: Point | null): number | null => {
  if (!p || !origin) return null;
  return dot(sub(p, origin), facialAxisDir(r));
};

/** Frankfurt horizontal (tragion → orbitale) for profile analysis. */
export const frankfurtHorizontal = (r: LandmarkResolver): Segment | null => {
  const tragion = r.pick("tragion.l", "tragion.r");
  const orbitale = r.get("orbitale");
  if (!tragion || !orbitale) return null;
  return { a: tragion, b: orbitale };
};

/** Anterior direction of the head, perpendicular to the Frankfurt horizontal, pointing forward. */
export const anteriorDir = (r: LandmarkResolver): Point | null => {
  const fh = frankfurtHorizontal(r);
  if (!fh) return null;
  const d = normalize(sub(fh.b, fh.a));
  const candidate = { x: -d.y, y: d.x };
  const pronasale = r.get("pronasale");
  const tragion = fh.a;
  if (pronasale && dot(sub(pronasale, tragion), candidate) < 0) {
    return { x: -candidate.x, y: -candidate.y };
  }
  return candidate;
};

/** Vertical axis perpendicular to the Frankfurt horizontal (positive = upward on screen). */
export const frankfurtVertical = (r: LandmarkResolver): Point | null => {
  const anterior = anteriorDir(r);
  if (!anterior) return null;
  return { x: anterior.y, y: -anterior.x };
};

/** Angle in degrees between the segment a→b and the Frankfurt horizontal. */
export const angleToFrankfurt = (r: LandmarkResolver, a: string, b: string): number | null => {
  const fh = frankfurtHorizontal(r);
  const pa = r.get(a);
  const pb = r.get(b);
  if (!fh || !pa || !pb) return null;
  const fd = normalize(sub(fh.b, fh.a));
  const sd = normalize(sub(pb, pa));
  const ang = (Math.acos(Math.max(-1, Math.min(1, Math.abs(dot(fd, sd))))) * 180) / Math.PI;
  return ang > 90 ? 180 - ang : ang;
};

/** Signed perpendicular offset of a point from a line, in pixels. */
export const offsetFromLine = (r: LandmarkResolver, p: Point | null, a: string, b: string): number | null => {
  const pa = r.get(a);
  const pb = r.get(b);
  if (!p || !pa || !pb || distance(pa, pb) < 1e-6) return null;
  return projectPointOnLine(p, { a: pa, b: pb }).signedDistance;
};

/** Signed projection of p onto the directed line origin→along, normalised by that line's length. */
export const relativeProjection = (
  p: Point | null,
  origin: Point | null,
  along: Point | null
): number | null => {
  if (!p || !origin || !along) return null;
  const axis = sub(along, origin);
  const len = Math.hypot(axis.x, axis.y);
  if (len < 1e-6) return null;
  return dot(sub(p, origin), axis) / (len * len);
};

export const percent = (numerator: number | null, denominator: number | null): number | null =>
  numerator === null || denominator === null || Math.abs(denominator) < 1e-9 ? null : numerator / denominator;

/** Coefficient of variation of a set of positive widths, used for fifths/thirds balance. */
export const coefficientOfVariation = (values: readonly number[]): number | null => {
  if (values.length < 2) return null;
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  if (m < 1e-9) return null;
  const variance = values.reduce((a, b) => a + (b - m) ** 2, 0) / values.length;
  return Math.sqrt(variance) / m;
};

/** Angular difference from a target, in degrees (always positive). */
export const angleDeviation = (value: number | null, target: number): number | null =>
  value === null ? null : Math.abs(value - target);
