import { describe, expect, it } from "vitest";
import { stabilizeLandmarkFrames, type LandmarkFrameInput } from "../src/landmarks/stabilize";
import type { LandmarkPoint } from "../src/landmarks/types";

const pt = (x: number, y: number, z = 0, confidence = 0.95): LandmarkPoint => ({
  x,
  y,
  z,
  confidence,
  source: "detected",
});

const basePoints: Record<string, LandmarkPoint> = {
  "zygion.r": pt(100, 200, 0),
  "zygion.l": pt(300, 200, 0),
  "exocanthion.r": pt(145, 165, -4),
  "endocanthion.r": pt(178, 165, -5),
  "endocanthion.l": pt(222, 165, -5),
  "exocanthion.l": pt(255, 165, -4),
  "pupil.r": pt(161, 165, -4),
  "pupil.l": pt(239, 165, -4),
  glabella: pt(200, 140, -10),
  nasion: pt(200, 162, -9),
  subnasale: pt(200, 225, -14),
  "alare.r": pt(180, 222, -8),
  "alare.l": pt(220, 222, -8),
  menton: pt(200, 315, -2),
};

const transformPoints = (
  points: Readonly<Record<string, LandmarkPoint>>,
  dx: number,
  dy: number,
  scale: number,
  deg: number,
): Record<string, LandmarkPoint> => {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return Object.fromEntries(
    Object.entries(points).map(([id, p]) => {
      const rx = (p.x - 200) * scale;
      const ry = (p.y - 200) * scale;
      return [id, pt(200 + dx + rx * c - ry * s, 200 + dy + rx * s + ry * c, (p.z ?? 0) * scale, p.confidence)];
    }),
  );
};

const makeMesh = (shift = 0): [number, number, number][] =>
  Array.from({ length: 468 }, (_, i) => [
    0.2 + (i % 20) * 0.03 + shift,
    0.2 + Math.floor(i / 20) * 0.025,
    -0.05 + (i % 5) * 0.01,
  ]);

describe("stabilizeLandmarkFrames", () => {
  it("handles empty and single-frame sequences gracefully", () => {
    const empty = stabilizeLandmarkFrames([]);
    expect(empty.usedFrameCount).toBe(0);
    expect(empty.referenceFrameIndex).toBe(-1);
    expect(empty.points).toEqual({});
    expect(empty.stabilityScore).toBe(0);

    const single = stabilizeLandmarkFrames([{ points: basePoints, pose: { yaw: 1, pitch: 0, roll: 0 } }]);
    expect(single.usedFrameCount).toBe(1);
    expect(single.referenceFrameIndex).toBe(0);
    expect(single.jitterPx).toBe(0);
    expect(single.stabilityScore).toBe(1);
    expect(single.points["nasion"]).toEqual(basePoints["nasion"]);
  });

  it("recovers exact coordinates across translated, scaled, and rotated frames", () => {
    const frames: LandmarkFrameInput[] = [
      { points: basePoints, pose: { yaw: 0, pitch: 0, roll: 0 }, qualityScore: 95 },
      { points: transformPoints(basePoints, 24, -15, 1.18, 9), pose: { yaw: 1, pitch: 0, roll: 2 } },
      { points: transformPoints(basePoints, -18, 20, 0.85, -7), pose: { yaw: -1, pitch: 1, roll: -1 } },
      { points: transformPoints(basePoints, 10, 12, 1.07, 4), pose: { yaw: 0, pitch: -1, roll: 1 } },
    ];
    const result = stabilizeLandmarkFrames(frames);
    expect(result.usedFrameCount).toBe(4);
    expect(result.rejectedFrameIndices).toEqual([]);
    expect(result.jitterPx).toBeLessThan(0.01);
    expect(result.stabilityScore).toBeGreaterThan(0.99);
    for (const [id, p] of Object.entries(basePoints)) {
      expect(result.points[id]!.x).toBeCloseTo(p.x, 3);
      expect(result.points[id]!.y).toBeCloseTo(p.y, 3);
    }
  });

  it("reduces noise jitter while rejecting blink, pose-drift, and landmark outlier frames", () => {
    const noisy = (offset: number): Record<string, LandmarkPoint> =>
      Object.fromEntries(
        Object.entries(basePoints).map(([id, p], i) => [
          id,
          pt(p.x + ((i % 2 === 0 ? 1 : -1) * offset) / 2, p.y + (i % 3 === 0 ? offset : -offset) * 0.3, p.z),
        ]),
      );

    const warpedPoints = {
      ...basePoints,
      menton: pt(basePoints["menton"]!.x + 48, basePoints["menton"]!.y + 42),
      "zygion.l": pt(basePoints["zygion.l"]!.x - 36, basePoints["zygion.l"]!.y + 18),
    };

    const frames: LandmarkFrameInput[] = [
      { points: noisy(1.5), pose: { yaw: 0, pitch: 0, roll: 0 }, blendshapes: { eyeBlinkLeft: 0.05 } },
      { points: noisy(-1.2), pose: { yaw: 1, pitch: -1, roll: 0 }, blendshapes: { eyeBlinkLeft: 0.04 } },
      { points: noisy(0.4), pose: { yaw: 0, pitch: 0, roll: 1 }, blendshapes: { eyeBlinkLeft: 0.03 } },
      { points: noisy(-0.3), pose: { yaw: -1, pitch: 1, roll: 0 }, blendshapes: { eyeBlinkLeft: 0.04 } },
      { points: basePoints, pose: { yaw: 0, pitch: 0, roll: 0 }, blendshapes: { eyeBlinkLeft: 0.92 } }, // blink
      { points: basePoints, pose: { yaw: 34, pitch: 2, roll: 0 }, blendshapes: { eyeBlinkLeft: 0.02 } }, // pose drift
      { points: warpedPoints, pose: { yaw: 0, pitch: 0, roll: 0 }, blendshapes: { eyeBlinkLeft: 0.02 } }, // alignment outlier
    ];

    const result = stabilizeLandmarkFrames(frames);
    expect(result.rejectedFrameIndices).toEqual([4, 5, 6]);
    expect(result.usedFrameCount).toBe(4);
    expect(result.points["nasion"]!.x).toBeCloseTo(basePoints["nasion"]!.x, 0);
    expect(result.points["nasion"]!.y).toBeCloseTo(basePoints["nasion"]!.y, 0);
    expect(result.blendshapes?.eyeBlinkLeft).toBeLessThan(0.1);
  });

  it("stabilizes 468-vertex mesh3d arrays across kept frames", () => {
    const frames: LandmarkFrameInput[] = [
      { points: basePoints, mesh3d: makeMesh(0), pose: { yaw: 0, pitch: 0, roll: 0 } },
      { points: basePoints, mesh3d: makeMesh(0.05), pose: { yaw: 1, pitch: 0, roll: 0 } },
      { points: basePoints, mesh3d: makeMesh(-0.04), pose: { yaw: -1, pitch: 0, roll: 0 } },
      { points: basePoints, mesh3d: makeMesh(0.02), pose: { yaw: 0, pitch: 1, roll: 0 } },
    ];
    const result = stabilizeLandmarkFrames(frames);
    expect(result.mesh3d).toBeDefined();
    expect(result.mesh3d!.length).toBe(468);
    expect(result.mesh3d![0]![0]).toBeCloseTo(0.2, 3);
  });
});
