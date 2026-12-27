import { describe, expect, it } from "vitest";
import { parseMeshModel, parsePly } from "../src/components/results/meshModelLoader";
import { computeMeshGeometryMetrics } from "../src/lib/meshGeometryMetrics";
import { buildSampleHeadPly } from "../src/lib/meshSandbox";

function makeAsciiPly(verts: readonly [number, number, number][]): ArrayBuffer {
  const lines = [
    "ply",
    "format ascii 1.0",
    `element vertex ${verts.length}`,
    "property float x",
    "property float y",
    "property float z",
    "end_header",
    ...verts.map(([x, y, z]) => `${x} ${y} ${z}`),
  ];
  return new TextEncoder().encode(lines.join("\n")).buffer;
}

describe("computeMeshGeometryMetrics", () => {
  it("computes exact W/H, D/W, D/H proportions and ~100% symmetry for symmetric meshes", () => {
    const sampleModel = parseMeshModel(buildSampleHeadPly({ withColors: true }), "ply");
    const sampleMetrics = computeMeshGeometryMetrics(sampleModel);
    expect(sampleMetrics.whRatio).not.toBeNull();
    expect(sampleMetrics.dwRatio).not.toBeNull();
    expect(sampleMetrics.dhRatio).not.toBeNull();
    expect(sampleMetrics.symmetryIndex).toBeGreaterThanOrEqual(98);
    expect(sampleMetrics.meanMirrorDeviationPct).toBeLessThan(0.5);
    expect(sampleMetrics.evaluatedVertices).toBe(sampleModel.vertexCount);

    // Exact box vertices: X span = 2, Y span = 4, Z span = 1
    const box = parsePly(
      makeAsciiPly([
        [-1, -2, -0.5],
        [1, -2, -0.5],
        [-1, 2, -0.5],
        [1, 2, -0.5],
        [-1, -2, 0.5],
        [1, -2, 0.5],
        [-1, 2, 0.5],
        [1, 2, 0.5],
      ]),
    );
    const boxMetrics = computeMeshGeometryMetrics(box);
    expect(boxMetrics.whRatio).toBeCloseTo(0.5, 3);
    expect(boxMetrics.dwRatio).toBeCloseTo(0.5, 3);
    expect(boxMetrics.dhRatio).toBeCloseTo(0.25, 3);
    expect(boxMetrics.symmetryIndex).toBe(100);
  });

  it("decreases symmetry index monotonically when vertices are asymmetrically perturbed", () => {
    const base: [number, number, number][] = [
      [-1, -1, 0],
      [1, -1, 0],
      [-1, 0, 0.4],
      [1, 0, 0.4],
      [-1, 1, 0],
      [1, 1, 0],
      [0, 0, 0.8],
      [0, 1, 0.1],
    ];
    const mild = base.map((v, i): [number, number, number] => (i === 1 ? [v[0] + 0.18, v[1], v[2] + 0.12] : v));
    const strong = base.map((v, i): [number, number, number] => (i === 1 ? [v[0] + 0.65, v[1] + 0.35, v[2] + 0.5] : v));

    const mBase = computeMeshGeometryMetrics(parsePly(makeAsciiPly(base)));
    const mMild = computeMeshGeometryMetrics(parsePly(makeAsciiPly(mild)));
    const mStrong = computeMeshGeometryMetrics(parsePly(makeAsciiPly(strong)));

    expect(mBase.symmetryIndex!).toBeGreaterThan(mMild.symmetryIndex!);
    expect(mMild.symmetryIndex!).toBeGreaterThan(mStrong.symmetryIndex!);
  });

  it("is strictly invariant to uniform world scaling", () => {
    const base: [number, number, number][] = [
      [-1, -2, 0],
      [1, -2, 0],
      [-1, 2, 0.5],
      [1.25, 2, 0.5],
      [0, 0, 1],
    ];
    const scaled = base.map(([x, y, z]): [number, number, number] => [x * 100, y * 100, z * 100]);
    const m1 = computeMeshGeometryMetrics(parsePly(makeAsciiPly(base)));
    const m2 = computeMeshGeometryMetrics(parsePly(makeAsciiPly(scaled)));
    expect(m1.whRatio).toBe(m2.whRatio);
    expect(m1.dwRatio).toBe(m2.dwRatio);
    expect(m1.dhRatio).toBe(m2.dhRatio);
    expect(m1.symmetryIndex).toBe(m2.symmetryIndex);
  });

  it("returns safe null ratios without NaN on flat or degenerate geometry", () => {
    const flat = parsePly(
      makeAsciiPly([
        [0, 0, 0],
        [1, 0, 0],
      ]),
    );
    const metrics = computeMeshGeometryMetrics(flat);
    expect(metrics.whRatio).toBeNull();
    expect(metrics.dwRatio).toBe(0);
    expect(metrics.dhRatio).toBeNull();
    expect(Number.isNaN(metrics.symmetryIndex ?? 0)).toBe(false);
  });
});
