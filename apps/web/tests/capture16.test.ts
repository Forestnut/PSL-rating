import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import type { PixelStats } from "@facelab/domain/analysis/quality";
import type { GuidedFaceBox } from "../src/lib/guidedCapture";
import {
  CAPTURE16_CENTER_CALIBRATION_MS,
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
  computeEyeAspectRatio,
  computeFaceSquareCrop,
  computeGuidedSweepProgress,
  createLandmarkMotionState,
  createLightBaseline,
  createPromptHysteresisState,
  createYawSmootherState,
  describeCapture16CameraError,
  evaluateAdaptiveLighting,
  evaluateCapture16Frame,
  evaluateEyeOpenGate,
  evaluateFaceIdFrame,
  evaluateFullFaceGate,
  evaluateGuidedSweepFrame,
  evaluateNeutralExpression,
  findNearestYawSlot,
  formatCapture16Filename,
  measureLandmarkMotion,
  pushYawSample,
  summarizeCapture16Quality,
  updateLightBaseline,
  updatePromptHysteresis,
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
  laplacianVariance: 36,
};

const DARK_STATS: PixelStats = {
  ...GOOD_STATS,
  meanLuma: 20,
  clippedShadows: 0.72,
};

const DIM_ROOM_STATS: PixelStats = {
  ...GOOD_STATS,
  meanLuma: 62,
  clippedShadows: 0.08,
  clippedHighlights: 0.0,
};

const BLOWN_STATS: PixelStats = {
  ...GOOD_STATS,
  meanLuma: 205,
  clippedHighlights: 0.22,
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

function makeValidFaceMesh(
  options: { eyesClosed?: boolean; chinY?: number; foreheadY?: number } = {},
): [number, number, number][] {
  const mesh: [number, number, number][] = Array.from({ length: 468 }, (_, i) => [
    0.34 + ((i % 18) / 17) * 0.32,
    0.26 + (Math.floor(i / 18) / 26) * 0.44,
    0,
  ]);
  // Forehead / midline
  mesh[10] = [0.5, options.foreheadY ?? 0.18, 0];
  mesh[151] = [0.5, 0.25, 0];
  mesh[9] = [0.5, 0.3, 0];
  // Brows
  mesh[105] = [0.42, 0.32, 0];
  mesh[334] = [0.58, 0.32, 0];
  // Right eye
  const lidOffset = options.eyesClosed ? 0.003 : 0.018;
  mesh[33] = [0.36, 0.4, 0];
  mesh[133] = [0.46, 0.4, 0];
  mesh[160] = [0.39, 0.4 - lidOffset, 0];
  mesh[144] = [0.39, 0.4 + lidOffset, 0];
  mesh[158] = [0.43, 0.4 - lidOffset, 0];
  mesh[153] = [0.43, 0.4 + lidOffset, 0];
  // Left eye
  mesh[362] = [0.54, 0.4, 0];
  mesh[263] = [0.64, 0.4, 0];
  mesh[385] = [0.57, 0.4 - lidOffset, 0];
  mesh[380] = [0.57, 0.4 + lidOffset, 0];
  mesh[387] = [0.61, 0.4 - lidOffset, 0];
  mesh[373] = [0.61, 0.4 + lidOffset, 0];
  // Nose & mouth & chin
  mesh[1] = [0.5, 0.54, -0.05];
  mesh[61] = [0.44, 0.64, 0];
  mesh[291] = [0.56, 0.64, 0];
  mesh[13] = [0.5, 0.635, 0];
  mesh[14] = [0.5, 0.645, 0];
  mesh[152] = [0.5, options.chinY ?? 0.79, 0];
  return mesh;
}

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

describe("capture16 slot geometry, presets, crops & yaw smoothing", () => {
  it("defines 16 symmetric slots ordered monotonically with default ±45° and wide ±54° presets", () => {
    expect(CAPTURE16_YAW_MIN).toBe(-45);
    expect(CAPTURE16_YAW_MAX).toBe(45);
    expect(CAPTURE16_SLOTS).toHaveLength(CAPTURE16_COUNT);
    expect(CAPTURE16_SLOTS[0]!.targetYawDeg).toBe(-45);
    expect(CAPTURE16_SLOTS[7]!.targetYawDeg).toBe(-3);
    expect(CAPTURE16_SLOTS[8]!.targetYawDeg).toBe(3);
    expect(CAPTURE16_SLOTS[15]!.targetYawDeg).toBe(45);
    expect(CAPTURE16_SLOTS[0]!.isEdgeProfile).toBe(true);
    expect(CAPTURE16_SLOTS[1]!.isEdgeProfile).toBe(true);
    expect(CAPTURE16_SLOTS[7]!.isEdgeProfile).toBe(false);
    expect(CAPTURE16_SLOTS[14]!.isEdgeProfile).toBe(true);
    expect(CAPTURE16_SLOTS[15]!.isEdgeProfile).toBe(true);
    expect(CAPTURE16_SLOTS[0]!.minYawDeg).toBeLessThan(-60);
    expect(CAPTURE16_SLOTS[15]!.maxYawDeg).toBeGreaterThan(60);

    const wide = buildCapture16Slots("wide");
    expect(wide[0]!.targetYawDeg).toBe(-54);
    expect(wide[15]!.targetYawDeg).toBe(54);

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
      expect(res.smoothedYawDeg).toBeGreaterThan(-26);
    }
    expect(state.emaYawDeg).not.toBeNull();
    expect(state.emaYawDeg!).toBeCloseTo(-20, 0);
  });

  it("computes center and face-centered square crops cleanly", () => {
    expect(computeCenterSquareCrop(1280, 720)).toEqual({ sx: 280, sy: 0, size: 720 });
    expect(computeCenterSquareCrop(720, 1280)).toEqual({ sx: 0, sy: 280, size: 720 });
    expect(computeCenterSquareCrop(512, 512)).toEqual({ sx: 0, sy: 0, size: 512 });

    const faceCrop = computeFaceSquareCrop(1280, 720, {
      width: 0.25,
      height: 0.45,
      area: 0.11,
      centerX: 0.5,
      centerY: 0.5,
      clipped: false,
    });
    expect(faceCrop.size).toBeGreaterThan(300);
    expect(faceCrop.size).toBeLessThanOrEqual(720);
    expect(faceCrop.sx).toBeGreaterThanOrEqual(0);
    expect(faceCrop.sy).toBeGreaterThanOrEqual(0);
    expect(computeFaceSquareCrop(1280, 720, null)).toEqual({ sx: 280, sy: 0, size: 720 });
  });
});

