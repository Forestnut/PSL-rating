import { describe, expect, it } from "vitest";
import {
  CANONICAL_FACE_TRIANGLE_OBJECTS,
  CANONICAL_FACE_TRIANGLES,
  CANONICAL_MIDLINE_INDICES,
  CANONICAL_SYMMETRY_MIRROR,
  CANONICAL_SYMMETRY_PAIRS,
  CANONICAL_VERTEX_COUNT,
  computeCanonicalVertexNormals,
  computeMesh3dSymmetryHeatmap,
} from "../src/geometry/mesh3dTopology";
import type { Vec3 } from "../src/geometry/mesh3d";

const buildSymmetricHeadVertices = (): Vec3[] => {
  const verts: Vec3[] = Array.from({ length: CANONICAL_VERTEX_COUNT }, () => ({ x: 0, y: 0, z: 0 }));

  // Place midline vertices along X = 0.
  for (let idx = 0; idx < CANONICAL_MIDLINE_INDICES.length; idx++) {
    const vIdx = CANONICAL_MIDLINE_INDICES[idx]!;
    const t = idx / Math.max(1, CANONICAL_MIDLINE_INDICES.length - 1);
    verts[vIdx] = { x: 0, y: -0.8 + t * 1.6, z: 0.45 * Math.sin(t * Math.PI) };
  }
  verts[10] = { x: 0, y: -0.85, z: 0.1 };
  verts[152] = { x: 0, y: 0.85, z: 0.1 };

  // Place mirrored pairs symmetrically across the X = 0 plane.
  for (let idx = 0; idx < CANONICAL_SYMMETRY_PAIRS.length; idx++) {
    const [rIdx, lIdx] = CANONICAL_SYMMETRY_PAIRS[idx]!;
    const t = idx / CANONICAL_SYMMETRY_PAIRS.length;
    const x = 0.08 + ((idx % 11) / 10) * 0.55;
    const y = -0.7 + t * 1.4;
    const z = 0.35 - 0.3 * (x / 0.63);
    verts[rIdx] = { x: -x, y, z };
    verts[lIdx] = { x, y, z };
  }
  verts[234] = { x: -0.6, y: 0, z: 0 };
  verts[454] = { x: 0.6, y: 0, z: 0 };
  return verts;
};

const rotateAndTranslate = (verts: readonly Vec3[]): Vec3[] => {
  const yaw = 0.42;
  const pitch = -0.25;
  return verts.map((v) => {
    const rx = v.x * Math.cos(yaw) + v.z * Math.sin(yaw);
    const ry = v.y;
    const rz = -v.x * Math.sin(yaw) + v.z * Math.cos(yaw);
    return {
      x: rx + 3.1,
      y: ry * Math.cos(pitch) - rz * Math.sin(pitch) - 1.4,
      z: ry * Math.sin(pitch) + rz * Math.cos(pitch) + 2.7,
    };
  });
};

