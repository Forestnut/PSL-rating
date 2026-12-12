import { describe, expect, it } from "vitest";
import type { PixelStats } from "@facelab/domain/analysis/quality";
import {
  AUTO_CAPTURE_STABLE_FRAMES,
  evaluateGuidedFrame,
  faceBoxFromPoints,
  nextStableCount,
} from "../src/lib/guidedCapture";

const GOOD_STATS: PixelStats = {
  laplacianVariance: 180,
  meanLuma: 128,
  clippedHighlights: 0.01,
  clippedShadows: 0.01,
  contrast: 52,
  width: 256,
  height: 256,
};

const GOOD_BOX = {
  width: 0.4,
  height: 0.55,
  area: 0.22,
  centerX: 0.5,
  centerY: 0.48,
  clipped: false,
};

describe("guidedCapture", () => {
  it("computes normalised face bounds from points", () => {
    const box = faceBoxFromPoints(
      [
        { x: 200, y: 100 },
        { x: 600, y: 100 },
        { x: 600, y: 700 },
        { x: 200, y: 700 },
      ],
      1000,
      1000,
    );
    expect(box).not.toBeNull();
    expect(box!.width).toBeCloseTo(0.4);
    expect(box!.height).toBeCloseTo(0.6);
    expect(box!.area).toBeCloseTo(0.24);
    expect(box!.centerX).toBeCloseTo(0.4);
    expect(box!.centerY).toBeCloseTo(0.4);
    expect(box!.clipped).toBe(false);
  });

  it("marks ideal front frame as ready", () => {
    const res = evaluateGuidedFrame({
      mode: "front",
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: 2, pitch: -3, roll: 1 },
      stats: GOOD_STATS,
    });
    expect(res.ready).toBe(true);
    expect(Object.values(res.checks).every((c) => c.ok)).toBe(true);
  });

  it("prioritises multiple faces, missing face, lighting, sharpness, framing, and pose", () => {
    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 2,
        box: GOOD_BOX,
        pose: { yaw: 0, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/Only one person/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 0,
        box: null,
        pose: null,
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/Place your face/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 0, pitch: 0, roll: 0 },
        stats: { ...GOOD_STATS, meanLuma: 30 },
      }).prompt,
    ).toMatch(/brighter/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 0, pitch: 0, roll: 0 },
        stats: { ...GOOD_STATS, laplacianVariance: 5 },
      }).prompt,
    ).toMatch(/blurry/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: { ...GOOD_BOX, area: 0.03 },
        pose: { yaw: 0, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/closer/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: { ...GOOD_BOX, clipped: true },
        pose: { yaw: 0, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/Step back/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: { ...GOOD_BOX, centerX: 0.15 },
        pose: { yaw: 0, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/Center/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 18, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/straight/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 0, pitch: 16, roll: 0 },
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/Lower your chin/);

    expect(
      evaluateGuidedFrame({
        mode: "front",
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 0, pitch: 0, roll: 12 },
        stats: GOOD_STATS,
      }).prompt,
    ).toMatch(/level/);
  });

  it("handles side mode honestly without frontal face detector claims", () => {
    const side = evaluateGuidedFrame({
      mode: "side",
      faceCount: 0,
      box: null,
      pose: null,
      stats: GOOD_STATS,
    });
    expect(side.ready).toBe(true);
    expect(side.checks.face.label).toMatch(/manual/i);
    expect(side.prompt).toMatch(/90° sideways/);
  });

  it("increments and resets stability counter cleanly", () => {
    let n = 0;
    n = nextStableCount(n, true);
    expect(n).toBe(1);
    n = nextStableCount(n, false);
    expect(n).toBe(0);
    for (let i = 0; i < 5; i++) n = nextStableCount(n, true);
    expect(n).toBe(AUTO_CAPTURE_STABLE_FRAMES);
  });
});
