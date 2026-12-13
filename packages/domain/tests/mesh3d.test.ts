import { describe, expect, it } from "vitest";
import {
  MESH_CONTOURS,
  PROPORTION_LINKS,
  fallbackMeshFromLandmarks,
  has3dPreview,
  landmarksTo3d,
  normalizeMesh3d,
  quantizeMesh3d,
  rotateAndProject,
} from "../src/geometry/mesh3d";
import {
  computeAffineTransform,
  projectTexturedMesh,
  rotateVec3,
  triangulateMesh2d,
  type UVPoint,
} from "../src/geometry/mesh3dTriangles";
import type { LandmarkSet } from "../src/landmarks/types";

const syntheticMesh = (count = 468): [number, number, number][] => {
  const out: [number, number, number][] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / 24) / 20;
    const col = (i % 24) / 24;
    const x = 0.25 + col * 0.5;
    const y = 0.15 + row * 0.7;
    // Nose bridge near center has more negative MediaPipe z (closer to camera).
    const dx = x - 0.5;
    const dy = y - 0.5;
    const z = -0.08 * Math.exp(-(dx * dx + dy * dy) / 0.04) + 0.02;
    out.push([x, y, z]);
  }
  return out;
};

const baseSet = (overrides: Partial<LandmarkSet> = {}): LandmarkSet => ({
  view: "front",
  points: {},
  customDefs: [],
  ...overrides,
});

describe("mesh3d quantization and availability", () => {
  it("quantizes up to 468 vertices to 4 decimal places", () => {
    const input = Array.from({ length: 478 }, (_, i) => ({
      x: 0.123456 + i * 0.0001,
      y: 0.654321,
      z: -0.045678,
    }));
    const quantized = quantizeMesh3d(input);
    expect(quantized).toHaveLength(468);
    expect(quantized[0]).toEqual([0.1235, 0.6543, -0.0457]);
  });

  it("keeps every contour vertex index inside 0..467", () => {
    expect(MESH_CONTOURS.length).toBeGreaterThanOrEqual(8);
    for (const contour of MESH_CONTOURS) {
      expect(contour.indices.length).toBeGreaterThanOrEqual(3);
      for (const idx of contour.indices) {
        expect(Number.isInteger(idx)).toBe(true);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(468);
      }
    }
    expect(PROPORTION_LINKS.length).toBeGreaterThanOrEqual(4);
  });

  it("detects 3D preview eligibility from dense mesh3d or 6+ landmarks with z", () => {
    expect(has3dPreview(null)).toBe(false);
    expect(has3dPreview(baseSet())).toBe(false);
    expect(has3dPreview(baseSet({ mesh3d: syntheticMesh(468) }))).toBe(true);

    const fiveWithZ = baseSet({
      points: Object.fromEntries(
        ["nasion", "pronasale", "subnasale", "menton", "stomion"].map((id, i) => [
          id,
          { x: 400, y: 200 + i * 40, z: -0.02, confidence: 0.9, source: "detected" as const },
        ]),
      ),
    });
    expect(has3dPreview(fiveWithZ)).toBe(false);

    const sixWithZ = baseSet({
      points: {
        ...fiveWithZ.points,
        glabella: { x: 400, y: 160, z: -0.03, confidence: 0.9, source: "detected" as const },
      },
    });
    expect(has3dPreview(sixWithZ)).toBe(true);
  });
});

