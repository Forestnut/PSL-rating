/**
 * Pure 2D Delaunay triangulation, affine UV mapping, and depth-sorted 3D triangle projection
 * for visual-only textured FaceMesh previews.
 *
 * Nothing in this module feeds into `metrics` or `scoring` — it exists solely for interactive
 * visualization in the browser. Zero DOM or I/O dependencies.
 */
import { type Camera3D, type ProjectedPoint, type Vec3, rotateAndProject } from "./mesh3d";
import { clamp, toRad } from "./point";

export interface UVPoint {
  readonly x: number;
  readonly y: number;
}

export interface FaceTriangle {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

export interface ProjectedTriangle {
  readonly tri: FaceTriangle;
  readonly p0: ProjectedPoint;
  readonly p1: ProjectedPoint;
  readonly p2: ProjectedPoint;
  readonly depth: number;
  readonly shade: number;
}

interface InternalVertex {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly u: number;
  readonly v: number;
}

interface InternalTriangle {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

const orient2d = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number =>
  (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

const inCircumcircleCCW = (
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean => {
  const adx = ax - dx;
  const ady = ay - dy;
  const bdx = bx - dx;
  const bdy = by - dy;
  const cdx = cx - dx;
  const cdy = cy - dy;
  const det =
    (adx * adx + ady * ady) * (bdx * cdy - cdx * bdy) -
    (bdx * bdx + bdy * bdy) * (adx * cdy - cdx * ady) +
    (cdx * cdx + cdy * cdy) * (adx * bdy - bdx * ady);
  return det > 1e-12;
};

const canonicalFaceTriangle = (i0: number, i1: number, i2: number, points: readonly UVPoint[]): FaceTriangle | null => {
  const p0 = points[i0];
  const p1 = points[i1];
  const p2 = points[i2];
  if (!p0 || !p1 || !p2) return null;

  const det = orient2d(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y);
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-12) return null;

  // Enforce canonical positive 2D winding so model-space front normals point toward +Z.
  let a = i0;
  let b = det > 0 ? i1 : i2;
  let c = det > 0 ? i2 : i1;

  // Cyclic rotation so `a` is the smallest vertex index while preserving orientation.
  if (b < a && b < c) {
    const tmp = a;
    a = b;
    b = c;
    c = tmp;
  } else if (c < a && c < b) {
    const tmp = a;
    a = c;
    c = b;
    b = tmp;
  }

  return { a, b, c };
};

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  if (values.length % 2 === 1) return values[mid]!;
  return (values[mid - 1]! + values[mid]!) / 2;
};

/**
 * Deterministic 2D Bowyer-Watson Delaunay triangulation on normalized `(x, y)` coordinates.
 *
 * Skips non-finite points, removes super-triangle and degenerate-area triangles, deduplicates
 * canonical `[a, b, c]` indices, enforces canonical positive 2D winding, and prunes stretched
 * perimeter triangles exceeding `medianEdge * (options?.maxEdgeRatio ?? 2.75)`.
 */
export const triangulateMesh2d = (points: readonly UVPoint[], options?: { maxEdgeRatio?: number }): FaceTriangle[] => {
  const finite: { index: number; x: number; y: number }[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    finite.push({ index: i, x: p.x, y: p.y });
  }
  if (finite.length < 3) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of finite) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const span = Math.max(maxX - minX, maxY - minY);
  if (!Number.isFinite(span) || span <= 1e-12) return [];

  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const sorted = finite
    .map<InternalVertex>((p) => ({
      index: p.index,
      x: p.x,
      y: p.y,
      u: (p.x - midX) / span,
      v: (p.y - midY) / span,
    }))
    .sort((a, b) => (a.u !== b.u ? a.u - b.u : a.v !== b.v ? a.v - b.v : a.index - b.index));

  const vertices: InternalVertex[] = [];
  for (const p of sorted) {
    let duplicate = false;
    for (let j = vertices.length - 1; j >= 0; j--) {
      const q = vertices[j]!;
      if (p.u - q.u > 1e-9) break;
      if (Math.hypot(p.u - q.u, p.v - q.v) <= 1e-9) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) vertices.push(p);
  }
  if (vertices.length < 3) return [];