describe("FullFaceGate, EyeOpenGate, Adaptive Lighting, Motion & Hysteresis", () => {
  it("accepts a valid 468-pt face and rejects cropped margins, hand/hair proportions, and short meshes", () => {
    const valid = evaluateFullFaceGate({ mesh3d: makeValidFaceMesh(), frameWidth: 512, frameHeight: 512 });
    expect(valid.ok).toBe(true);
    expect(valid.reason).toBe("ok");

    const croppedChin = evaluateFullFaceGate({
      mesh3d: makeValidFaceMesh({ chinY: 0.98 }),
      frameWidth: 512,
      frameHeight: 512,
    });
    expect(croppedChin.ok).toBe(false);
    expect(croppedChin.reason).toBe("edge-margin");

    const croppedForehead = evaluateFullFaceGate({
      mesh3d: makeValidFaceMesh({ foreheadY: 0.005 }),
      frameWidth: 512,
      frameHeight: 512,
    });
    expect(croppedForehead.ok).toBe(false);
    expect(croppedForehead.reason).toBe("edge-margin");

    const scrambledHand = makeValidFaceMesh();
    scrambledHand[152] = [0.5, 0.3, 0]; // chin above eyes/nose
    const badProps = evaluateFullFaceGate({ mesh3d: scrambledHand, frameWidth: 512, frameHeight: 512 });
    expect(badProps.ok).toBe(false);
    expect(badProps.reason).toBe("proportions");

    const shortMesh = evaluateFullFaceGate({ mesh3d: [[0.5, 0.5, 0]] });
    expect(shortMesh.ok).toBe(false);
    expect(shortMesh.reason).toBe("no-landmarks");
  });

  it("rejects closed eyes via blendshapes (>0.55) on either eye and via EAR fallback", () => {
    expect(evaluateEyeOpenGate({ blendshapes: { eyeBlinkLeft: 0.1, eyeBlinkRight: 0.12 } }).open).toBe(true);
    expect(evaluateEyeOpenGate({ blendshapes: { eyeBlinkLeft: 0.62, eyeBlinkRight: 0.05 } }).open).toBe(false);
    expect(evaluateEyeOpenGate({ blendshapes: { eyeBlinkLeft: 0.05, eyeBlinkRight: 0.62 } }).open).toBe(false);

    const openMesh = makeValidFaceMesh({ eyesClosed: false });
    const closedMesh = makeValidFaceMesh({ eyesClosed: true });
    expect(computeEyeAspectRatio(openMesh, "left", 512, 512)!).toBeGreaterThan(0.2);
    expect(computeEyeAspectRatio(closedMesh, "left", 512, 512)!).toBeLessThan(0.16);
    expect(evaluateEyeOpenGate({ mesh3d: openMesh, frameWidth: 512, frameHeight: 512 })).toMatchObject({
      open: true,
      source: "ear",
    });
    expect(evaluateEyeOpenGate({ mesh3d: closedMesh, frameWidth: 512, frameHeight: 512 })).toMatchObject({
      open: false,
      source: "ear",
    });
  });

  it("adapts to dim ambient rooms while rejecting pitch-black and blown-out frames", () => {
    let baseline = createLightBaseline();
    for (let i = 0; i < 6; i++) {
      baseline = updateLightBaseline(baseline, DIM_ROOM_STATS.meanLuma);
    }
    expect(baseline.calibrated).toBe(true);
    expect(baseline.baselineLuma).toBeCloseTo(62, 1);

    const dimCheck = evaluateAdaptiveLighting(DIM_ROOM_STATS, baseline, 18);
    expect(dimCheck.lightingOk).toBe(true);
    expect(dimCheck.tooDark).toBe(false);

    const blownCheck = evaluateAdaptiveLighting(BLOWN_STATS, baseline, 18);
    expect(blownCheck.lightingOk).toBe(false);
    expect(blownCheck.tooBright).toBe(true);

    const blackCheck = evaluateAdaptiveLighting(DARK_STATS, baseline, 18);
    expect(blackCheck.lightingOk).toBe(false);
    expect(blackCheck.tooDark).toBe(true);
  });

  it("measures landmark motion velocity and enforces 800 ms prompt hysteresis", () => {
    const meshA = makeValidFaceMesh();
    const meshFast = meshA.map(([x, y, z]) => [x + 0.12, y, z] as [number, number, number]);
    const m0 = measureLandmarkMotion(createLandmarkMotionState(), meshA, 0);
    expect(m0.motionOk).toBe(true);
    const m1 = measureLandmarkMotion(m0.state, meshFast, 100);
    expect(m1.motionOk).toBe(false);
    expect(m1.velocityNormPerSec).toBeGreaterThan(1.0);

    let hyst = createPromptHysteresisState("Spójrz prosto");
    // Transient issue at t=0 -> kept hidden
    hyst = updatePromptHysteresis(hyst, {
      nowMs: 100,
      guidancePrompt: "Powoli obróć głowę w lewo",
      issue: "blurry",
      issuePrompt: "Obracaj nieco wolniej",
    });
    expect(hyst.displayedPrompt).toBe("Powoli obróć głowę w lewo");

    // Still active at t=500ms (<800ms) -> still hidden
    hyst = updatePromptHysteresis(hyst, {
      nowMs: 500,
      guidancePrompt: "Powoli obróć głowę w lewo",
      issue: "blurry",
      issuePrompt: "Obracaj nieco wolniej",
    });
    expect(hyst.displayedPrompt).toBe("Powoli obróć głowę w lewo");

    // Active at t=950ms (>=800ms) -> now surfaced
    hyst = updatePromptHysteresis(hyst, {
      nowMs: 950,
      guidancePrompt: "Powoli obróć głowę w lewo",
      issue: "blurry",
      issuePrompt: "Obracaj nieco wolniej",
    });
    expect(hyst.displayedPrompt).toBe("Obracaj nieco wolniej");

    // Cleared at t=1000ms -> stays briefly until 250ms clear delay
    hyst = updatePromptHysteresis(hyst, {
      nowMs: 1000,
      guidancePrompt: "Powoli obróć głowę w lewo",
      issue: null,
      issuePrompt: null,
    });
    expect(hyst.displayedPrompt).toBe("Obracaj nieco wolniej");
    hyst = updatePromptHysteresis(hyst, {
      nowMs: 1300,
      guidancePrompt: "Powoli obróć głowę w lewo",
      issue: null,
      issuePrompt: null,
    });
    expect(hyst.displayedPrompt).toBe("Powoli obróć głowę w lewo");
  });
});