describe("mesh3d normalization and landmark mapping", () => {
  it("handles empty meshes cleanly and centers bounds within [-1, 1]", () => {
    expect(normalizeMesh3d([])).toEqual([]);

    const cube: [number, number, number][] = [
      [0.2, 0.2, -0.2],
      [0.8, 0.8, 0.4],
    ];
    const norm = normalizeMesh3d(cube, 1);
    expect(norm).toHaveLength(2);
    expect(norm[0]!.x).toBeCloseTo(-1, 6);
    expect(norm[0]!.y).toBeCloseTo(-1, 6);
    expect(norm[0]!.z).toBeCloseTo(1, 6);
    expect(norm[1]!.x).toBeCloseTo(1, 6);
    expect(norm[1]!.y).toBeCloseTo(1, 6);
    expect(norm[1]!.z).toBeCloseTo(-1, 6);
  });

  it("aligns landmarks (including manual points without native z) into the normalized mesh frame", () => {
    const mesh3d = syntheticMesh(468);
    const set = baseSet({
      mesh3d,
      points: {
        "zygion.r": { x: 250, y: 500, z: 0.02, confidence: 0.9, source: "detected" },
        "zygion.l": { x: 750, y: 500, z: 0.02, confidence: 0.9, source: "detected" },
        pronasale: { x: 500, y: 500, z: -0.06, confidence: 0.9, source: "detected" },
        "custom.brow": { x: 500, y: 400, confidence: 1, source: "manual" },
      },
    });

    const mapped = landmarksTo3d(set, { width: 1000, height: 1000, labelFor: (id) => `L:${id}` });
    const byId = Object.fromEntries(mapped.map((m) => [m.id, m]));

    expect(byId.pronasale!.label).toBe("L:pronasale");
    expect(byId["zygion.r"]!.point.x).toBeLessThan(byId["zygion.l"]!.point.x);
    expect(byId.pronasale!.point.z).toBeGreaterThan(byId["zygion.r"]!.point.z);
    expect(Number.isFinite(byId["custom.brow"]!.point.z)).toBe(true);
    expect(byId["custom.brow"]!.source).toBe("manual");
  });

  it("extracts fallback 3D vertices when dense mesh3d is missing", () => {
    const set = baseSet({
      points: {
        "zygion.r": { x: 300, y: 500, z: 0.02, confidence: 0.9, source: "detected" },
        "zygion.l": { x: 700, y: 500, z: 0.02, confidence: 0.9, source: "detected" },
        nasion: { x: 500, y: 380, z: -0.03, confidence: 0.9, source: "detected" },
        pronasale: { x: 500, y: 500, z: -0.07, confidence: 0.9, source: "detected" },
        subnasale: { x: 500, y: 560, z: -0.03, confidence: 0.9, source: "detected" },
        menton: { x: 500, y: 760, z: -0.01, confidence: 0.9, source: "detected" },
      },
    });
    const fallback = fallbackMeshFromLandmarks(set, { width: 1000, height: 1000 });
    expect(fallback).toHaveLength(6);
    for (const v of fallback) {
      expect(v.x).toBeGreaterThanOrEqual(-1.0001);
      expect(v.x).toBeLessThanOrEqual(1.0001);
      expect(v.y).toBeGreaterThanOrEqual(-1.0001);
      expect(v.y).toBeLessThanOrEqual(1.0001);
    }
  });
});

describe("rotateAndProject", () => {
  const nose = { x: 0, y: 0, z: 0.6 };
  const rightCheek = { x: -0.5, y: 0, z: 0 };
  const leftCheek = { x: 0.5, y: 0, z: 0 };
  const ear = { x: 0.8, y: 0, z: -0.4 };
  const forehead = { x: 0, y: -0.7, z: 0.1 };
  const chin = { x: 0, y: 0.7, z: 0.1 };

  it("preserves left/right ordering and places nose closer than ears", () => {
    const pRight = rotateAndProject(rightCheek, { yawDeg: 0, pitchDeg: 0, zoom: 1 });
    const pLeft = rotateAndProject(leftCheek, { yawDeg: 0, pitchDeg: 0, zoom: 1 });
    const pNose = rotateAndProject(nose, { yawDeg: 0, pitchDeg: 0, zoom: 1 });
    const pEar = rotateAndProject(ear, { yawDeg: 0, pitchDeg: 0, zoom: 1 });

    expect(pRight.x).toBeLessThan(pLeft.x);
    expect(pNose.z).toBeGreaterThan(pEar.z);
    expect(pNose.scale).toBeGreaterThan(pEar.scale);
  });

  it("shifts nose horizontally according to yaw sign", () => {
    const turnRight = rotateAndProject(nose, { yawDeg: 35, pitchDeg: 0, zoom: 1 });
    const turnLeft = rotateAndProject(nose, { yawDeg: -35, pitchDeg: 0, zoom: 1 });

    expect(turnRight.x).toBeGreaterThan(0);
    expect(turnLeft.x).toBeLessThan(0);
    expect(turnRight.x).toBeCloseTo(-turnLeft.x, 6);
  });

  it("tilts forehead and chin depth accurately under pitch", () => {
    const tiltUp = rotateAndProject(chin, { yawDeg: 0, pitchDeg: 25, zoom: 1 });
    const foreheadUp = rotateAndProject(forehead, { yawDeg: 0, pitchDeg: 25, zoom: 1 });
    expect(tiltUp.z).toBeGreaterThan(foreheadUp.z);

    const foreheadDown = rotateAndProject(forehead, { yawDeg: 0, pitchDeg: -25, zoom: 1 });
    const chinDown = rotateAndProject(chin, { yawDeg: 0, pitchDeg: -25, zoom: 1 });
    expect(foreheadDown.z).toBeGreaterThan(chinDown.z);
  });

  it("scales projected screen offsets proportionally with zoom", () => {
    const pt = { x: 0.4, y: -0.25, z: 0.1 };
    const base = rotateAndProject(pt, { yawDeg: 10, pitchDeg: -5, zoom: 1 });
    const zoomed = rotateAndProject(pt, { yawDeg: 10, pitchDeg: -5, zoom: 1.6 });

    expect(zoomed.x).toBeCloseTo(base.x * 1.6, 6);
    expect(zoomed.y).toBeCloseTo(base.y * 1.6, 6);
    expect(zoomed.z).toBeCloseTo(base.z, 6);
  });
});

