import { describe, expect, it } from "vitest";
import { assessDetectionQuality, largestFaceIndex, meshBox } from "../src/lib/detectionQuality";

const box = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y1 },
];

describe("detectionQuality", () => {
  it("measures the box and picks the largest face", () => {
    expect(meshBox(box(0.2, 0.2, 0.6, 0.8)).area).toBeCloseTo(0.24);
    expect(largestFaceIndex([box(0.1, 0.1, 0.2, 0.2), box(0.3, 0.2, 0.7, 0.8)])).toBe(1);
    expect(largestFaceIndex([])).toBe(-1);
  });

  const base = { faceCount: 1, imageWidth: 1000, imageHeight: 1000, pose: { yaw: 0, pitch: 0 } };

  it("is silent for a good photo", () => {
    expect(assessDetectionQuality({ ...base, mesh: box(0.25, 0.15, 0.75, 0.85) })).toEqual([]);
  });

  it("flags multiple faces, small, clipped and turned faces", () => {
    expect(assessDetectionQuality({ ...base, faceCount: 2, mesh: box(0.25, 0.15, 0.75, 0.85) })[0]).toMatch(/2 faces/);
    expect(assessDetectionQuality({ ...base, mesh: box(0.4, 0.4, 0.5, 0.5) }).join(" ")).toMatch(/small/);
    expect(assessDetectionQuality({ ...base, mesh: box(0, 0.1, 0.6, 0.8) }).join(" ")).toMatch(/edge/);
    expect(
      assessDetectionQuality({ ...base, pose: { yaw: 40, pitch: 30 }, mesh: box(0.25, 0.15, 0.75, 0.85) }),
    ).toHaveLength(2);
  });
});