describe("evaluateFaceIdFrame (center-start autonomous scanner)", () => {
  it("calibrates at center (0°), blocks missing/blinked/cropped frames, and allows bystanders", () => {
    const validMesh = makeValidFaceMesh();
    const startCenter = evaluateFaceIdFrame({
      faceCount: 2, // bystander ignored when primary face is valid
      mesh3d: validMesh,
      box: GOOD_BOX,
      pose: { yaw: -2, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      blendshapes: { eyeBlinkLeft: 0.04, eyeBlinkRight: 0.05 },
      capturedSlots: {},
      frameWidth: 512,
      frameHeight: 512,
      phase: "center",
      centerElapsedMs: 100,
      locale: "pl",
    });
    expect(startCenter.shouldCaptureSlot).toBe(7);
    expect(startCenter.nextPhase).toBe("center"); // < 450 ms
    expect(startCenter.guidancePrompt).toBe("Spójrz prosto");

    // After 450 ms with center captured -> transitions to turn-left
    const goLeft = evaluateFaceIdFrame({
      faceCount: 1,
      mesh3d: validMesh,
      box: GOOD_BOX,
      pose: { yaw: -2, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { 7: { qualityScore: 70 } },
      frameWidth: 512,
      frameHeight: 512,
      phase: "center",
      centerElapsedMs: CAPTURE16_CENTER_CALIBRATION_MS + 50,
      locale: "pl",
    });
    expect(goLeft.nextPhase).toBe("turn-left");
    expect(goLeft.arrow).toBe("left");

    // NEVER captures when face is missing (no blind profile assist)
    const noFace = evaluateFaceIdFrame({
      faceCount: 0,
      mesh3d: null,
      box: null,
      pose: null,
      stats: GOOD_STATS,
      capturedSlots: {},
      phase: "turn-left",
      centerElapsedMs: 600,
    });
    expect(noFace.shouldCaptureSlot).toBeNull();
    expect(noFace.correctiveIssue).toBe("no-face");

    // NEVER captures when eye blinks (even at extreme ±45° edge)
    const blinkedEdge = evaluateFaceIdFrame({
      faceCount: 1,
      mesh3d: validMesh,
      box: GOOD_BOX,
      pose: { yaw: -45, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      blendshapes: { eyeBlinkLeft: 0.72, eyeBlinkRight: 0.05 },
      capturedSlots: {},
      frameWidth: 512,
      frameHeight: 512,
      phase: "turn-left",
      centerElapsedMs: 600,
    });
    expect(blinkedEdge.shouldCaptureSlot).toBeNull();
    expect(blinkedEdge.eyeOpen.open).toBe(false);
    expect(blinkedEdge.correctiveIssue).toBe("eyes-closed");
  });

  it("emits sideJustCompleted='left', fills gaps, upgrades unlocked slots, and finishes at 16/16", () => {
    const validMesh = makeValidFaceMesh();
    const leftDone = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, { qualityScore: 80 }]));
    const switchRight = evaluateFaceIdFrame({
      faceCount: 1,
      mesh3d: validMesh,
      box: GOOD_BOX,
      pose: { yaw: -40, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: leftDone,
      frameWidth: 512,
      frameHeight: 512,
      phase: "turn-left",
      centerElapsedMs: 900,
      locale: "pl",
    });
    expect(switchRight.nextPhase).toBe("turn-right");
    expect(switchRight.sideJustCompleted).toBe("left");
    expect(switchRight.arrow).toBe("right");
    expect(switchRight.guidancePrompt).toBe("Świetnie — teraz w prawo");

    // Best-of-N upgrades unlocked slot, protects locked slot
    const upgrade = evaluateFaceIdFrame({
      faceCount: 1,
      mesh3d: validMesh,
      box: GOOD_BOX,
      pose: { yaw: 3, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { ...leftDone, 8: { qualityScore: 55, sharpness: 40 } },
      frameWidth: 512,
      frameHeight: 512,
      phase: "turn-right",
      centerElapsedMs: 900,
    });
    expect(upgrade.shouldCaptureSlot).toBe(8);
    expect(upgrade.isUpgrade).toBe(true);

    const lockedSkip = evaluateFaceIdFrame({
      faceCount: 1,
      mesh3d: validMesh,
      box: GOOD_BOX,
      pose: { yaw: 3, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: { ...leftDone, 8: { qualityScore: 40, sharpness: 20, locked: true } },
      frameWidth: 512,
      frameHeight: 512,
      phase: "turn-right",
      centerElapsedMs: 900,
    });
    expect(lockedSkip.shouldCaptureSlot).toBeNull();

    // All 16 captured -> done
    const all16 = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, { qualityScore: 85 }]));
    const done = evaluateFaceIdFrame({
      faceCount: 1,
      mesh3d: validMesh,
      box: GOOD_BOX,
      pose: { yaw: 40, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: all16,
      frameWidth: 512,
      frameHeight: 512,
      phase: "turn-right",
      centerElapsedMs: 2000,
      locale: "pl",
    });
    expect(done.nextPhase).toBe("done");
    expect(done.allComplete).toBe(true);
    expect(done.arrow).toBe("done");
    expect(done.guidancePrompt).toBe("Skan 3D gotowy!");
  });
});

describe("evaluateNeutralExpression & legacy evaluators", () => {
  it("never relaxes single-eye blink rejection even at extreme edges", () => {
    expect(evaluateNeutralExpression(undefined).neutral).toBe(true);
    const singleBlink = evaluateNeutralExpression({ browInnerUp: 0.65, eyeBlinkLeft: 0.7, eyeBlinkRight: 0.1 }, "pl", {
      edgeRelaxed: true,
    });
    expect(singleBlink.neutral).toBe(false);
    expect(singleBlink.issues).toContain("blink");
    expect(singleBlink.issues).not.toContain("raised-brows");
  });

  it("keeps legacy evaluateCapture16Frame and evaluateGuidedSweepFrame working at ±45°", () => {
    const coreWaiting = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: CAPTURE16_SLOTS[7]!.targetYawDeg, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i, { qualityScore: 80 }])),
      consecutiveStableFrames: 1,
      locale: "pl",
    });
    expect(coreWaiting.shouldCaptureSlot).toBeNull();
    expect(coreWaiting.waitingReason).toBe("hold-steady");

    const edgeCapture = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -45, pitch: 0, roll: 0 },
      stats: EDGE_SOFT_STATS,
      capturedSlots: {},
      consecutiveStableFrames: 1,
    });
    expect(edgeCapture.shouldCaptureSlot).toBe(0);

    const start = computeGuidedSweepProgress(0, "standard", CAPTURE16_SWEEP_DURATION_MS);
    expect(start.guideYawDeg).toBe(-45);
    expect(findNearestYawSlot(-80, CAPTURE16_SLOTS).index).toBe(0);
    expect(findNearestYawSlot(80, CAPTURE16_SLOTS).index).toBe(15);

    const sweep = evaluateGuidedSweepFrame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -3, pitch: 0, roll: 0 },
      stats: GOOD_STATS,
      capturedSlots: {},
      sweepGuideYawDeg: 0,
    });
    expect(sweep.shouldCaptureSlot).toBe(7);

    const blurry = evaluateCapture16Frame({
      faceCount: 1,
      box: GOOD_BOX,
      pose: { yaw: -45, pitch: 0, roll: 0 },
      stats: BLURRY_STATS,
      capturedSlots: {},
    });
    expect(blurry.checks.sharpnessOk).toBe(false);
  });
});

describe("capture16 manifest, ZIP, worker FormData, summary, and camera errors", () => {
  it("packages 16 PNGs and manifest.json with ±45° / ±54° preset ranges into ZIP and FormData", async () => {
    const frames = Array.from({ length: 16 }, (_, i) => makeFakeFrame(15 - i));
    const fixedIso = "2026-12-27T02:30:00.000Z";

    const manifest = buildCapture16Manifest(frames, { facing: "user", createdAt: fixedIso, yawPreset: "standard" });
    expect(manifest.complete).toBe(true);
    expect(manifest.capturedCount).toBe(16);
    expect(manifest.missingSlots).toEqual([]);
    expect(manifest.contract.yawRangeDeg).toEqual([-45, 45]);
    expect(manifest.contract.resolution).toEqual([512, 512]);
    expect(manifest.contract.formField).toBe("views");

    const wideManifest = buildCapture16Manifest(frames, { facing: "user", createdAt: fixedIso, yawPreset: "wide" });
    expect(wideManifest.contract.yawRangeDeg).toEqual([-54, 54]);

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