describe("mesh3dTriangles triangulation, affine UV solve, and painter projection", () => {
  it("triangulates deterministically, skips non-finite points, and prunes stretched perimeter bridges", () => {
    expect(triangulateMesh2d([])).toEqual([]);
    expect(
      triangulateMesh2d([
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ]),
    ).toEqual([]);
    expect(
      triangulateMesh2d([
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5 },
        { x: 1, y: 1 },
      ]),
    ).toEqual([]);

    const uvs: UVPoint[] = [
      ...syntheticMesh(468).map(([x, y]) => ({ x, y })),
      { x: Number.NaN, y: 0.5 },
      { x: 0.5, y: Number.POSITIVE_INFINITY },
    ];
    const trisA = triangulateMesh2d(uvs);
    const trisB = triangulateMesh2d(uvs);
    expect(trisA).toEqual(trisB);
    expect(trisA.length).toBeGreaterThan(800);

    const seenKeys = new Set<string>();
    for (const t of trisA) {
      expect(t.a).toBeLessThan(468);
      expect(t.b).toBeLessThan(468);
      expect(t.c).toBeLessThan(468);
      expect(t.a).toBeLessThan(t.b);
      expect(t.a).toBeLessThan(t.c);
      const key = `${t.a},${t.b},${t.c}`;
      expect(seenKeys.has(key)).toBe(false);
      seenKeys.add(key);

      const p0 = uvs[t.a]!;
      const p1 = uvs[t.b]!;
      const p2 = uvs[t.c]!;
      const det = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
      expect(det).toBeGreaterThan(0);
    }

    // Concave silhouette with empty jaw-to-ear notch: stretched bridging edges get pruned.
    const concave: UVPoint[] = [];
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 10; c++) {
        if (r >= 6 && (c <= 2 || c >= 7)) continue;
        concave.push({ x: 0.2 + c * 0.06, y: 0.2 + r * 0.06 });
      }
    }
    const unpruned = triangulateMesh2d(concave, { maxEdgeRatio: Infinity });
    const pruned = triangulateMesh2d(concave);
    expect(pruned.length).toBeLessThan(unpruned.length);
    for (const t of pruned) {
      const e0 = Math.hypot(concave[t.b]!.x - concave[t.a]!.x, concave[t.b]!.y - concave[t.a]!.y);
      const e1 = Math.hypot(concave[t.c]!.x - concave[t.b]!.x, concave[t.c]!.y - concave[t.b]!.y);
      const e2 = Math.hypot(concave[t.a]!.x - concave[t.c]!.x, concave[t.a]!.y - concave[t.c]!.y);
      expect(Math.max(e0, e1, e2)).toBeLessThanOrEqual(0.2);
    }
  });

  it("recovers exact affine corners and rejects degenerate source triangles", () => {
    const src: [UVPoint, UVPoint, UVPoint] = [
      { x: 120, y: 80 },
      { x: 260, y: 110 },
      { x: 160, y: 240 },
    ];
    const dst: [UVPoint, UVPoint, UVPoint] = [
      { x: 45, y: 90 },
      { x: 210, y: 150 },
      { x: 95, y: 310 },
    ];
    const m = computeAffineTransform(src, dst);
    expect(m).not.toBeNull();
    const [a, b, c, d, e, f] = m!;
    for (let i = 0; i < 3; i++) {
      const x = a * src[i]!.x + c * src[i]!.y + e;
      const y = b * src[i]!.x + d * src[i]!.y + f;
      expect(x).toBeCloseTo(dst[i]!.x, 6);
      expect(y).toBeCloseTo(dst[i]!.y, 6);
    }

    const collinear: [UVPoint, UVPoint, UVPoint] = [
      { x: 10, y: 10 },
      { x: 20, y: 20 },
      { x: 30, y: 30 },
    ];
    expect(computeAffineTransform(collinear, dst)).toBeNull();
    expect(computeAffineTransform([{ x: Number.NaN, y: 0 }, src[1], src[2]], dst)).toBeNull();
  });

  it("projects triangles back-to-front, preserves front faces, and culls steep back-facing facets", () => {
    const raw = syntheticMesh(468);
    const tris = triangulateMesh2d(raw.map(([x, y]) => ({ x, y })));
    const verts = normalizeMesh3d(raw, 1);
    const viewport = { width: 420, height: 420, padding: 0.36 };

    const frontProjected = projectTexturedMesh(verts, tris, { yawDeg: 0, pitchDeg: 0, zoom: 1 }, viewport);
    expect(frontProjected.length).toBe(tris.length);

    for (let i = 0; i < frontProjected.length; i++) {
      const item = frontProjected[i]!;
      expect(item.shade).toBeGreaterThanOrEqual(0.62);
      expect(item.shade).toBeLessThanOrEqual(1);
      if (i > 0) {
        expect(item.depth).toBeGreaterThanOrEqual(frontProjected[i - 1]!.depth);
      }
    }

    // Separate front vs deep-side triangles to verify back-to-front painter sorting and culling.
    const pairVerts = [
      // Back triangle at z = -0.5
      { x: -0.3, y: -0.3, z: -0.5 },
      { x: 0.3, y: -0.3, z: -0.5 },
      { x: 0, y: 0.3, z: -0.5 },
      // Front triangle at z = +0.5
      { x: -0.2, y: -0.2, z: 0.5 },
      { x: 0.2, y: -0.2, z: 0.5 },
      { x: 0, y: 0.2, z: 0.5 },
    ];
    const pairTris = [
      { a: 3, b: 4, c: 5 },
      { a: 0, b: 1, c: 2 },
    ];
    const sorted = projectTexturedMesh(pairVerts, pairTris, { yawDeg: 0, pitchDeg: 0, zoom: 1 }, viewport);
    expect(sorted).toHaveLength(2);
    expect(sorted[0]!.tri).toEqual({ a: 0, b: 1, c: 2 });
    expect(sorted[1]!.tri).toEqual({ a: 3, b: 4, c: 5 });
    expect(sorted[0]!.depth).toBeLessThan(sorted[1]!.depth);

    // Steep left-cheek triangle slopes back in -Z as x grows; turning yaw=+80deg faces it away from +Z.
    const cheekVerts = [
      { x: 0.2, y: -0.2, z: 0.4 },
      { x: 0.6, y: -0.2, z: -0.4 },
      { x: 0.2, y: 0.2, z: 0.4 },
    ];
    const cheekTri = [{ a: 0, b: 1, c: 2 }];
    expect(projectTexturedMesh(cheekVerts, cheekTri, { yawDeg: 0, pitchDeg: 0, zoom: 1 }, viewport)).toHaveLength(1);
    expect(projectTexturedMesh(cheekVerts, cheekTri, { yawDeg: 80, pitchDeg: 0, zoom: 1 }, viewport)).toHaveLength(0);

    const rot = rotateVec3({ x: 0, y: 0, z: 0.6 }, { yawDeg: 30, pitchDeg: 10, zoom: 1 });
    const proj = rotateAndProject({ x: 0, y: 0, z: 0.6 }, { yawDeg: 30, pitchDeg: 10, zoom: 1 });
    expect(rot.z).toBeCloseTo(proj.z, 6);
  });
});
