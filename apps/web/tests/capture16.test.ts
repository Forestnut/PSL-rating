import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import type { PixelStats } from "@facelab/domain/analysis/quality";
import type { GuidedFaceBox } from "../src/lib/guidedCapture";
import {
  CAPTURE16_COUNT,
  CAPTURE16_SLOTS,
  CAPTURE16_TARGET_SIZE,
  CAPTURE16_YAW_MAX,
  CAPTURE16_YAW_MIN,
  buildCapture16Manifest,
  buildCapture16ZipBlob,
  buildWorkerFormData,
  computeCenterSquareCrop,
  describeCapture16CameraError,
  evaluateCapture16Frame,
  evaluateNeutralExpression,
  formatCapture16Filename,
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

describe("capture16 slot geometry & filenames", () => {
  it("defines 16 symmetric slots ordered monotonically from left profile (-64°) to right profile (+64°)", () => {
    expect(CAPTURE16_SLOTS).toHaveLength(CAPTURE16_COUNT);
    expect(CAPTURE16_SLOTS[0]!.targetYawDeg).toBe(CAPTURE16_YAW_MIN);
    expect(CAPTURE16_SLOTS[15]!.targetYawDeg).toBe(CAPTURE16_YAW_MAX);
    expect(CAPTURE16_SLOTS[0]!.phase).toBe("left");
    expect(CAPTURE16_SLOTS[7]!.phase).toBe("front");
    expect(CAPTURE16_SLOTS[8]!.phase).toBe("front");
    expect(CAPTURE16_SLOTS[15]!.phase).toBe("right");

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

  it("flags blink, open mouth, smile, raised brows, and pucker with localized prompts", () => {
    expect(evaluateNeutralExpression({ eyeBlinkLeft: 0.7 }).issues).toContain("blink");
    expect(evaluateNeutralExpression({ jawOpen: 0.4 }).issues).toContain("mouth-open");
    expect(evaluateNeutralExpression({ mouthSmileRight: 0.6 }, "pl").prompt).toMatch(/neutralną minę/i);
    expect(evaluateNeutralExpression({ browInnerUp: 0.65 }).issues).toContain("raised-brows");
    expect(evaluateNeutralExpression({ mouthPucker: 0.55 }).issues).toContain("pucker");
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
      pose: { yaw: -64, pitch: 0, roll: 0 },
      stats: DARK_STATS,
      capturedSlots: {},
    });
    expect(dark.shouldCaptureSlot).toBeNull();
    expect(dark.checks.lightingOk).toBe(false);

    const blurry = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -64, pitch: 0, roll: 0 },
      stats: BLURRY_STATS,
      capturedSlots: {},
    });
    expect(blurry.shouldCaptureSlot).toBeNull();
    expect(blurry.checks.sharpnessOk).toBe(false);
  });

  it("blocks capture on non-neutral expression even when pose matches the target slot", () => {
    const smiling = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -64, pitch: 0, roll: 0 },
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
      pose: { yaw: -64, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: {},
    });
    expect(first.activeSlotIndex).toBe(0);
    expect(first.shouldCaptureSlot).toBe(0);
    expect(first.isUpgrade).toBe(false);

    // After capturing slot 0 with lower quality, next target becomes slot 1; better frame at slot 0 upgrades it.
    const upgrade = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -64, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 0: { qualityScore: 55 } },
    });
    expect(upgrade.activeSlotIndex).toBe(1);
    expect(upgrade.shouldCaptureSlot).toBe(0);
    expect(upgrade.isUpgrade).toBe(true);

    // Locked slot refuses automatic overwrite unless explicitly focused for retake.
    const lockedSkip = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -64, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 0: { qualityScore: 40, locked: true } },
    });
    expect(lockedSkip.shouldCaptureSlot).toBeNull();

    const focusedRetake = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -64, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 0: { qualityScore: 95, locked: true } },
      focusedSlotIndex: 0,
    });
    expect(focusedRetake.shouldCaptureSlot).toBe(0);
    expect(focusedRetake.isUpgrade).toBe(true);

    // With left + front filled, turn hint points right toward the remaining right profile slot.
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

  it("supports profile-lock assist when landmarks drop past ±50° at the extreme left and right slots", () => {
    const leftAssist = evaluateCapture16Frame({
      faceCount: 0,
      box: null,
      pose: null,
      stats: GOOD_STATS,
      capturedSlots: {},
      recentYawDeg: -56,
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
      recentYawDeg: 58,
    });
    expect(rightAssist.profileAssisted).toBe(true);
    expect(rightAssist.shouldCaptureSlot).toBe(15);
  });
});

describe("capture16 manifest, ZIP, worker FormData, summary, and camera errors", () => {
  it("packages 16 PNGs and manifest.json into a valid ZIP and matching FormData payload", async () => {
    const frames = Array.from({ length: 16 }, (_, i) => makeFakeFrame(15 - i));
    const fixedIso = "2026-12-27T02:30:00.000Z";

    const manifest = buildCapture16Manifest(frames, { facing: "user", createdAt: fixedIso });
    expect(manifest.complete).toBe(true);
    expect(manifest.capturedCount).toBe(16);
    expect(manifest.missingSlots).toEqual([]);
    expect(manifest.views[0]!.filename).toBe("00000.png");
    expect(manifest.views[15]!.filename).toBe("00015.png");
    expect(manifest.contract.resolution).toEqual([512, 512]);
    expect(manifest.contract.formField).toBe("views");

    const zip = await buildCapture16ZipBlob(frames, { facing: "user", createdAt: fixedIso });
    expect(zip.fileCount).toBe(17);
    expect(zip.filename).toMatch(/^facelab-capture16-.*\.zip$/);
    const unzipped = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()));
    expect(Object.keys(unzipped)).toHaveLength(17);
    expect(unzipped["00000.png"]).toBeDefined();
    expect(unzipped["00015.png"]).toBeDefined();
    expect(unzipped["manifest.json"]).toBeDefined();

    const parsedManifest = JSON.parse(new TextDecoder().decode(unzipped["manifest.json"]!)) as {
      capturedCount: number;
      complete: boolean;
    };
    expect(parsedManifest.capturedCount).toBe(16);
    expect(parsedManifest.complete).toBe(true);

    const payload = buildWorkerFormData(frames, { facing: "user", createdAt: fixedIso });
    expect(payload.blobs).toHaveLength(16);
    expect(payload.filenames[0]).toBe("00000.png");
    expect(payload.filenames[15]).toBe("00015.png");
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
