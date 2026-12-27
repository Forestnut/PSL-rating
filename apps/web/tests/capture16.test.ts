import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import type { PixelStats } from "@facelab/domain/analysis/quality";
import type { GuidedFaceBox } from "../src/lib/guidedCapture";
import {
  CAPTURE16_COUNT,
  CAPTURE16_SLOTS,
  CAPTURE16_SWEEP_DURATION_MS,
  CAPTURE16_TARGET_SIZE,
  CAPTURE16_YAW_MAX,
  CAPTURE16_YAW_MIN,
  buildCapture16Manifest,
  buildCapture16Slots,
  buildCapture16ZipBlob,
  buildWorkerFormData,
  computeCenterSquareCrop,
  computeGuidedSweepProgress,
  createYawSmootherState,
  describeCapture16CameraError,
  evaluateCapture16Frame,
  evaluateGuidedSweepFrame,
  evaluateNeutralExpression,
  findNearestYawSlot,
  formatCapture16Filename,
  pushYawSample,
  summarizeCapture16Quality,
  type Captured16Frame,
} from "../src/lib/capture16";

const GOOD_STATS: PixelStats = {
  laplacianVariance: 240,
  meanLuma: 132,
  clippedHighlights: 0.01,
  clippedShadows: 0.01,
  contrast: 52,
  width: 160,
  height: 160,
};

const EDGE_SOFT_STATS: PixelStats = {
  ...GOOD_STATS,
  laplacianVariance: 36, // sharpnessScore ~12..15: fails core (>=18) but passes edge (>=11)
};

const DARK_STATS: PixelStats = {
  ...GOOD_STATS,
  meanLuma: 28,
  clippedShadows: 0.65,
};

const BLURRY_STATS: PixelStats = {
  ...GOOD_STATS,
  laplacianVariance: 4,
};

const GOOD_BOX: GuidedFaceBox = {
  width: 0.42,
  height: 0.52,
  area: 0.22,
  centerX: 0.5,
  centerY: 0.5,
  clipped: false,
};

function makeFakeFrame(slotIndex: number, overrides: Partial<Captured16Frame> = {}): Captured16Frame {
  const slot = CAPTURE16_SLOTS[slotIndex]!;
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, slotIndex, 0x01, 0x02, 0x03]);
  const blob = new Blob([bytes], { type: "image/png" });
  return {
    slotIndex,
    filename: slot.filename,
    blob,
    previewUrl: `blob:fake-${slotIndex}`,
    width: CAPTURE16_TARGET_SIZE,
    height: CAPTURE16_TARGET_SIZE,
    sizeBytes: blob.size,
    targetYawDeg: slot.targetYawDeg,
    measuredPose: { yaw: slot.targetYawDeg, pitch: 0, roll: 0 },
    neutralExpression: true,
    expressionIssues: [],
    qualityScore: 86,
    sharpness: 84,
    exposure: 88,
    source: "auto",
    capturedAt: Date.UTC(2026, 11, 27, 2, 30, slotIndex),
    ...overrides,
  };
}