describe("canonical FaceMesh topology", () => {
  it("contains 852 unique, non-degenerate, oriented manifold triangles covering all 468 vertices", () => {
    expect(CANONICAL_FACE_TRIANGLES.length).toBe(852);
    expect(CANONICAL_FACE_TRIANGLE_OBJECTS.length).toBe(852);

    const seenTris = new Set<string>();
    const covered = new Set<number>();
    const undirected = new Map<string, [number, number][]>();

    for (const [a, b, c] of CANONICAL_FACE_TRIANGLES) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(CANONICAL_VERTEX_COUNT);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(CANONICAL_VERTEX_COUNT);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThan(CANONICAL_VERTEX_COUNT);
      expect(a).not.toBe(b);
      expect(b).not.toBe(c);
      expect(c).not.toBe(a);
      expect(a).toBeLessThan(b);
      expect(a).toBeLessThan(c);

      const key = `${a},${b},${c}`;
      expect(seenTris.has(key)).toBe(false);
      seenTris.add(key);

      covered.add(a);
      covered.add(b);
      covered.add(c);

      for (const [u, v] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        const ek = u < v ? `${u}:${v}` : `${v}:${u}`;
        const list = undirected.get(ek) ?? [];
        list.push([u, v]);
        undirected.set(ek, list);
      }
    }

    expect(covered.size).toBe(CANONICAL_VERTEX_COUNT);

    let boundary = 0;
    let interiorOpposite = 0;
    for (const edges of undirected.values()) {
      if (edges.length === 1) {
        boundary++;
      } else if (edges.length === 2) {
        expect(edges[0]![0]).toBe(edges[1]![1]);
        expect(edges[0]![1]).toBe(edges[1]![0]);
        interiorOpposite++;
      } else {
        throw new Error(`Non-manifold edge shared by ${edges.length} triangles`);
      }
    }
    expect(boundary).toBe(88);
    expect(interiorOpposite).toBe(1234);
  });

  it("defines an exact 468-vertex mirror involution matching canonical anatomical pairs", () => {
    expect(CANONICAL_SYMMETRY_MIRROR.length).toBe(CANONICAL_VERTEX_COUNT);
    expect(CANONICAL_MIDLINE_INDICES.length).toBe(28);
    expect(CANONICAL_SYMMETRY_PAIRS.length).toBe(220);

    for (let i = 0; i < CANONICAL_VERTEX_COUNT; i++) {
      const m = CANONICAL_SYMMETRY_MIRROR[i]!;
      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThan(CANONICAL_VERTEX_COUNT);
      expect(CANONICAL_SYMMETRY_MIRROR[m]).toBe(i);
    }

    for (const [right, left] of [
      [107, 336], // brow.medial
      [133, 362], // endocanthion
      [33, 263], // exocanthion
      [61, 291], // chelion
      [234, 454], // zygion
      [172, 397], // gonion
      [246, 466], // outer upper eyelid corner
    ] as const) {
      expect(CANONICAL_SYMMETRY_MIRROR[right]).toBe(left);
      expect(CANONICAL_SYMMETRY_MIRROR[left]).toBe(right);
    }
  });

  it("computes outward +Z vertex normals on front-facing geometry", () => {
    const verts = buildSymmetricHeadVertices();
    // Override glabella (9), right medial brow (107), and forehead (108) on a clean front-facing plane.
    verts[9] = { x: 0, y: -0.5, z: 0.2 };
    verts[107] = { x: -0.2, y: -0.5, z: 0.2 };
    verts[108] = { x: -0.1, y: -0.6, z: 0.2 };
    const normals = computeCanonicalVertexNormals(verts, [[9, 107, 108]]);
    for (const idx of [9, 107, 108]) {
      expect(normals[idx]!.z).toBeCloseTo(1, 5);
      expect(Math.hypot(normals[idx]!.x, normals[idx]!.y, normals[idx]!.z)).toBeCloseTo(1, 5);
    }
  });

  it("computes a rotation-invariant 3D symmetry heatmap and localizes unilateral asymmetry", () => {
    const symmetric = buildSymmetricHeadVertices();
    const clean = computeMesh3dSymmetryHeatmap(symmetric);
    expect(clean.perVertexDeviation.length).toBe(CANONICAL_VERTEX_COUNT);
    expect(clean.maxAsymmetry).toBeCloseTo(0, 6);
    expect(clean.meanAsymmetry).toBeCloseTo(0, 6);

    const rigidMoved = computeMesh3dSymmetryHeatmap(rotateAndTranslate(symmetric));
    expect(rigidMoved.maxAsymmetry).toBeCloseTo(0, 5);

    const perturbed = symmetric.map((v) => ({ ...v }));
    perturbed[61] = { x: perturbed[61]!.x - 0.08, y: perturbed[61]!.y, z: perturbed[61]!.z };
    const asym = computeMesh3dSymmetryHeatmap(perturbed);
    expect(asym.perVertexDeviation[61]).toBeGreaterThan(0.8);
    expect(asym.perVertexDeviation[291]).toBeGreaterThan(0.8);
    expect(asym.perVertexDeviation[10]).toBeLessThan(0.05);
    expect(asym.maxAsymmetry).toBeGreaterThan(0.05);
  });

  it("returns an empty heatmap safely when fewer than 468 vertices are provided", () => {
    const empty = computeMesh3dSymmetryHeatmap([{ x: 0, y: 0, z: 0 }]);
    expect(empty.perVertexDeviation).toEqual([]);
    expect(empty.perVertexRawDistance).toEqual([]);
    expect(empty.meanAsymmetry).toBe(0);
    expect(empty.maxAsymmetry).toBe(0);
  });
});