  // Append 3 asymmetric super-triangle vertices strictly containing `[-0.5, 0.5]^2` in CCW order.
  const n = vertices.length;
  const all: InternalVertex[] = [
    ...vertices,
    { index: -1, x: 0, y: 0, u: -17.3, v: -11.7 },
    { index: -2, x: 0, y: 0, u: 19.1, v: -10.3 },
    { index: -3, x: 0, y: 0, u: 1.37, v: 29.7 },
  ];

  let mesh: InternalTriangle[] = [{ a: n, b: n + 1, c: n + 2 }];

  for (let i = 0; i < n; i++) {
    const p = all[i]!;
    const bad: InternalTriangle[] = [];
    const kept: InternalTriangle[] = [];

    for (const tri of mesh) {
      const va = all[tri.a]!;
      const vb = all[tri.b]!;
      const vc = all[tri.c]!;
      if (inCircumcircleCCW(va.u, va.v, vb.u, vb.v, vc.u, vc.v, p.u, p.v)) {
        bad.push(tri);
      } else {
        kept.push(tri);
      }
    }

    // Count directed edges across bad triangles; unpaired directed edges form the CCW cavity loop.
    const edgeCounts = new Map<string, { u: number; v: number; count: number }>();
    const recordEdge = (u: number, v: number) => {
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      const existing = edgeCounts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        edgeCounts.set(key, { u, v, count: 1 });
      }
    };

    for (const tri of bad) {
      recordEdge(tri.a, tri.b);
      recordEdge(tri.b, tri.c);
      recordEdge(tri.c, tri.a);
    }

    for (const edge of edgeCounts.values()) {
      if (edge.count !== 1) continue;
      const va = all[edge.u]!;
      const vb = all[edge.v]!;
      // Maintain CCW orientation in normalized space.
      if (orient2d(va.u, va.v, vb.u, vb.v, p.u, p.v) >= 0) {
        kept.push({ a: edge.u, b: edge.v, c: i });
      } else {
        kept.push({ a: edge.v, b: edge.u, c: i });
      }
    }

    mesh = kept;
  }

  const dedup = new Set<string>();
  const rawTriangles: FaceTriangle[] = [];

  for (const tri of mesh) {
    if (tri.a >= n || tri.b >= n || tri.c >= n) continue;
    const ia = all[tri.a]!.index;
    const ib = all[tri.b]!.index;
    const ic = all[tri.c]!.index;
    const canonical = canonicalFaceTriangle(ia, ib, ic, points);
    if (!canonical) continue;
    const key = `${canonical.a},${canonical.b},${canonical.c}`;
    if (dedup.has(key)) continue;
    dedup.add(key);
    rawTriangles.push(canonical);
  }

  if (rawTriangles.length === 0) return [];

  const maxEdgeRatio = options?.maxEdgeRatio ?? 2.75;
  const edgeLengthByKey = new Map<string, number>();
  const triMaxEdge: number[] = [];

  const edgeLen = (ia: number, ib: number): number => {
    const key = ia < ib ? `${ia}:${ib}` : `${ib}:${ia}`;
    const cached = edgeLengthByKey.get(key);
    if (cached !== undefined) return cached;
    const pa = points[ia]!;
    const pb = points[ib]!;
    const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    edgeLengthByKey.set(key, len);
    return len;
  };

  for (const tri of rawTriangles) {
    const e0 = edgeLen(tri.a, tri.b);
    const e1 = edgeLen(tri.b, tri.c);
    const e2 = edgeLen(tri.c, tri.a);
    triMaxEdge.push(Math.max(e0, e1, e2));
  }

  const medianEdge = median(Array.from(edgeLengthByKey.values()));
  const filtered =
    Number.isFinite(maxEdgeRatio) && maxEdgeRatio > 0 && medianEdge > 1e-12
      ? rawTriangles.filter((_, idx) => triMaxEdge[idx]! <= medianEdge * maxEdgeRatio)
      : rawTriangles;

  return filtered.sort((t1, t2) => (t1.a !== t2.a ? t1.a - t2.a : t1.b !== t2.b ? t1.b - t2.b : t1.c - t2.c));
};

/**
 * Solve the 2D affine matrix `[a, b, c, d, e, f]` mapping `src` triangle corners to `dst`
 * such that `dst = [a * u + c * v + e, b * u + d * v + f]` (matching Canvas2D `ctx.transform`).
 * Returns `null` when the source triangle is degenerate (`|det| < 1e-6`) or non-finite.
 */
