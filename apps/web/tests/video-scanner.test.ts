import { describe, expect, it } from "vitest";
import {
  isSupportedVideoFile,
  scoreVideoFrameCandidate,
  selectBestVideoFrames,
  type VideoScanFrameCandidate,
} from "../src/lib/videoScanner";
import type { LandmarkPoint } from "@facelab/domain/landmarks/types";

const pt = (x: number, y: number): LandmarkPoint => ({ x, y, confidence: 0.95, source: "detected" });

const basePoints: Record<string, LandmarkPoint> = {
  "zygion.r": pt(120, 200),
  "zygion.l": pt(280, 200),
  "endocanthion.r": pt(178, 170),
  "endocanthion.l": pt(222, 170),
  nasion: pt(200, 165),
  subnasale: pt(200, 220),
  menton: pt(200, 300),
};

const makeCandidate = (overrides: Partial<VideoScanFrameCandidate> = {}): VideoScanFrameCandidate => ({
  index: 0,
  timestampMs: 0,
  width: 640,
  height: 480,
  points: basePoints,
  pose: { yaw: 1, pitch: 0, roll: 0 },
  blendshapes: { eyeBlinkLeft: 0.03, eyeBlinkRight: 0.03, jawOpen: 0.02, mouthSmileLeft: 0.05 },
  faceBox: { width: 0.45, height: 0.6, area: 0.27, clipped: false },
  sharpnessScore: 88,
  exposureScore: 90,
  ...overrides,
});

describe("videoScanner", () => {
  it("validates supported extensions, MIME types, emptiness, and max file size", () => {
    expect(isSupportedVideoFile({ name: "scan.mp4", type: "video/mp4", size: 1024 }).ok).toBe(true);
    expect(isSupportedVideoFile({ name: "scan.MOV", type: "", size: 1024 }).ok).toBe(true);
    expect(isSupportedVideoFile({ name: "clip.webm", type: "video/webm", size: 1024 }).ok).toBe(true);
    expect(isSupportedVideoFile({ name: "empty.mp4", type: "video/mp4", size: 0 }).ok).toBe(false);
    expect(isSupportedVideoFile({ name: "huge.mp4", type: "video/mp4", size: 200 * 1024 * 1024 }).ok).toBe(false);
    expect(isSupportedVideoFile({ name: "photo.jpg", type: "image/jpeg", size: 1024 }).ok).toBe(false);
  });

  it("prefers sharp neutral frames over blurry or blinking frames and rejects off-axis pose", () => {
    const clean = scoreVideoFrameCandidate(makeCandidate())!;
    const blinking = scoreVideoFrameCandidate(makeCandidate({ blendshapes: { eyeBlinkLeft: 0.9 } }))!;
    const blurry = scoreVideoFrameCandidate(makeCandidate({ sharpnessScore: 15 }))!;
    const offAxis = scoreVideoFrameCandidate(makeCandidate({ pose: { yaw: 19, pitch: 22, roll: 0 } }));

    expect(clean.score).toBeGreaterThan(blinking.score + 25);
    expect(clean.score).toBeGreaterThan(blurry.score + 10);
    expect(offAxis).toBeNull();
  });

  it("selects and stabilizes top frames across front, 3/4, and side angles", () => {
    const report = selectBestVideoFrames([
      makeCandidate({ index: 0, timestampMs: 0, pose: { yaw: 0, pitch: 0, roll: 0 }, sharpnessScore: 95 }),
      makeCandidate({ index: 1, timestampMs: 250, pose: { yaw: 2, pitch: 1, roll: 0 }, sharpnessScore: 90 }),
      makeCandidate({ index: 2, timestampMs: 500, pose: { yaw: 34, pitch: 0, roll: 0 }, sharpnessScore: 85 }),
      makeCandidate({ index: 3, timestampMs: 750, pose: { yaw: 72, pitch: 0, roll: 0 }, sharpnessScore: 82 }),
      makeCandidate({ index: 4, timestampMs: 1000, pose: { yaw: 18, pitch: 28, roll: 0 }, sharpnessScore: 99 }), // offAxis
    ]);

    expect(report.totalFrames).toBe(5);
    expect(report.usableFrames).toBe(4);
    expect(report.coveredViews).toEqual(["front", "threeQuarter", "side"]);
    expect(report.views.front?.keyframeIndex).toBe(0);
    expect(report.views.front?.candidateCount).toBe(2);
    expect(report.views.threeQuarter?.keyframeIndex).toBe(2);
    expect(report.views.side?.keyframeIndex).toBe(3);
    expect(report.views.front?.landmarkSet.points["nasion"]?.x).toBeCloseTo(200, 3);
  });

  it("warns clearly when no front-facing frame is captured", () => {
    const report = selectBestVideoFrames([makeCandidate({ index: 0, pose: { yaw: 74, pitch: 0, roll: 0 } })]);
    expect(report.coveredViews).toEqual(["side"]);
    expect(report.warnings.some((w) => /front-facing/i.test(w))).toBe(true);
  });
});
