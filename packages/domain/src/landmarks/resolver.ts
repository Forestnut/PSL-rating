/**
 * LandmarkResolver — the single read API metrics use to reach geometry.
 *
 * It deliberately hides the storage format (which view, which source, which confidence) so a
 * metric author only thinks in anatomical points. Custom user landmarks and imported landmark
 * sets resolve through the same interface.
 */
import {
  isValidPoint,
  midpoint,
  distance,
  angleAt,
  type Point,
  type Segment,
  symmetryAxis,
  directedAngle,
  projectPointOnLine,
} from "../geometry";
import { HOMOLOGOUS_PAIRS, LANDMARK_BY_ID, CORE_LANDMARKS_BY_VIEW, isCorePlaced } from "./catalog";
import type { LandmarkPoint, LandmarkSet, ViewType } from "./types";

const num = (v: number | undefined): number => (typeof v === "number" && Number.isFinite(v) ? v : 1);

export interface ResolverImageInfo {
  width: number;
  height: number;
}

export class LandmarkResolver {
  private readonly cache = new Map<string, Point | null>();
  private axisCache: Segment | null | undefined;

  constructor(
    readonly set: LandmarkSet,
    readonly image?: ResolverImageInfo,
  ) {}

  get view(): ViewType {
    return this.set.view;
  }

  /** Point for a landmark id, or null when absent/invalid. */
  get(id: string): Point | null {
    if (this.cache.has(id)) return this.cache.get(id) ?? null;
    const p = this.set.points[id];
    const out = p && isValidPoint(p) ? { x: p.x, y: p.y } : null;
    this.cache.set(id, out);
    return out;
  }

  raw(id: string): LandmarkPoint | undefined {
    return this.set.points[id];
  }

  has(...ids: string[]): boolean {
    return ids.every((id) => this.get(id) !== null);
  }

  /** Confidence 0–1 for a landmark; 0 when missing, 1 for hand-placed points. */
  confidence(id: string): number {
    const p = this.set.points[id];
    if (!p || !isValidPoint(p)) return 0;
    if (p.source === "manual" || p.source === "custom") return 1;
    return Math.max(0, Math.min(1, num(p.confidence)));
  }

  /** First resolvable id — handy for profile points where either side may be captured. */
  pick(...ids: string[]): Point | null {
    for (const id of ids) {
      const p = this.get(id);
      if (p) return p;
    }
    return null;
  }

  /** Midpoint of two landmarks. */
  mid(a: string, b: string): Point | null {
    const pa = this.get(a);
    const pb = this.get(b);
    return pa && pb ? midpoint(pa, pb) : null;
  }

  /** Centroid of any number of resolvable landmarks. */
  mean(...ids: string[]): Point | null {
    const pts = ids.map((id) => this.get(id)).filter(isValidPoint);
    if (pts.length === 0) return null;
    return pts.reduce((acc, p) => ({ x: acc.x + p.x / pts.length, y: acc.y + p.y / pts.length }), { x: 0, y: 0 });
  }

  dist(a: string, b: string): number | null {
    const pa = this.get(a);
    const pb = this.get(b);
    return pa && pb ? distance(pa, pb) : null;
  }

  distPoints(a: Point | null, b: Point | null): number | null {
    return a && b ? distance(a, b) : null;
  }

  /** Interior angle at `vertex` (id) between `a` and `c`. */
  angle(a: string, vertex: string, c: string): number | null {
    const pa = this.get(a);
    const pv = this.get(vertex);
    const pc = this.get(c);
    if (!pa || !pv || !pc) return null;
    const v = angleAt(pa, pv, pc);
    return Number.isFinite(v) ? v : null;
  }

  anglePoints(a: Point | null, vertex: Point | null, c: Point | null): number | null {
    if (!a || !vertex || !c) return null;
    const v = angleAt(a, vertex, c);
    return Number.isFinite(v) ? v : null;
  }

  directed(a: string, vertex: string, c: string): number | null {
    const pa = this.get(a);
    const pv = this.get(vertex);
    const pc = this.get(c);
    if (!pa || !pv || !pc) return null;
    const v = directedAngle(pa, pv, pc);
    return Number.isFinite(v) ? v : null;
  }

  segment(a: string, b: string): Segment | null {
    const pa = this.get(a);
    const pb = this.get(b);
    return pa && pb ? { a: pa, b: pb } : null;
  }

  /** Angle of the line through two landmarks relative to the image horizontal, in (-90, 90]. */
  slope(a: string, b: string): number | null {
    const pa = this.get(a);
    const pb = this.get(b);
    if (!pa || !pb) return null;
    let ang = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
    while (ang > 90) ang -= 180;
    while (ang <= -90) ang += 180;
    return ang;
  }

  /** Perpendicular offset of `p` from the line a→b in pixels (signed, + = image-left of the line). */
  offsetFromLine(p: Point | null, a: string, b: string): number | null {
    const seg = this.segment(a, b);
    if (!p || !seg) return null;
    return projectPointOnLine(p, seg).signedDistance;
  }

  /** Axis of bilateral symmetry estimated from whatever homologous pairs are present. */
  symmetryAxis(): Segment | null {
    if (this.axisCache !== undefined) return this.axisCache;
    const pairs = HOMOLOGOUS_PAIRS.map(([l, r]) => {
      const pl = this.get(l);
      const pr = this.get(r);
      return pl && pr ? ([pl, pr] as const) : null;
    }).filter((v): v is readonly [Point, Point] => v !== null);
    this.axisCache = symmetryAxis(pairs);
    return this.axisCache;
  }

  /** Bizygomatic width (widest face width), falling back to the zygion pair only. */
  bizygomaticWidth(): number | null {
    return this.dist("zygion.l", "zygion.r");
  }

  bigonialWidth(): number | null {
    return this.dist("gonion.l", "gonion.r");
  }

  interpupillaryDistance(): number | null {
    return this.dist("pupil.l", "pupil.r");
  }

  /** Vertical extent of the face: trichion → menton. */
  faceHeight(): number | null {
    return this.dist("trichion", "menton");
  }

  /** Averaged y of the two pupils (the interpupillary line height). */
  pupilLineY(): number | null {
    const l = this.get("pupil.l");
    const r = this.get("pupil.r");
    if (!l || !r) return null;
    return (l.y + r.y) / 2;
  }

  /** Mean confidence over the landmark ids a metric declares as sources. */
  sourceConfidence(ids: readonly string[]): number {
    const values = ids.map((id) => this.confidence(id)).filter((v) => v > 0);
    if (values.length === 0) return 0;
    return values.reduce((a, b) => a + b, 0) / values.length;
  }

  /** Ratio helper that returns null for zero/ill-defined denominators. */
  ratio(numerator: number | null, denominator: number | null): number | null {
    if (numerator === null || denominator === null) return null;
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
    if (Math.abs(denominator) < 1e-6) return null;
    return numerator / denominator;
  }

  /** Landmarks that the current view's core contract still needs. */
  missingCore(): string[] {
    return CORE_LANDMARKS_BY_VIEW[this.view].filter(
      (id) => !this.get(id) && !isCorePlaced(this.view, this.set.points, id),
    );
  }

  label(id: string): string {
    return LANDMARK_BY_ID[id]?.name ?? this.set.customDefs.find((c) => c.id === id)?.name ?? id;
  }
}