describe("capture16 slot geometry, presets & yaw smoothing", () => {
  it("defines 16 symmetric slots ordered monotonically with default ±48° and wide ±58° presets", () => {
    expect(CAPTURE16_YAW_MIN).toBe(-48);
    expect(CAPTURE16_YAW_MAX).toBe(48);
    expect(CAPTURE16_SLOTS).toHaveLength(CAPTURE16_COUNT);
    expect(CAPTURE16_SLOTS[0]!.targetYawDeg).toBe(-48);
    expect(CAPTURE16_SLOTS[15]!.targetYawDeg).toBe(48);
    expect(CAPTURE16_SLOTS[0]!.isEdgeProfile).toBe(true);
    expect(CAPTURE16_SLOTS[1]!.isEdgeProfile).toBe(true);
    expect(CAPTURE16_SLOTS[7]!.isEdgeProfile).toBe(false);
    expect(CAPTURE16_SLOTS[14]!.isEdgeProfile).toBe(true);
    expect(CAPTURE16_SLOTS[15]!.isEdgeProfile).toBe(true);
    // Outer edge bounds open so slight overturn never misses slot 0 or 15
    expect(CAPTURE16_SLOTS[0]!.minYawDeg).toBeLessThan(-60);
    expect(CAPTURE16_SLOTS[15]!.maxYawDeg).toBeGreaterThan(60);

    const wide = buildCapture16Slots("wide");
    expect(wide[0]!.targetYawDeg).toBe(-58);
    expect(wide[15]!.targetYawDeg).toBe(58);

    for (let i = 0; i < CAPTURE16_COUNT; i++) {
      expect(CAPTURE16_SLOTS[i]!.filename).toBe(formatCapture16Filename(i));
      expect(CAPTURE16_SLOTS[i]!.filename).toMatch(/^000\d{2}\.png$/);
      if (i > 0) {
        expect(CAPTURE16_SLOTS[i]!.targetYawDeg).toBeGreaterThan(CAPTURE16_SLOTS[i - 1]!.targetYawDeg);
      }
      const mirror = CAPTURE16_SLOTS[CAPTURE16_COUNT - 1 - i]!;
      expect(CAPTURE16_SLOTS[i]!.targetYawDeg).toBeCloseTo(-mirror.targetYawDeg, 1);
    }
  });

  it("smooths yaw samples with rolling median outlier rejection + EMA", () => {
    let state = createYawSmootherState();
    for (const raw of [-20, -21, -19, -50, -20]) {
      const res = pushYawSample(state, raw, { windowSize: 5, alpha: 0.5 });
      state = res.state;
      // Single outlier -50 should never pull the smoothed estimate near -50
      expect(res.smoothedYawDeg).toBeGreaterThan(-26);
    }
    expect(state.emaYawDeg).not.toBeNull();
    expect(state.emaYawDeg!).toBeCloseTo(-20, 0);
  });

  it("computes centered square crops for landscape, portrait, and square frames", () => {
    expect(computeCenterSquareCrop(1280, 720)).toEqual({ sx: 280, sy: 0, size: 720 });
    expect(computeCenterSquareCrop(720, 1280)).toEqual({ sx: 0, sy: 280, size: 720 });
    expect(computeCenterSquareCrop(512, 512)).toEqual({ sx: 0, sy: 0, size: 512 });
  });
});

describe("evaluateNeutralExpression", () => {
  it("accepts neutral blendshapes and undefined blendshapes", () => {
    expect(evaluateNeutralExpression(undefined)).toEqual({
      neutral: true,
      issues: [],
      score: 80,
      prompt: null,
    });
    const neutral = evaluateNeutralExpression({
      eyeBlinkLeft: 0.05,
      eyeBlinkRight: 0.04,
      jawOpen: 0.03,
      mouthSmileLeft: 0.1,
      mouthSmileRight: 0.08,
      browInnerUp: 0.05,
      mouthPucker: 0.02,
    });
    expect(neutral.neutral).toBe(true);
    expect(neutral.score).toBe(100);
    expect(neutral.prompt).toBeNull();
  });

  it("flags blink, open mouth, smile, raised brows, and pucker with concise prompts", () => {
    expect(evaluateNeutralExpression({ eyeBlinkLeft: 0.7 }).issues).toContain("blink");
    expect(evaluateNeutralExpression({ jawOpen: 0.4 }).issues).toContain("mouth-open");
    expect(evaluateNeutralExpression({ mouthSmileRight: 0.6 }, "pl").prompt).toMatch(/neutralną minę/i);
    expect(evaluateNeutralExpression({ browInnerUp: 0.65 }).issues).toContain("raised-brows");
    expect(evaluateNeutralExpression({ mouthPucker: 0.55 }).issues).toContain("pucker");
    // Edge relaxation ignores raised brows and single-eye tracking blink flicker at extreme yaw
    const edgeOk = evaluateNeutralExpression({ browInnerUp: 0.65, eyeBlinkLeft: 0.7, eyeBlinkRight: 0.1 }, "pl", {
      edgeRelaxed: true,
    });
    expect(edgeOk.neutral).toBe(true);
  });
});