export const computeAffineTransform = (
  src: readonly [UVPoint, UVPoint, UVPoint],
  dst: readonly [UVPoint, UVPoint, UVPoint],
): [number, number, number, number, number, number] | null => {
  const s0 = src[0];
  const s1 = src[1];
  const s2 = src[2];
  const d0 = dst[0];
  const d1 = dst[1];
  const d2 = dst[2];

  if (
    !Number.isFinite(s0.x) ||
    !Number.isFinite(s0.y) ||
    !Number.isFinite(s1.x) ||
    !Number.isFinite(s1.y) ||
    !Number.isFinite(s2.x) ||
    !Number.isFinite(s2.y) ||
    !Number.isFinite(d0.x) ||
    !Number.isFinite(d0.y) ||
    !Number.isFinite(d1.x) ||
    !Number.isFinite(d1.y) ||
    !Number.isFinite(d2.x) ||
    !Number.isFinite(d2.y)
  ) {
    return null;
  }

  const du1 = s1.x - s0.x;
  const dv1 = s1.y - s0.y;
  const du2 = s2.x - s0.x;
  const dv2 = s2.y - s0.y;

  const det = du1 * dv2 - du2 * dv1;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return null;

  const dx1 = d1.x - d0.x;
  const dy1 = d1.y - d0.y;
  const dx2 = d2.x - d0.x;
  const dy2 = d2.y - d0.y;

  const a = (dx1 * dv2 - dx2 * dv1) / det;
  const c = (du1 * dx2 - du2 * dx1) / det;
  const e = d0.x - a * s0.x - c * s0.y;

  const b = (dy1 * dv2 - dy2 * dv1) / det;
  const d = (du1 * dy2 - du2 * dy1) / det;
  const f = d0.y - b * s0.x - d * s0.y;

  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    !Number.isFinite(c) ||
    !Number.isFinite(d) ||
    !Number.isFinite(e) ||
    !Number.isFinite(f)
  ) {
    return null;
  }

  return [a, b, c, d, e, f];
};

/**
 * Rotate a model-space `Vec3` into camera view space using the exact same yaw/pitch transform
 * as `rotateAndProject`.
 */
export const rotateVec3 = (point: Vec3, camera: Camera3D): Vec3 => {
  const yaw = toRad(clamp(camera.yawDeg, -85, 85));
  const pitch = toRad(clamp(camera.pitchDeg, -60, 60));

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const rx = point.x * cosY + point.z * sinY;
  const ry = point.y;
  const rz = -point.x * sinY + point.z * cosY;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  return {
    x: rx,
    y: ry * cosP - rz * sinP,
    z: ry * sinP + rz * cosP,
  };
};

/**
 * Project, cull, shade, and back-to-front depth-sort face triangles for Canvas2D painter rendering.
 */
export const projectTexturedMesh = (
  vertices: readonly Vec3[],
  triangles: readonly FaceTriangle[],
  camera: Camera3D,
  viewport: { width: number; height: number; padding?: number },
): ProjectedTriangle[] => {
  if (vertices.length === 0 || triangles.length === 0) return [];

  const projected = vertices.map((v) => rotateAndProject(v, camera, viewport));
  const rotated = vertices.map((v) => rotateVec3(v, camera));

  const out: ProjectedTriangle[] = [];
  for (const tri of triangles) {
    const p0 = projected[tri.a];
    const p1 = projected[tri.b];
    const p2 = projected[tri.c];
    const rv0 = rotated[tri.a];
    const rv1 = rotated[tri.b];
    const rv2 = rotated[tri.c];
    if (!p0 || !p1 || !p2 || !rv0 || !rv1 || !rv2) continue;

    const e1x = rv1.x - rv0.x;
    const e1y = rv1.y - rv0.y;
    const e1z = rv1.z - rv0.z;
    const e2x = rv2.x - rv0.x;
    const e2y = rv2.y - rv0.y;
    const e2z = rv2.z - rv0.z;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-9) continue;

    const facingCosine = nz / len;
    if (facingCosine <= -0.08) continue;

    const shade = clamp(0.72 + 0.28 * facingCosine, 0.62, 1.0);
    const depth = (p0.z + p1.z + p2.z) / 3;
    out.push({ tri, p0, p1, p2, depth, shade });
  }

  return out.sort((a, b) => a.depth - b.depth);
};
