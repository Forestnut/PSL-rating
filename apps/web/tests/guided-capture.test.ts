import { describe, expect, it } from "vitest";
import type { PixelStats } from "@facelab/domain/analysis/quality";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import {
  AUTO_CAPTURE_STABLE_FRAMES,
  SWEEP_STEPS,
  evaluateGuidedFrame,
  evaluateSweepFrame,
  faceBoxFromPoints,
  fuseMultiAngleMesh3d,
  nextStableCount,
} from "../src/lib/guidedCapture";
import { faceCutoutClipPath } from "../src/lib/faceCutout";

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

describe("5-step multi-angle sweep and face cutout", () => {
  it("defines the 5-step sequence and marks realistic yaw targets ready", () => {
    expect(SWEEP_STEPS).toEqual(["front", "threeQuarterLeft", "threeQuarterRight", "sideLeft", "sideRight"]);
    expect(
      evaluateSweepFrame("front", {
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 2, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).ready,
    ).toBe(true);
    expect(
      evaluateSweepFrame("threeQuarterLeft", {
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: -30, pitch: 2, roll: 1 },
        stats: GOOD_STATS,
      }).ready,
    ).toBe(true);
    expect(
      evaluateSweepFrame("threeQuarterRight", {
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 32, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).ready,
    ).toBe(true);
    expect(
      evaluateSweepFrame("sideLeft", {
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: -58, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).ready,
    ).toBe(true);
    expect(
      evaluateSweepFrame("sideRight", {
        faceCount: 1,
        box: GOOD_BOX,
        pose: { yaw: 60, pitch: 0, roll: 0 },
        stats: GOOD_STATS,
      }).ready,
    ).toBe(true);
  });

  it("enables profile-lock assist when MediaPipe drops face after crossing ±38°", () => {
    const assisted = evaluateSweepFrame("sideLeft", {
      faceCount: 0,
      box: null,
      pose: null,
      recentYawDeg: -45,
      stats: GOOD_STATS,
      locale: "pl",
    });
    expect(assisted.profileAssisted).toBe(true);
    expect(assisted.ready).toBe(true);

    const notYetTurned = evaluateSweepFrame("sideRight", {
      faceCount: 0,
      box: null,
      pose: null,
      recentYawDeg: 12,
      stats: GOOD_STATS,
    });
    expect(notYetTurned.profileAssisted).toBe(false);
    expect(notYetTurned.ready).toBe(false);
  });

  it("fuses multi-angle 3D depth relief without mutating 2D landmark coordinates", () => {
    const mesh = (zScale: number): [number, number, number][] =>
      Array.from({ length: 468 }, (_, i) => [
        0.3 + (i % 20) * 0.02,
        0.2 + Math.floor(i / 20) * 0.02,
        (i % 10) * zScale,
      ]);
    const front: LandmarkSet = {
      view: "front",
      points: { nasion: { x: 500, y: 360, confidence: 0.9, source: "detected" } },
      customDefs: [],
      mesh3d: mesh(-0.01),
    };
    const side: LandmarkSet = {
      view: "side",
      points: { nasion: { x: 480, y: 360, confidence: 0.8, source: "detected" } },
      customDefs: [],
      mesh3d: mesh(-0.015),
    };

    const fused = fuseMultiAngleMesh3d(front, [side]);
    expect(fused.points.nasion.x).toBe(500);
    expect(fused.points.nasion.y).toBe(360);
    expect(fused.mesh3d?.length).toBe(468);
    expect(fused.mesh3d?.[5]?.[2]).not.toBe(front.mesh3d?.[5]?.[2]);
  });

  it("builds a CSS polygon clip-path from a dense face mesh or sparse landmarks", () => {
    const denseSet: LandmarkSet = {
      view: "front",
      points: {},
      customDefs: [],
      mesh3d: Array.from({ length: 468 }, (_, i) => [0.3 + (i % 20) * 0.02, 0.2 + Math.floor(i / 20) * 0.02, -0.02]),
    };
    const clip = faceCutoutClipPath(denseSet);
    expect(clip).toMatch(/^polygon\(/);

    const sparseSet: LandmarkSet = {
      view: "front",
      points: {
        a: { x: 300, y: 200, confidence: 1, source: "manual" },
        b: { x: 700, y: 200, confidence: 1, source: "manual" },
        c: { x: 700, y: 800, confidence: 1, source: "manual" },
        d: { x: 300, y: 800, confidence: 1, source: "manual" },
      },
      customDefs: [],
    };
    expect(faceCutoutClipPath(sparseSet, { width: 1000, height: 1000 })).toMatch(/^polygon\(/);
    expect(faceCutoutClipPath(null)).toBeNull();
  });
});