describe("evaluateCapture16Frame", () => {
  it("blocks capture when face is missing, multiple faces appear, lighting is poor, or frame is blurry", () => {
    const noFace = evaluateCapture16Frame({
      faceCount: 0,
      box: null,
      pose: null,
      stats: GOOD_STATS,
      capturedSlots: {},
    });
    expect(noFace.shouldCaptureSlot).toBeNull();
    expect(noFace.checks.faceOk).toBe(false);

    const multiFace = evaluateCapture16Frame({
      faceCount: 2,
      box: GOOD_BOX,
      pose: { yaw: 0, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: {},
    });
    expect(multiFace.shouldCaptureSlot).toBeNull();
    expect(multiFace.prompt).toMatch(/one person/i);

    const dark = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: DARK_STATS,
      capturedSlots: {},
    });
    expect(dark.shouldCaptureSlot).toBeNull();
    expect(dark.checks.lightingOk).toBe(false);

    const blurry = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: BLURRY_STATS,
      capturedSlots: {},
    });
    expect(blurry.shouldCaptureSlot).toBeNull();
    expect(blurry.checks.sharpnessOk).toBe(false);
  });

  it("relaxes sharpness and stability requirements on extreme profiles vs core slots", () => {
    const filledUpToCore = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i, { qualityScore: 80 }]));
    // Core slot #7 requires 2 consecutive stable frames and emits concise hold prompt on frame 1
    const coreWaiting = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: CAPTURE16_SLOTS[7]!.targetYawDeg, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: filledUpToCore,
      consecutiveStableFrames: 1,
      locale: "pl",
    });
    expect(coreWaiting.edgeRelaxed).toBe(false);
    expect(coreWaiting.requiredStableFrames).toBe(2);
    expect(coreWaiting.shouldCaptureSlot).toBeNull();
    expect(coreWaiting.waitingReason).toBe("hold-steady");
    expect(coreWaiting.prompt).toBe("Zatrzymaj na chwilę.");

    // Edge slot #0 passes on 1 frame and with softer edge sharpness
    const edgeCapture = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: EDGE_SOFT_STATS,
      capturedSlots: {},
      consecutiveStableFrames: 1,
    });
    expect(edgeCapture.edgeRelaxed).toBe(true);
    expect(edgeCapture.requiredStableFrames).toBe(1);
    expect(edgeCapture.shouldCaptureSlot).toBe(0);
  });

  it("blocks capture on non-neutral expression even when pose matches the target slot", () => {
    const smiling = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      blendshapes: { mouthSmileLeft: 0.72 },
      capturedSlots: {},
      locale: "pl",
    });
    expect(smiling.checks.angleOk).toBe(true);
    expect(smiling.checks.neutralOk).toBe(false);
    expect(smiling.shouldCaptureSlot).toBeNull();
    expect(smiling.prompt).toMatch(/neutralną minę/i);
  });

  it("advances targets from left profile -> front -> right profile and supports quality upgrades and locked retakes", () => {
    const first = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: {},
    });
    expect(first.activeSlotIndex).toBe(0);
    expect(first.shouldCaptureSlot).toBe(0);
    expect(first.isUpgrade).toBe(false);

    const upgrade = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 0: { qualityScore: 55 } },
    });
    expect(upgrade.activeSlotIndex).toBe(1);
    expect(upgrade.shouldCaptureSlot).toBe(0);
    expect(upgrade.isUpgrade).toBe(true);

    const lockedSkip = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 0: { qualityScore: 40, locked: true } },
    });
    expect(lockedSkip.shouldCaptureSlot).toBeNull();

    const focusedRetake = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -48, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 0: { qualityScore: 95, locked: true } },
      focusedSlotIndex: 0,
    });
    expect(focusedRetake.shouldCaptureSlot).toBe(0);
    expect(focusedRetake.isUpgrade).toBe(true);

    const capturedLeftAndFront = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i, { qualityScore: 80 }]));
    const rightTurn = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: 0, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: capturedLeftAndFront,
    });
    expect(rightTurn.activeSlotIndex).toBe(11);
    expect(rightTurn.turnHint).toBe("right");
  });

  it("supports profile-lock assist when landmarks drop near tracking limits at slots 0, 1, 14, 15", () => {
    const leftAssist = evaluateCapture16Frame({
      faceCount: 0,
      box: null,
      pose: null,
      stats: GOOD_STATS,
      capturedSlots: {},
      recentYawDeg: -40,
    });
    expect(leftAssist.profileAssisted).toBe(true);
    expect(leftAssist.shouldCaptureSlot).toBe(0);

    const allExceptRight = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i, { qualityScore: 82 }]));
    const rightAssist = evaluateCapture16Frame({
      faceCount: 0,
      box: null,
      pose: null,
      stats: GOOD_STATS,
      capturedSlots: allExceptRight,
      recentYawDeg: 41,
    });
    expect(rightAssist.profileAssisted).toBe(true);
    expect(rightAssist.shouldCaptureSlot).toBe(15);
  });
});

describe("Guided Sweep mode", () => {
  it("computes monotonic sweep progress across the active yaw preset", () => {
    const start = computeGuidedSweepProgress(0, "standard", CAPTURE16_SWEEP_DURATION_MS);
    expect(start.progress).toBe(0);
    expect(start.guideYawDeg).toBe(-48);
    expect(start.finished).toBe(false);

    const mid = computeGuidedSweepProgress(CAPTURE16_SWEEP_DURATION_MS / 2, "standard", CAPTURE16_SWEEP_DURATION_MS);
    expect(mid.progress).toBeCloseTo(0.5, 4);
    expect(mid.guideYawDeg).toBeCloseTo(0, 1);

    const end = computeGuidedSweepProgress(CAPTURE16_SWEEP_DURATION_MS + 500, "wide", CAPTURE16_SWEEP_DURATION_MS);
    expect(end.progress).toBe(1);
    expect(end.guideYawDeg).toBe(58);
    expect(end.finished).toBe(true);
  });

  it("buckets frames into nearest yaw slot and upgrades unlocked slots with sharper frames", () => {
    expect(findNearestYawSlot(-80, CAPTURE16_SLOTS).index).toBe(0);
    expect(findNearestYawSlot(0, CAPTURE16_SLOTS).index).toBe(7);
    expect(findNearestYawSlot(80, CAPTURE16_SLOTS).index).toBe(15);

    const emptyBucket = evaluateGuidedSweepFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -3, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: {},
      sweepGuideYawDeg: 0,
    });
    expect(emptyBucket.shouldCaptureSlot).toBe(7);
    expect(emptyBucket.isUpgrade).toBe(false);

    // Sharper frame upgrades unlocked bucket
    const sharper = evaluateGuidedSweepFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -3, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 7: { qualityScore: 55, sharpness: 40 } },
      sweepGuideYawDeg: 0,
    });
    expect(sharper.shouldCaptureSlot).toBe(7);
    expect(sharper.isUpgrade).toBe(true);

    // Locked slot is protected
    const locked = evaluateGuidedSweepFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -3, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 7: { qualityScore: 40, sharpness: 20, locked: true } },
      sweepGuideYawDeg: 0,
    });
    expect(locked.shouldCaptureSlot).toBeNull();
  });
});

describe("capture16 manifest, ZIP, worker FormData, summary, and camera errors", () => {
  it("packages 16 PNGs and manifest.json with active preset range into ZIP and FormData", async () => {
    const frames = Array.from({ length: 16 }, (_, i) => makeFakeFrame(15 - i));
    const fixedIso = "2026-12-27T02:30:00.000Z";

    const manifest = buildCapture16Manifest(frames, { facing: "user", createdAt: fixedIso, yawPreset: "standard" });
    expect(manifest.complete).toBe(true);
    expect(manifest.capturedCount).toBe(16);
    expect(manifest.missingSlots).toEqual([]);
    expect(manifest.contract.yawRangeDeg).toEqual([-48, 48]);
    expect(manifest.contract.resolution).toEqual([512, 512]);
    expect(manifest.contract.formField).toBe("views");

    const wideManifest = buildCapture16Manifest(frames, { facing: "user", createdAt: fixedIso, yawPreset: "wide" });
    expect(wideManifest.contract.yawRangeDeg).toEqual([-58, 58]);

    const zip = await buildCapture16ZipBlob(frames, { facing: "user", createdAt: fixedIso });
    expect(zip.fileCount).toBe(17);
    const unzipped = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()));
    expect(Object.keys(unzipped)).toHaveLength(17);
    expect(unzipped["00000.png"]).toBeDefined();
    expect(unzipped["00015.png"]).toBeDefined();
    expect(unzipped["manifest.json"]).toBeDefined();

    const payload = buildWorkerFormData(frames, { facing: "user", createdAt: fixedIso });
    expect(payload.blobs).toHaveLength(16);
    expect(payload.formData.getAll("views")).toHaveLength(16);
    expect(payload.formData.get("manifest")).toBeInstanceOf(Blob);

    const summary = summarizeCapture16Quality(frames);
    expect(summary.captured).toBe(16);
    expect(summary.complete).toBe(true);
    expect(summary.neutralCount).toBe(16);
    expect(summary.missingSlots).toEqual([]);
    expect(summary.totalBytes).toBeGreaterThan(0);
  });

  it("translates camera errors in English and Polish", () => {
    expect(describeCapture16CameraError(null, false, "en")).toMatch(/HTTPS/i);
    expect(describeCapture16CameraError(null, false, "pl")).toMatch(/HTTPS/i);
    expect(
      describeCapture16CameraError(Object.assign(new Error("denied"), { name: "NotAllowedError" }), true, "en"),
    ).toMatch(/permission/i);
    expect(
      describeCapture16CameraError(Object.assign(new Error("missing"), { name: "NotFoundError" }), true, "pl"),
    ).toMatch(/Nie wykryto kamery/i);
  });
});

import {
  CAPTURE16_WARMUP_MS,
  analyzeFaceRegionPixels,
  buildCapture16CameraConstraints,
  computeFaceSquareCrop,
  createLandmarkMotionState,
  evaluateAutonomousScanFrame,
  faceBoxFromMesh3d,
  updateLandmarkMotion,
} from "../src/lib/capture16";

function solidRgba(luma: number, w = 16, h = 16): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = luma;
    buf[i * 4 + 1] = luma;
    buf[i * 4 + 2] = luma;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

describe("autonomous Face ID quality gate, camera constraints, crop & Best-of-N", () => {
  it("never forces a 1:1 square stream constraint for portrait or landscape cameras", () => {
    const portrait = buildCapture16CameraConstraints("user", { width: 390, height: 844 });
    expect((portrait[0]?.video as MediaTrackConstraints).width).toEqual({ ideal: 720 });
    expect((portrait[0]?.video as MediaTrackConstraints).height).toEqual({ ideal: 1280 });
    expect((portrait[0]?.video as MediaTrackConstraints).aspectRatio).toBeUndefined();

    const landscape = buildCapture16CameraConstraints("user", { width: 1280, height: 720 });
    expect((landscape[0]?.video as MediaTrackConstraints).width).toEqual({ ideal: 1280 });
    expect((landscape[0]?.video as MediaTrackConstraints).height).toEqual({ ideal: 720 });
  });

  it("computes face-centered square crops with headroom and clamps cleanly inside frame bounds", () => {
    const crop = computeFaceSquareCrop(1280, 720, {
      width: 0.2,
      height: 0.35,
      area: 0.07,
      centerX: 0.72,
      centerY: 0.5,
      clipped: false,
    });
    expect(crop.size).toBeGreaterThanOrEqual(400);
    expect(crop.size).toBeLessThanOrEqual(720);
    expect(crop.sx).toBeGreaterThanOrEqual(0);
    expect(crop.sx + crop.size).toBeLessThanOrEqual(1280);
    expect(crop.sy).toBeGreaterThanOrEqual(0);
    expect(crop.sy + crop.size).toBeLessThanOrEqual(720);

    // Fallback when faceBox is null matches center crop
    expect(computeFaceSquareCrop(1280, 720, null)).toEqual(computeCenterSquareCrop(1280, 720));

    // Mesh3D bounding box extraction
    const mesh = Array.from(
      { length: 60 },
      (_, i) => [0.3 + (i % 10) * 0.04, 0.2 + Math.floor(i / 10) * 0.08, 0] as const,
    );
    const box = faceBoxFromMesh3d(mesh);
    expect(box).not.toBeNull();
    expect(box!.width).toBeCloseTo(0.36, 2);
  });

  it("detects overexposed (>245) and underexposed (<20) pixels strictly inside face ROI", () => {
    const bright = analyzeFaceRegionPixels(solidRgba(252), 16, 16);
    expect(bright.overexposedRatio).toBe(1);
    expect(bright.meanLuma).toBeGreaterThan(245);

    const dark = analyzeFaceRegionPixels(solidRgba(10), 16, 16);
    expect(dark.underexposedRatio).toBe(1);
    expect(dark.meanLuma).toBeLessThan(20);
  });

  it("tracks landmark velocity and blocks blurry / shaky frames during autonomous scan", () => {
    let m = createLandmarkMotionState();
    const a1 = [
      [0.5, 0.5],
      [0.4, 0.4],
      [0.6, 0.4],
    ] as const;
    const a2 = [
      [0.58, 0.5],
      [0.48, 0.4],
      [0.68, 0.4],
    ] as const;
    m = updateLandmarkMotion(m, a1, 1000).state;
    const fast = updateLandmarkMotion(m, a2, 1050);
    expect(fast.velocityPerSec).toBeGreaterThan(0.5);

    const goodMetrics = {
      meanLuma: 128,
      overexposedRatio: 0.01,
      underexposedRatio: 0.01,
      contrast: 50,
      laplacianVariance: 240,
      sharpness: 75,
      exposure: 88,
      width: 128,
      height: 128,
    };

    // Warmup gate blocks first 1.5s
    const warmup = evaluateAutonomousScanFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: 0, pitch: 0, roll: 0 },
      faceMetrics: goodMetrics,
      landmarkVelocity: 0.02,
      cameraElapsedMs: CAPTURE16_WARMUP_MS - 300,
      capturedSlots: {},
      locale: "pl",
    });
    expect(warmup.phase).toBe("warmup");
    expect(warmup.shouldCaptureSlot).toBeNull();
    expect(warmup.prompt).toMatch(/Stabilizowanie/i);

    // Overexposed face rejected with actionable PL prompt
    const blown = evaluateAutonomousScanFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: 0, pitch: 0, roll: 0 },
      faceMetrics: { ...goodMetrics, meanLuma: 230, overexposedRatio: 0.25 },
      landmarkVelocity: 0.01,
      cameraElapsedMs: CAPTURE16_WARMUP_MS + 500,
      capturedSlots: {},
      locale: "pl",
    });
    expect(blown.shouldCaptureSlot).toBeNull();
    expect(blown.waitingReason).toBe("too-bright");
    expect(blown.prompt).toMatch(/Za jasno/i);

    // Fast movement rejected
    const shaky = evaluateAutonomousScanFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: 0, pitch: 0, roll: 0 },
      faceMetrics: goodMetrics,
      landmarkVelocity: fast.velocityPerSec,
      cameraElapsedMs: CAPTURE16_WARMUP_MS + 500,
      capturedSlots: {},
      locale: "pl",
    });
    expect(shaky.motionOk).toBe(false);
    expect(shaky.shouldCaptureSlot).toBeNull();
    expect(shaky.waitingReason).toBe("moving-too-fast");

    // Clean frame captures & upgrades unlocked slot (Best-of-N)
    const clean = evaluateAutonomousScanFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -3, pitch: 0, roll: 0 },
      faceMetrics: goodMetrics,
      landmarkVelocity: 0.02,
      cameraElapsedMs: CAPTURE16_WARMUP_MS + 500,
      capturedSlots: { 7: { qualityScore: 52, sharpness: 40 } },
      locale: "pl",
    });
    expect(clean.shouldCaptureSlot).toBe(7);
    expect(clean.isUpgrade).toBe(true);

    // Gap-filling guides user back toward nearest missing or weak slot
    const allExceptLeft = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [i, { qualityScore: i === 2 ? 40 : 85, sharpness: 75 }]),
    );
    const fillGap = evaluateAutonomousScanFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: 5, pitch: 0, roll: 0 },
      faceMetrics: goodMetrics,
      landmarkVelocity: 0.02,
      cameraElapsedMs: CAPTURE16_WARMUP_MS + 2000,
      capturedSlots: allExceptLeft,
      visitedLeftEdge: true,
      visitedRightEdge: true,
      locale: "pl",
    });
    expect(fillGap.phase).toBe("fill-gaps");
    expect(fillGap.arrow).toBe("left");
    expect(fillGap.targetSlot.index).toBe(2);
  });
});
