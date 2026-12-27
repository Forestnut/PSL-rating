/**
 * Pure 16-frame guided 3D capture engine (left profile -> front -> right profile).
 *
 * Produces deterministic `512×512` RGB PNG files named `00000.png`..`00015.png` plus a JSON
 * manifest matching both the UVFaceFusion PoC contract and `recon3dClient.ts` (`multipart/form-data`
 * field `"views"`). Completely isolated from the existing `/new` capture flow and testable in Node
 * without WebGL/WASM.
 */
import { exposureScore, sharpnessScore, type PixelStats } from "@facelab/domain/analysis/quality";
import type { HeadPose } from "@facelab/domain/analysis/types";
import type { GuidedFaceBox } from "@/lib/guidedCapture";
import { pickLocale, type Locale } from "@/lib/i18n";
import { canvasToBlob } from "@/lib/image";
import { buildZipBlob } from "@/lib/zipArchive";

export const CAPTURE16_COUNT = 16;
export const CAPTURE16_TARGET_SIZE = 512;
export const CAPTURE16_YAW_MIN = -48;
export const CAPTURE16_YAW_MAX = 48;
export const CAPTURE16_YAW_TOLERANCE_DEG = 7.5;
export const CAPTURE16_QUALITY_UPGRADE_DELTA = 6;
export const CAPTURE16_STABLE_FRAMES_CORE = 2;
export const CAPTURE16_STABLE_FRAMES_EDGE = 1;
export const CAPTURE16_SHARPNESS_MIN_CORE = 18;
export const CAPTURE16_SHARPNESS_MIN_EDGE = 11;
export const CAPTURE16_SWEEP_DURATION_MS = 7500;
export const CAPTURE16_SWEEP_UPGRADE_DELTA = 2;

export const CAPTURE16_WARMUP_MS = 1500;
export const CAPTURE16_LUMA_MIN = 52;
export const CAPTURE16_LUMA_MAX = 212;
export const CAPTURE16_OVEREXPOSED_PIXEL_THRESHOLD = 245;
export const CAPTURE16_UNDEREXPOSED_PIXEL_THRESHOLD = 20;
export const CAPTURE16_OVEREXPOSED_MAX = 0.08;
export const CAPTURE16_UNDEREXPOSED_MAX = 0.28;
export const CAPTURE16_MAX_VELOCITY_CORE = 0.38;
export const CAPTURE16_MAX_VELOCITY_EDGE = 0.48;
export const CAPTURE16_LOW_QUALITY_THRESHOLD = 58;
export const CAPTURE16_AUTONOMOUS_SHARPNESS_CORE = 22;
export const CAPTURE16_AUTONOMOUS_SHARPNESS_EDGE = 13;
export const CAPTURE16_AUTONOMOUS_UPGRADE_DELTA = 2;
export const CAPTURE16_MOTION_ANCHOR_INDICES: readonly number[] = [1, 33, 263, 61, 291, 152, 10];

export type Capture16Phase = "left" | "front" | "right";
export type Capture16Source = "auto" | "manual" | "upload";
export type Capture16Mode = "auto" | "step" | "sweep";
export type Capture16YawPresetId = "standard" | "wide";
export type ExpressionIssueId = "blink" | "mouth-open" | "smiling" | "raised-brows" | "pucker";
export type Capture16WaitingReason =
  | "done"
  | "warmup"
  | "detector-unavailable"
  | "no-face"
  | "multi-face"
  | "too-dark"
  | "too-bright"
  | "lighting"
  | "blurry"
  | "moving-too-fast"
  | "framing"
  | "expression"
  | "pitch"
  | "roll"
  | "turn-left"
  | "turn-right"
  | "hold-steady"
  | "capturing";

export interface Capture16YawPreset {
  readonly id: Capture16YawPresetId;
  readonly yawMin: number;
  readonly yawMax: number;
  readonly toleranceDeg: number;
  readonly edgeToleranceDeg: number;
  readonly labelEn: string;
  readonly labelPl: string;
}

export const CAPTURE16_YAW_PRESETS: Readonly<Record<Capture16YawPresetId, Capture16YawPreset>> = {
  standard: {
    id: "standard",
    yawMin: -48,
    yawMax: 48,
    toleranceDeg: 7.5,
    edgeToleranceDeg: 10.5,
    labelEn: "Standard ±48°",
    labelPl: "Standard ±48°",
  },
  wide: {
    id: "wide",
    yawMin: -58,
    yawMax: 58,
    toleranceDeg: 8.0,
    edgeToleranceDeg: 11.5,
    labelEn: "Wide ±58°",
    labelPl: "Szeroki ±58°",
  },
};

export interface Capture16SlotSpec {
  readonly index: number;
  readonly filename: string;
  readonly targetYawDeg: number;
  readonly minYawDeg: number;
  readonly maxYawDeg: number;
  readonly maxPitchDeg: number;
  readonly maxRollDeg: number;
  readonly isEdgeProfile: boolean;
  readonly phase: Capture16Phase;
  readonly labelEn: string;
  readonly labelPl: string;
}

export function formatCapture16Filename(index: number): string {
  return `${String(index).padStart(5, "0")}.png`;
}

function slotLabels(index: number): { phase: Capture16Phase; labelEn: string; labelPl: string } {
  if (index <= 1) return { phase: "left", labelEn: "Left profile", labelPl: "Lewy profil" };
  if (index <= 4) return { phase: "left", labelEn: "Left 3/4", labelPl: "Lewy półprofil" };
  if (index <= 6) return { phase: "front", labelEn: "Slight left", labelPl: "Lekko w lewo" };
  if (index <= 8) return { phase: "front", labelEn: "Front", labelPl: "Przód" };
  if (index <= 10) return { phase: "front", labelEn: "Slight right", labelPl: "Lekko w prawo" };
  if (index <= 13) return { phase: "right", labelEn: "Right 3/4", labelPl: "Prawy półprofil" };
  return { phase: "right", labelEn: "Right profile", labelPl: "Prawy profil" };
}

/** Builds 16 symmetric yaw slots for the selected range preset (`standard ±48°` or `wide ±58°`). */
export function buildCapture16Slots(presetId: Capture16YawPresetId = "standard"): readonly Capture16SlotSpec[] {
  const preset = CAPTURE16_YAW_PRESETS[presetId];
  const span = preset.yawMax - preset.yawMin;
  return Array.from({ length: CAPTURE16_COUNT }, (_, index) => {
    const targetYawDeg = Math.round((preset.yawMin + (span * index) / (CAPTURE16_COUNT - 1)) * 10) / 10;
    const isEdgeProfile = index <= 1 || index >= CAPTURE16_COUNT - 2;
    const tol = isEdgeProfile ? preset.edgeToleranceDeg : preset.toleranceDeg;
    // Open the outer edge bounds to ±85° so turning slightly past target never misses slot 0 or 15.
    const minYawDeg = index === 0 ? -85 : Math.round((targetYawDeg - tol) * 10) / 10;
    const maxYawDeg = index === CAPTURE16_COUNT - 1 ? 85 : Math.round((targetYawDeg + tol) * 10) / 10;
    const labels = slotLabels(index);
    return {
      index,
      filename: formatCapture16Filename(index),
      targetYawDeg,
      minYawDeg,
      maxYawDeg,
      maxPitchDeg: isEdgeProfile ? 24 : 18,
      maxRollDeg: isEdgeProfile ? 20 : 14,
      isEdgeProfile,
      ...labels,
    };
  });
}

export const CAPTURE16_SLOTS: readonly Capture16SlotSpec[] = buildCapture16Slots("standard");

export interface YawSmootherState {
  readonly samples: readonly number[];
  readonly emaYawDeg: number | null;
}

export function createYawSmootherState(): YawSmootherState {
  return { samples: [], emaYawDeg: null };
}

/** Smooths live yaw with a rolling median (outlier rejection) followed by EMA. */
export function pushYawSample(
  state: YawSmootherState,
  rawYawDeg: number,
  options: { windowSize?: number; alpha?: number } = {},
): { state: YawSmootherState; smoothedYawDeg: number | null } {
  if (!Number.isFinite(rawYawDeg)) {
    return { state, smoothedYawDeg: state.emaYawDeg };
  }
  const windowSize = Math.max(1, options.windowSize ?? 5);
  const alpha = Math.max(0.05, Math.min(1, options.alpha ?? 0.42));
  const nextSamples = [...state.samples.slice(-(windowSize - 1)), rawYawDeg];
  const sorted = [...nextSamples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5;
  const emaYawDeg = state.emaYawDeg === null ? median : state.emaYawDeg + alpha * (median - state.emaYawDeg);
  return {
    state: { samples: nextSamples, emaYawDeg },
    smoothedYawDeg: Math.round(emaYawDeg * 100) / 100,
  };
}

export interface NeutralExpressionEvaluation {
  readonly neutral: boolean;
  readonly issues: ExpressionIssueId[];
  readonly score: number;
  readonly prompt: string | null;
}

function expressionPromptFor(issue: ExpressionIssueId, locale: Locale): string {
  switch (issue) {
    case "blink":
      return pickLocale(locale, {
        en: "Keep your eyes open.",
        pl: "Otwórz oczy.",
      });
    case "mouth-open":
      return pickLocale(locale, {
        en: "Close your mouth.",
        pl: "Zamknij usta.",
      });
    case "smiling":
      return pickLocale(locale, {
        en: "Keep a neutral expression.",
        pl: "Utrzymaj neutralną minę.",
      });
    case "raised-brows":
      return pickLocale(locale, {
        en: "Relax your eyebrows.",
        pl: "Rozluźnij brwi.",
      });
    case "pucker":
      return pickLocale(locale, {
        en: "Relax your lips.",
        pl: "Rozluźnij usta.",
      });
  }
}

/** Evaluates MediaPipe blendshapes to guard against non-neutral expressions during 3D capture. */
export function evaluateNeutralExpression(
  blendshapes: Readonly<Record<string, number>> | undefined,
  locale: Locale = "en",
  options: { edgeRelaxed?: boolean } = {},
): NeutralExpressionEvaluation {
  if (!blendshapes) {
    return { neutral: true, issues: [], score: 80, prompt: null };
  }
  const edge = Boolean(options.edgeRelaxed);
  const issues: ExpressionIssueId[] = [];
  const blinkL = blendshapes.eyeBlinkLeft ?? 0;
  const blinkR = blendshapes.eyeBlinkRight ?? 0;
  if (edge ? blinkL > 0.62 && blinkR > 0.62 : blinkL > 0.52 || blinkR > 0.52) {
    issues.push("blink");
  }
  if ((blendshapes.jawOpen ?? 0) > (edge ? 0.26 : 0.22)) {
    issues.push("mouth-open");
  }
  const smileThr = edge ? 0.52 : 0.4;
  if ((blendshapes.mouthSmileLeft ?? 0) > smileThr || (blendshapes.mouthSmileRight ?? 0) > smileThr) {
    issues.push("smiling");
  }
  if (
    !edge &&
    ((blendshapes.browInnerUp ?? 0) > 0.45 ||
      (blendshapes.browOuterUpLeft ?? 0) > 0.5 ||
      (blendshapes.browOuterUpRight ?? 0) > 0.5)
  ) {
    issues.push("raised-brows");
  }
  if ((blendshapes.mouthPucker ?? 0) > (edge ? 0.52 : 0.4)) {
    issues.push("pucker");
  }
  const score = Math.max(0, Math.min(100, 100 - issues.length * 28));
  return {
    neutral: issues.length === 0,
    issues,
    score,
    prompt: issues.length > 0 ? expressionPromptFor(issues[0]!, locale) : null,
  };
}

export interface FaceQualityMetrics {
  readonly meanLuma: number;
  readonly overexposedRatio: number;
  readonly underexposedRatio: number;
  readonly contrast: number;
  readonly laplacianVariance: number;
  readonly sharpness: number;
  readonly exposure: number;
  readonly width: number;
  readonly height: number;
}

export interface LandmarkMotionState {
  readonly prevAnchors: readonly (readonly [number, number])[] | null;
  readonly prevTimestampMs: number | null;
  readonly emaVelocity: number;
}

export interface Capture16SlotSummary {
  qualityScore: number;
  sharpness?: number;
  exposure?: number;
  sampleCount?: number;
  locked?: boolean;
}

export interface Capture16FrameInput {
  faceCount: number;
  box: GuidedFaceBox | null;
  pose: HeadPose | null;
  stats: PixelStats;
  blendshapes?: Readonly<Record<string, number>>;
  capturedSlots: Readonly<Record<number, Capture16SlotSummary | undefined>>;
  focusedSlotIndex?: number | null;
  recentYawDeg?: number | null;
  detectorAvailable?: boolean;
  yawPreset?: Capture16YawPresetId;
  /** Number of consecutive ready frames observed for the matched slot (omit for stateless checks). */
  consecutiveStableFrames?: number;
  /** Elapsed time since camera stream started (enforces 1.5 s exposure warmup when provided). */
  cameraElapsedMs?: number;
  /** Face-ROI pixel metrics (overrides whole-frame stats for exposure/sharpness when provided). */
  faceMetrics?: FaceQualityMetrics | null;
  /** Normalized landmark velocity per second (motion blur gate when provided). */
  landmarkVelocity?: number | null;
  locale?: Locale;
}

export interface Capture16Checks {
  readonly faceOk: boolean;
  readonly framingOk: boolean;
  readonly lightingOk: boolean;
  readonly sharpnessOk: boolean;
  readonly neutralOk: boolean;
  readonly angleOk: boolean;
}

export interface Capture16Evaluation {
  readonly activeSlotIndex: number;
  readonly targetSlot: Capture16SlotSpec;
  readonly matchedSlotIndex: number | null;
  readonly shouldCaptureSlot: number | null;
  readonly isUpgrade: boolean;
  readonly profileAssisted: boolean;
  readonly edgeRelaxed: boolean;
  readonly requiredStableFrames: number;
  readonly waitingReason: Capture16WaitingReason;
  readonly frameQuality: number;
  readonly sharpness: number;
  readonly exposure: number;
  readonly expression: NeutralExpressionEvaluation;
  readonly checks: Capture16Checks;
  readonly turnHint: "left" | "right" | "hold" | "done";
  readonly prompt: string;
  readonly completedCount: number;
  readonly allComplete: boolean;
}

function clamp100(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function resolveSlotCounts(
  capturedSlots: Readonly<Record<number, Capture16SlotSummary | undefined>>,
  focusedSlotIndex: number | null | undefined,
  slots: readonly Capture16SlotSpec[],
): { completedCount: number; allComplete: boolean; activeSlotIndex: number; targetSlot: Capture16SlotSpec } {
  let completedCount = 0;
  let firstMissing = -1;
  for (let i = 0; i < CAPTURE16_COUNT; i++) {
    if (capturedSlots[i]) {
      completedCount += 1;
    } else if (firstMissing === -1) {
      firstMissing = i;
    }
  }
  const allComplete = completedCount >= CAPTURE16_COUNT;
  const hasValidFocus =
    typeof focusedSlotIndex === "number" &&
    Number.isInteger(focusedSlotIndex) &&
    focusedSlotIndex >= 0 &&
    focusedSlotIndex < CAPTURE16_COUNT;
  const activeSlotIndex = hasValidFocus ? focusedSlotIndex : firstMissing !== -1 ? firstMissing : CAPTURE16_COUNT - 1;
  return {
    completedCount,
    allComplete,
    activeSlotIndex,
    targetSlot: slots[activeSlotIndex]!,
  };
}

function formatYawTarget(yaw: number): string {
  const rounded = Math.round(yaw);
  return `${rounded > 0 ? "+" : ""}${rounded}°`;
}

function slotLabel(slot: Capture16SlotSpec, locale: Locale): string {
  return pickLocale(locale, { en: slot.labelEn, pl: slot.labelPl });
}

function evaluateLighting(
  stats: PixelStats,
  minSharpness = CAPTURE16_SHARPNESS_MIN_CORE,
  faceMetrics?: FaceQualityMetrics | null,
): {
  exposure: number;
  sharpness: number;
  tooDark: boolean;
  tooBright: boolean;
  lightingOk: boolean;
  sharpnessOk: boolean;
} {
  if (faceMetrics) {
    const tooDark =
      faceMetrics.meanLuma < CAPTURE16_LUMA_MIN || faceMetrics.underexposedRatio > CAPTURE16_UNDEREXPOSED_MAX;
    const tooBright =
      faceMetrics.meanLuma > CAPTURE16_LUMA_MAX || faceMetrics.overexposedRatio > CAPTURE16_OVEREXPOSED_MAX;
    const lightingOk = !tooDark && !tooBright && faceMetrics.exposure >= 40;
    const sharpnessOk = faceMetrics.sharpness >= minSharpness;
    return {
      exposure: faceMetrics.exposure,
      sharpness: faceMetrics.sharpness,
      tooDark,
      tooBright,
      lightingOk,
      sharpnessOk,
    };
  }
  const exposure = exposureScore(stats.meanLuma, stats.clippedHighlights, stats.clippedShadows);
  const sharpness = sharpnessScore(stats.laplacianVariance);
  const tooDark = stats.meanLuma < 46;
  const tooBright = stats.meanLuma > 224 || stats.clippedHighlights > 0.28;
  const lightingOk = !tooDark && !tooBright && exposure >= 38;
  const sharpnessOk = sharpness >= minSharpness;
  return { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk };
}

function matchPoseToSlot(
  pose: HeadPose,
  focusedSlotIndex: number | null | undefined,
  slots: readonly Capture16SlotSpec[],
  options: { pitchAllowanceBonus?: number; rollAllowanceBonus?: number } = {},
): { matchedSlotIndex: number | null; yawError: number } {
  if (!Number.isFinite(pose.yaw) || !Number.isFinite(pose.pitch) || !Number.isFinite(pose.roll)) {
    return { matchedSlotIndex: null, yawError: Infinity };
  }

  const candidates =
    typeof focusedSlotIndex === "number" &&
    Number.isInteger(focusedSlotIndex) &&
    focusedSlotIndex >= 0 &&
    focusedSlotIndex < CAPTURE16_COUNT
      ? [slots[focusedSlotIndex]!]
      : slots;

  const pitchBonus = options.pitchAllowanceBonus ?? 0;
  const rollBonus = options.rollAllowanceBonus ?? 0;

  let bestIdx: number | null = null;
  let bestErr = Infinity;
  for (const slot of candidates) {
    if (pose.yaw < slot.minYawDeg || pose.yaw > slot.maxYawDeg) continue;
    if (Math.abs(pose.pitch) > slot.maxPitchDeg + pitchBonus) continue;
    if (Math.abs(pose.roll) > slot.maxRollDeg + rollBonus) continue;
    const err = Math.abs(pose.yaw - slot.targetYawDeg);
    if (err < bestErr) {
      bestErr = err;
      bestIdx = slot.index;
    }
  }
  return { matchedSlotIndex: bestIdx, yawError: bestErr };
}

function evaluateFraming(box: GuidedFaceBox | null, faceOk: boolean, edgeRelaxed: boolean): boolean {
  if (!faceOk || !box) return false;
  if (edgeRelaxed) {
    return (
      box.area >= 0.025 &&
      box.area <= 0.82 &&
      box.centerX >= 0.1 &&
      box.centerX <= 0.9 &&
      box.centerY >= 0.12 &&
      box.centerY <= 0.88
    );
  }
  return (
    !box.clipped &&
    box.area >= 0.04 &&
    box.area <= 0.75 &&
    box.centerX >= 0.18 &&
    box.centerX <= 0.82 &&
    box.centerY >= 0.18 &&
    box.centerY <= 0.82
  );
}

/**
 * Evaluates one live video frame against the 16-slot guided sweep (`-48°` default or `-58°` wide preset).
 */
export function evaluateCapture16Frame(input: Capture16FrameInput): Capture16Evaluation {
  const locale: Locale = input.locale ?? "en";
  const L = <T>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const presetId: Capture16YawPresetId = input.yawPreset ?? "standard";
  const preset = CAPTURE16_YAW_PRESETS[presetId];
  const slots = presetId === "standard" ? CAPTURE16_SLOTS : buildCapture16Slots(presetId);

  const {
    faceCount,
    box,
    pose,
    stats,
    blendshapes,
    capturedSlots,
    focusedSlotIndex = null,
    recentYawDeg = null,
    detectorAvailable = true,
    consecutiveStableFrames,
    cameraElapsedMs,
    faceMetrics = null,
    landmarkVelocity = null,
  } = input;

  const { completedCount, allComplete, activeSlotIndex, targetSlot } = resolveSlotCounts(
    capturedSlots,
    focusedSlotIndex,
    slots,
  );

  const { matchedSlotIndex } = pose ? matchPoseToSlot(pose, focusedSlotIndex, slots) : { matchedSlotIndex: null };
  const matchedSlot = matchedSlotIndex !== null ? slots[matchedSlotIndex]! : null;
  const nearExtremeYaw = pose !== null && Number.isFinite(pose.yaw) && Math.abs(pose.yaw) >= preset.yawMax - 12;
  const edgeRelaxed = Boolean(targetSlot.isEdgeProfile || matchedSlot?.isEdgeProfile || nearExtremeYaw);
  const minSharpness = edgeRelaxed ? CAPTURE16_SHARPNESS_MIN_EDGE : CAPTURE16_SHARPNESS_MIN_CORE;
  const requiredStableFrames = edgeRelaxed ? CAPTURE16_STABLE_FRAMES_EDGE : CAPTURE16_STABLE_FRAMES_CORE;

  const { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk } = evaluateLighting(
    stats,
    minSharpness,
    faceMetrics,
  );
  const expression = evaluateNeutralExpression(blendshapes, locale, { edgeRelaxed });
  const maxVelocity = edgeRelaxed ? CAPTURE16_MAX_VELOCITY_EDGE : CAPTURE16_MAX_VELOCITY_CORE;
  const motionOk =
    landmarkVelocity === null || landmarkVelocity === undefined || !Number.isFinite(landmarkVelocity)
      ? true
      : landmarkVelocity <= maxVelocity;

  if (cameraElapsedMs !== undefined && cameraElapsedMs < CAPTURE16_WARMUP_MS) {
    return {
      activeSlotIndex,
      targetSlot,
      matchedSlotIndex: null,
      shouldCaptureSlot: null,
      isUpgrade: false,
      profileAssisted: false,
      edgeRelaxed,
      requiredStableFrames,
      waitingReason: "warmup",
      frameQuality: 0,
      sharpness,
      exposure,
      expression,
      checks: {
        faceOk: faceCount === 1 && box !== null,
        framingOk: evaluateFraming(box, faceCount === 1 && box !== null, edgeRelaxed),
        lightingOk,
        sharpnessOk,
        neutralOk: expression.neutral,
        angleOk: false,
      },
      turnHint: "hold",
      prompt: L("Stabilizing camera exposure…", "Stabilizowanie ostrości i ekspozycji…"),
      completedCount,
      allComplete,
    };
  }

  // Profile-lock assist when MediaPipe drops landmarks near extreme profile yaw (slots 0, 1, 14, 15).
  const assistThreshold = Math.max(30, preset.yawMax - 14);
  const isLeftAssist =
    targetSlot.index <= 1 && recentYawDeg !== null && Number.isFinite(recentYawDeg) && recentYawDeg <= -assistThreshold;
  const isRightAssist =
    targetSlot.index >= CAPTURE16_COUNT - 2 &&
    recentYawDeg !== null &&
    Number.isFinite(recentYawDeg) &&
    recentYawDeg >= assistThreshold;
  const crossedEdge =
    (!allComplete || focusedSlotIndex === activeSlotIndex) && faceCount === 0 && (isLeftAssist || isRightAssist);

  if (crossedEdge && (!capturedSlots[activeSlotIndex] || focusedSlotIndex === activeSlotIndex)) {
    const edgeLighting = evaluateLighting(stats, CAPTURE16_SHARPNESS_MIN_EDGE, faceMetrics);
    const frameQuality = clamp100(0.55 * edgeLighting.sharpness + 0.45 * edgeLighting.exposure);
    const ready = edgeLighting.lightingOk && edgeLighting.sharpnessOk && motionOk;
    return {
      activeSlotIndex,
      targetSlot,
      matchedSlotIndex: ready ? activeSlotIndex : null,
      shouldCaptureSlot: ready ? activeSlotIndex : null,
      isUpgrade: Boolean(capturedSlots[activeSlotIndex]),
      profileAssisted: true,
      edgeRelaxed: true,
      requiredStableFrames: CAPTURE16_STABLE_FRAMES_EDGE,
      waitingReason: ready ? "capturing" : !edgeLighting.lightingOk ? "lighting" : "blurry",
      frameQuality,
      sharpness: edgeLighting.sharpness,
      exposure: edgeLighting.exposure,
      expression,
      checks: {
        faceOk: true,
        framingOk: true,
        lightingOk: edgeLighting.lightingOk,
        sharpnessOk: edgeLighting.sharpnessOk,
        neutralOk: true,
        angleOk: true,
      },
      turnHint: "hold",
      prompt: ready
        ? L(
            `Profile captured (${formatYawTarget(targetSlot.targetYawDeg)}).`,
            `Profil uchwycony (${formatYawTarget(targetSlot.targetYawDeg)}).`,
          )
        : !edgeLighting.lightingOk
          ? L("Add even light on your face.", "Doświetl równomiernie twarz.")
          : L("Hold still for a moment.", "Zatrzymaj na chwilę."),
      completedCount,
      allComplete,
    };
  }

  if (!detectorAvailable) {
    return {
      activeSlotIndex,
      targetSlot,
      matchedSlotIndex: null,
      shouldCaptureSlot: null,
      isUpgrade: false,
      profileAssisted: false,
      edgeRelaxed,
      requiredStableFrames,
      waitingReason: "detector-unavailable",
      frameQuality: clamp100(0.55 * sharpness + 0.45 * exposure),
      sharpness,
      exposure,
      expression,
      checks: {
        faceOk: false,
        framingOk: false,
        lightingOk,
        sharpnessOk,
        neutralOk: expression.neutral,
        angleOk: false,
      },
      turnHint: allComplete && focusedSlotIndex == null ? "done" : "hold",
      prompt: L(
        `Tracker unavailable — tap Capture for ${slotLabel(targetSlot, locale)}.`,
        `Śledzenie niedostępne — kliknij Zrób klatkę (${slotLabel(targetSlot, locale)}).`,
      ),
      completedCount,
      allComplete,
    };
  }

  const faceOk = faceCount === 1 && box !== null;
  const framingOk = evaluateFraming(box, faceOk, edgeRelaxed);
  const angleOk = faceOk && matchedSlotIndex !== null;

  const qualityRefSlot = matchedSlot ?? targetSlot;
  const refTol = qualityRefSlot.isEdgeProfile ? preset.edgeToleranceDeg : preset.toleranceDeg;
  const yawProx = pose
    ? Math.max(0, 100 - (Math.abs(pose.yaw - qualityRefSlot.targetYawDeg) / Math.max(1, refTol)) * 42)
    : 0;
  const levelScore = pose ? Math.max(0, 100 - Math.abs(pose.pitch) * 2.2 - Math.abs(pose.roll) * 2.4) : 0;
  const frameQuality = clamp100(
    0.4 * yawProx + 0.15 * levelScore + 0.25 * sharpness + 0.1 * exposure + 0.1 * expression.score,
  );

  const readyToCapture =
    faceOk && framingOk && lightingOk && sharpnessOk && motionOk && expression.neutral && matchedSlotIndex !== null;
  const stableOk = consecutiveStableFrames === undefined || consecutiveStableFrames >= requiredStableFrames;

  let shouldCaptureSlot: number | null = null;
  let isUpgrade = false;
  if (readyToCapture && stableOk && matchedSlotIndex !== null) {
    const existing = capturedSlots[matchedSlotIndex];
    if (!existing) {
      shouldCaptureSlot = matchedSlotIndex;
      isUpgrade = false;
    } else if (focusedSlotIndex === matchedSlotIndex) {
      shouldCaptureSlot = matchedSlotIndex;
      isUpgrade = true;
    } else if (!existing.locked && frameQuality > existing.qualityScore + CAPTURE16_QUALITY_UPGRADE_DELTA) {
      shouldCaptureSlot = matchedSlotIndex;
      isUpgrade = true;
    }
  }

  let turnHint: "left" | "right" | "hold" | "done" = "hold";
  if (allComplete && focusedSlotIndex == null) {
    turnHint = "done";
  } else if (pose && Number.isFinite(pose.yaw)) {
    const delta = targetSlot.targetYawDeg - pose.yaw;
    if (Math.abs(delta) <= 5) {
      turnHint = "hold";
    } else {
      turnHint = delta < 0 ? "left" : "right";
    }
  }

  let waitingReason: Capture16WaitingReason;
  let prompt: string;
  if (allComplete && focusedSlotIndex == null) {
    waitingReason = "done";
    prompt = L("All 16 frames ready — export ZIP.", "Wszystkie 16 klatek gotowe — wyeksportuj ZIP.");
  } else if (faceCount > 1) {
    waitingReason = "multi-face";
    prompt = L("Keep only one person in frame.", "Zostaw tylko jedną osobę w kadrze.");
  } else if (!faceOk || !box) {
    waitingReason = "no-face";
    prompt = edgeRelaxed
      ? L("Turn slightly back into the oval.", "Cofnij głowę lekko w stronę owalu.")
      : L("Place your face inside the oval.", "Umieść twarz wewnątrz owalu.");
  } else if (!lightingOk) {
    if (tooDark) {
      waitingReason = "too-dark";
      prompt = L("Too dark — move to brighter light.", "Za ciemno — podejdź do światła.");
    } else if (tooBright) {
      waitingReason = "too-bright";
      prompt = L("Too bright — turn away from the window.", "Za jasno — odwróć się od okna.");
    } else {
      waitingReason = "lighting";
      prompt = L("Even out the lighting.", "Wyrównaj oświetlenie twarzy.");
    }
  } else if (!motionOk) {
    waitingReason = "moving-too-fast";
    prompt = L("Turn slower and hold your phone steady.", "Obracaj wolniej — trzymaj telefon stabilnie.");
  } else if (!sharpnessOk) {
    waitingReason = "blurry";
    prompt = L("Hold still for a moment.", "Zatrzymaj na chwilę.");
  } else if (!framingOk) {
    waitingReason = "framing";
    prompt = box.clipped
      ? L("Step back slightly.", "Odsuń się nieco dalej.")
      : box.area < 0.04
        ? L("Move a little closer.", "Podejdź nieco bliżej.")
        : box.area > 0.75
          ? L("Step back slightly.", "Odsuń się nieco dalej.")
          : L("Center your face in the oval.", "Wyśrodkuj twarz w owalu.");
  } else if (!expression.neutral && expression.prompt) {
    waitingReason = "expression";
    prompt = expression.prompt;
  } else if (shouldCaptureSlot !== null) {
    waitingReason = "capturing";
    const slot = slots[shouldCaptureSlot]!;
    prompt = isUpgrade
      ? L(`Sharpening slot ${slot.index + 1}/16.`, `Poprawiam klatkę ${slot.index + 1}/16.`)
      : L(
          `Captured ${slot.index + 1}/16 (${formatYawTarget(slot.targetYawDeg)}).`,
          `Zapisuję ${slot.index + 1}/16 (${formatYawTarget(slot.targetYawDeg)}).`,
        );
  } else if (readyToCapture && !stableOk) {
    waitingReason = "hold-steady";
    prompt = L("Hold still for a moment.", "Zatrzymaj na chwilę.");
  } else if (pose && Math.abs(pose.pitch) > targetSlot.maxPitchDeg) {
    waitingReason = "pitch";
    prompt =
      pose.pitch > 0
        ? L("Lower your chin slightly.", "Opuść lekko podbródek.")
        : L("Raise your chin slightly.", "Unieś lekko podbródek.");
  } else if (pose && Math.abs(pose.roll) > targetSlot.maxRollDeg) {
    waitingReason = "roll";
    prompt = L("Keep your head level.", "Wyprostuj głowę.");
  } else if (turnHint === "left") {
    waitingReason = "turn-left";
    prompt = L("Turn slightly left.", "Obróć lekko w lewo.");
  } else if (turnHint === "right") {
    waitingReason = "turn-right";
    prompt = L("Turn slightly right.", "Obróć lekko w prawo.");
  } else {
    waitingReason = "hold-steady";
    prompt = L("Hold still for a moment.", "Zatrzymaj na chwilę.");
  }

  return {
    activeSlotIndex,
    targetSlot,
    matchedSlotIndex,
    shouldCaptureSlot,
    isUpgrade,
    profileAssisted: false,
    edgeRelaxed,
    requiredStableFrames,
    waitingReason,
    frameQuality,
    sharpness,
    exposure,
    expression,
    checks: {
      faceOk,
      framingOk,
      lightingOk,
      sharpnessOk,
      neutralOk: expression.neutral,
      angleOk,
    },
    turnHint,
    prompt,
    completedCount,
    allComplete,
  };
}

// ---------------------------------------------------------------------------
// Guided Sweep Mode ("Płynny obrót")
// ---------------------------------------------------------------------------

export interface GuidedSweepProgress {
  readonly progress: number;
  readonly remainingMs: number;
  readonly guideYawDeg: number;
  readonly finished: boolean;
}

/** Computes moving guide angle from left (`yawMin`) through center (`0°`) to right (`yawMax`). */
export function computeGuidedSweepProgress(
  elapsedMs: number,
  yawPreset: Capture16YawPresetId = "standard",
  durationMs = CAPTURE16_SWEEP_DURATION_MS,
): GuidedSweepProgress {
  const preset = CAPTURE16_YAW_PRESETS[yawPreset];
  const safeDuration = Math.max(1000, durationMs);
  const clampedElapsed = Math.max(0, Math.min(safeDuration, elapsedMs));
  const progress = clampedElapsed / safeDuration;
  const guideYawDeg = Math.round((preset.yawMin + (preset.yawMax - preset.yawMin) * progress) * 10) / 10;
  return {
    progress,
    remainingMs: Math.max(0, safeDuration - clampedElapsed),
    guideYawDeg,
    finished: clampedElapsed >= safeDuration,
  };
}

/** Maps any finite yaw angle to the closest of the 16 yaw buckets. */
export function findNearestYawSlot(yawDeg: number, slots: readonly Capture16SlotSpec[]): Capture16SlotSpec {
  let best = slots[0]!;
  let bestErr = Infinity;
  for (const slot of slots) {
    const err = Math.abs(yawDeg - slot.targetYawDeg);
    if (err < bestErr) {
      bestErr = err;
      best = slot;
    }
  }
  return best;
}

export interface Capture16SweepFrameInput {
  faceCount: number;
  box: GuidedFaceBox | null;
  pose: HeadPose | null;
  stats: PixelStats;
  blendshapes?: Readonly<Record<string, number>>;
  capturedSlots: Readonly<Record<number, Capture16SlotSummary | undefined>>;
  recentYawDeg?: number | null;
  yawPreset?: Capture16YawPresetId;
  sweepGuideYawDeg?: number | null;
  locale?: Locale;
}

/**
 * Evaluates a frame during continuous Guided Sweep mode (`left -> center -> right`),
 * automatically filling and upgrading each of the 16 yaw buckets with the sharpest frame.
 */
export function evaluateGuidedSweepFrame(input: Capture16SweepFrameInput): Capture16Evaluation {
  const locale: Locale = input.locale ?? "en";
  const L = <T>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const presetId: Capture16YawPresetId = input.yawPreset ?? "standard";
  const preset = CAPTURE16_YAW_PRESETS[presetId];
  const slots = presetId === "standard" ? CAPTURE16_SLOTS : buildCapture16Slots(presetId);

  const {
    faceCount,
    box,
    pose,
    stats,
    blendshapes,
    capturedSlots,
    recentYawDeg = null,
    sweepGuideYawDeg = null,
  } = input;
  const { completedCount, allComplete } = resolveSlotCounts(capturedSlots, null, slots);

  const { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk } = evaluateLighting(stats, 10);
  const expression = evaluateNeutralExpression(blendshapes, locale, { edgeRelaxed: true });

  const guideSlot = sweepGuideYawDeg !== null ? findNearestYawSlot(sweepGuideYawDeg, slots) : null;
  const hasPose =
    pose !== null && Number.isFinite(pose.yaw) && Number.isFinite(pose.pitch) && Number.isFinite(pose.roll);

  // Assist outer edge slots when landmarks drop near extreme yaw during the sweep.
  const assistThreshold = Math.max(30, preset.yawMax - 14);
  if (
    faceCount === 0 &&
    recentYawDeg !== null &&
    Number.isFinite(recentYawDeg) &&
    Math.abs(recentYawDeg) >= assistThreshold
  ) {
    const assistSlot = recentYawDeg < 0 ? slots[0]! : slots[CAPTURE16_COUNT - 1]!;
    const existing = capturedSlots[assistSlot.index];
    const frameQuality = clamp100(0.6 * sharpness + 0.4 * exposure);
    const shouldWrite =
      lightingOk &&
      sharpnessOk &&
      !existing?.locked &&
      (!existing || frameQuality > existing.qualityScore + CAPTURE16_SWEEP_UPGRADE_DELTA);
    return {
      activeSlotIndex: assistSlot.index,
      targetSlot: guideSlot ?? assistSlot,
      matchedSlotIndex: lightingOk && sharpnessOk ? assistSlot.index : null,
      shouldCaptureSlot: shouldWrite ? assistSlot.index : null,
      isUpgrade: Boolean(existing),
      profileAssisted: true,
      edgeRelaxed: true,
      requiredStableFrames: 1,
      waitingReason: shouldWrite ? "capturing" : "turn-right",
      frameQuality,
      sharpness,
      exposure,
      expression,
      checks: { faceOk: true, framingOk: true, lightingOk, sharpnessOk, neutralOk: true, angleOk: true },
      turnHint: recentYawDeg < 0 ? "right" : "left",
      prompt: shouldWrite
        ? L("Edge captured — keep rotating smoothly.", "Profil złapany — obracaj się płynnie dalej.")
        : L("Rotate smoothly across the arc.", "Obracaj głowę płynnie po łuku."),
      completedCount,
      allComplete,
    };
  }

  const faceOk = faceCount === 1 && box !== null && hasPose;
  const framingOk = evaluateFraming(box, faceOk, true);
  const bucketSlot = hasPose ? findNearestYawSlot(pose!.yaw, slots) : (guideSlot ?? slots[0]!);
  const pitchOk = !hasPose || Math.abs(pose!.pitch) <= 26;
  const rollOk = !hasPose || Math.abs(pose!.roll) <= 22;
  const angleOk = faceOk && pitchOk && rollOk;

  const yawProx = hasPose ? Math.max(0, 100 - Math.abs(pose!.yaw - bucketSlot.targetYawDeg) * 5) : 0;
  const frameQuality = clamp100(0.3 * yawProx + 0.45 * sharpness + 0.15 * exposure + 0.1 * expression.score);

  let shouldCaptureSlot: number | null = null;
  let isUpgrade = false;
  if (faceOk && framingOk && lightingOk && sharpnessOk && expression.neutral && angleOk) {
    const existing = capturedSlots[bucketSlot.index];
    if (!existing) {
      shouldCaptureSlot = bucketSlot.index;
      isUpgrade = false;
    } else if (!existing.locked) {
      const betterQuality = frameQuality > existing.qualityScore + CAPTURE16_SWEEP_UPGRADE_DELTA;
      const sharperNearCenter =
        sharpness > (existing.sharpness ?? 0) + 4 && Math.abs(pose!.yaw - bucketSlot.targetYawDeg) <= 5;
      if (betterQuality || sharperNearCenter) {
        shouldCaptureSlot = bucketSlot.index;
        isUpgrade = true;
      }
    }
  }

  let turnHint: "left" | "right" | "hold" | "done" = "right";
  if (allComplete) {
    turnHint = "done";
  } else if (hasPose && sweepGuideYawDeg !== null) {
    const delta = sweepGuideYawDeg - pose!.yaw;
    turnHint = Math.abs(delta) <= 5 ? "hold" : delta < 0 ? "left" : "right";
  }

  let waitingReason: Capture16WaitingReason;
  let prompt: string;
  if (allComplete) {
    waitingReason = "done";
    prompt = L(
      "All 16 buckets filled — keeping sharpest frames.",
      "Wszystkie 16 slotów pełne — dobieram najostrzejsze.",
    );
  } else if (!faceOk) {
    waitingReason = "no-face";
    prompt = L("Keep your face in the oval while turning.", "Trzymaj twarz w owalu podczas obrotu.");
  } else if (!lightingOk) {
    waitingReason = tooDark ? "too-dark" : tooBright ? "too-bright" : "lighting";
    prompt = L("Keep your face evenly lit.", "Utrzymaj równe światło na twarzy.");
  } else if (!sharpnessOk) {
    waitingReason = "blurry";
    prompt = L("Rotate slightly slower.", "Obracaj głowę nieco wolniej.");
  } else if (!expression.neutral && expression.prompt) {
    waitingReason = "expression";
    prompt = expression.prompt;
  } else if (!pitchOk) {
    waitingReason = "pitch";
    prompt = L("Keep your chin level.", "Trzymaj brodę na stałym poziomie.");
  } else if (!rollOk) {
    waitingReason = "roll";
    prompt = L("Keep your head upright.", "Trzymaj głowę prosto.");
  } else {
    waitingReason = turnHint === "left" ? "turn-left" : "turn-right";
    prompt =
      turnHint === "left"
        ? L("Rotate smoothly toward the left.", "Obracaj płynnie głowę w lewo.")
        : L("Rotate smoothly toward the right.", "Obracaj płynnie głowę w prawo.");
  }

  return {
    activeSlotIndex: bucketSlot.index,
    targetSlot: guideSlot ?? bucketSlot,
    matchedSlotIndex: angleOk ? bucketSlot.index : null,
    shouldCaptureSlot,
    isUpgrade,
    profileAssisted: false,
    edgeRelaxed: true,
    requiredStableFrames: 1,
    waitingReason,
    frameQuality,
    sharpness,
    exposure,
    expression,
    checks: {
      faceOk,
      framingOk,
      lightingOk,
      sharpnessOk,
      neutralOk: expression.neutral,
      angleOk,
    },
    turnHint,
    prompt,
    completedCount,
    allComplete,
  };
}

// ---------------------------------------------------------------------------
// Autonomous Face ID Engine (Natural camera + Quality Gate + Best-of-N)
// ---------------------------------------------------------------------------

/**
 * Builds natural HD getUserMedia constraints without forcing a square aspectRatio
 * (forcing 1:1 triggers aggressive digital zoom/crop on Android Chrome front cameras).
 */
export function buildCapture16CameraConstraints(
  facing: "user" | "environment",
  viewport?: { width: number; height: number },
): MediaStreamConstraints[] {
  const isPortrait = Boolean(viewport && viewport.height > viewport.width);
  if (isPortrait) {
    return [
      { video: { facingMode: { ideal: facing }, width: { ideal: 720 }, height: { ideal: 1280 } }, audio: false },
      { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: { facingMode: facing }, audio: false },
      { video: true, audio: false },
    ];
  }
  return [
    { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
    { video: { facingMode: facing }, audio: false },
    { video: true, audio: false },
  ];
}

/** Computes a normalized face bounding box directly from MediaPipe 468-pt `mesh3d` coordinates. */
export function faceBoxFromMesh3d(
  mesh3d: readonly (readonly [number, number, number])[] | undefined,
): GuidedFaceBox | null {
  if (!mesh3d || mesh3d.length < 40) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of mesh3d) {
    const x = pt[0];
    const y = pt[1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  const edge = 0.015;
  return {
    width,
    height,
    area: width * height,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    clipped: minX < edge || minY < edge || maxX > 1 - edge || maxY > 1 - edge,
  };
}

/** Computes Rec.709 exposure, over/underexposed ratios (>245 / <20), contrast, and Laplacian sharpness inside a face ROI. */
export function analyzeFaceRegionPixels(rgba: Uint8ClampedArray, width: number, height: number): FaceQualityMetrics {
  const count = width * height;
  if (count <= 0 || rgba.length < count * 4) {
    return {
      meanLuma: 0,
      overexposedRatio: 0,
      underexposedRatio: 1,
      contrast: 0,
      laplacianVariance: 0,
      sharpness: 0,
      exposure: 0,
      width: Math.max(0, width),
      height: Math.max(0, height),
    };
  }
  const gray = new Float32Array(count);
  let sum = 0;
  let overexposed = 0;
  let underexposed = 0;
  for (let i = 0; i < count; i++) {
    const r = rgba[i * 4] ?? 0;
    const g = rgba[i * 4 + 1] ?? 0;
    const b = rgba[i * 4 + 2] ?? 0;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    gray[i] = luma;
    sum += luma;
    if (luma > CAPTURE16_OVEREXPOSED_PIXEL_THRESHOLD) overexposed += 1;
    if (luma < CAPTURE16_UNDEREXPOSED_PIXEL_THRESHOLD) underexposed += 1;
  }
  const meanLuma = sum / count;
  let varSum = 0;
  for (let i = 0; i < count; i++) {
    const d = gray[i]! - meanLuma;
    varSum += d * d;
  }
  const contrast = Math.sqrt(varSum / count);

  let lapSum = 0;
  let lapSq = 0;
  let lapCount = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = 4 * gray[i]! - gray[i - 1]! - gray[i + 1]! - gray[i - width]! - gray[i + width]!;
      lapSum += lap;
      lapSq += lap * lap;
      lapCount += 1;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const laplacianVariance = Math.max(0, lapCount > 0 ? lapSq / lapCount - lapMean * lapMean : 0);
  const overexposedRatio = overexposed / count;
  const underexposedRatio = underexposed / count;

  return {
    meanLuma,
    overexposedRatio,
    underexposedRatio,
    contrast,
    laplacianVariance,
    sharpness: sharpnessScore(laplacianVariance),
    exposure: exposureScore(meanLuma, overexposedRatio, underexposedRatio),
    width,
    height,
  };
}

/** Samples live `<video>` pixels strictly inside the detected face bounding box (inset 6% per side). */
export function sampleFaceRegionStats(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement | null,
  faceBox: GuidedFaceBox | null,
): FaceQualityMetrics | null {
  if (!canvas || video.videoWidth <= 0 || video.videoHeight <= 0) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;

  let nx0 = 0.25;
  let ny0 = 0.2;
  let nw = 0.5;
  let nh = 0.55;
  if (faceBox && faceBox.width > 0.05 && faceBox.height > 0.05) {
    const insetX = faceBox.width * 0.06;
    const insetY = faceBox.height * 0.06;
    nx0 = Math.max(0, faceBox.centerX - faceBox.width / 2 + insetX);
    ny0 = Math.max(0, faceBox.centerY - faceBox.height / 2 + insetY);
    nw = Math.max(0.05, Math.min(1 - nx0, faceBox.width - insetX * 2));
    nh = Math.max(0.05, Math.min(1 - ny0, faceBox.height - insetY * 2));
  }

  const sx = Math.max(0, Math.min(vw - 8, Math.round(nx0 * vw)));
  const sy = Math.max(0, Math.min(vh - 8, Math.round(ny0 * vh)));
  const sw = Math.max(8, Math.min(vw - sx, Math.round(nw * vw)));
  const sh = Math.max(8, Math.min(vh - sy, Math.round(nh * vh)));

  const target = 128;
  if (canvas.width !== target || canvas.height !== target) {
    canvas.width = target;
    canvas.height = target;
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, target, target);
  const rgba = ctx.getImageData(0, 0, target, target).data;
  return analyzeFaceRegionPixels(rgba, target, target);
}

export function createLandmarkMotionState(): LandmarkMotionState {
  return { prevAnchors: null, prevTimestampMs: null, emaVelocity: 0 };
}

/** Extracts normalized 2D motion anchors from MediaPipe `mesh3d` (nose, eyes, mouth, chin, forehead). */
export function extractMotionAnchors(
  mesh3d: readonly (readonly [number, number, number])[] | undefined,
): (readonly [number, number])[] | null {
  if (!mesh3d || mesh3d.length < 300) return null;
  const anchors: (readonly [number, number])[] = [];
  for (const idx of CAPTURE16_MOTION_ANCHOR_INDICES) {
    const pt = mesh3d[idx];
    if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      anchors.push([pt[0], pt[1]]);
    }
  }
  return anchors.length >= 3 ? anchors : null;
}

/** Computes EMA-smoothed landmark displacement velocity (normalized frame units / second). */
export function updateLandmarkMotion(
  prev: LandmarkMotionState,
  anchors: readonly (readonly [number, number])[] | null,
  timestampMs: number,
  alpha = 0.5,
): { state: LandmarkMotionState; velocityPerSec: number } {
  if (!anchors || anchors.length < 3 || !Number.isFinite(timestampMs)) {
    return { state: createLandmarkMotionState(), velocityPerSec: 0 };
  }
  if (!prev.prevAnchors || prev.prevTimestampMs === null || prev.prevAnchors.length !== anchors.length) {
    return {
      state: { prevAnchors: anchors, prevTimestampMs: timestampMs, emaVelocity: 0 },
      velocityPerSec: 0,
    };
  }
  const dtSec = Math.max(0.015, (timestampMs - prev.prevTimestampMs) / 1000);
  let distSum = 0;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i]!;
    const b = prev.prevAnchors[i]!;
    distSum += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  const rawVelocity = distSum / anchors.length / dtSec;
  const clampedAlpha = Math.max(0.05, Math.min(1, alpha));
  const emaVelocity = prev.emaVelocity + clampedAlpha * (rawVelocity - prev.emaVelocity);
  return {
    state: { prevAnchors: anchors, prevTimestampMs: timestampMs, emaVelocity },
    velocityPerSec: Math.round(emaVelocity * 1000) / 1000,
  };
}

export type AutonomousScanPhase =
  "idle" | "warmup" | "center" | "sweep-left" | "sweep-right" | "fill-gaps" | "complete";
export type AutonomousArrow = "center" | "left" | "right" | "done";

export interface AutonomousScanFrameInput {
  faceCount: number;
  box: GuidedFaceBox | null;
  pose: HeadPose | null;
  faceMetrics: FaceQualityMetrics | null;
  landmarkVelocity: number | null;
  cameraElapsedMs: number;
  blendshapes?: Readonly<Record<string, number>>;
  capturedSlots: Readonly<Record<number, Capture16SlotSummary | undefined>>;
  yawPreset?: Capture16YawPresetId;
  visitedLeftEdge?: boolean;
  visitedRightEdge?: boolean;
  recentYawDeg?: number | null;
  locale?: Locale;
}

export interface AutonomousScanEvaluation extends Capture16Evaluation {
  readonly phase: AutonomousScanPhase;
  readonly arrow: AutonomousArrow;
  readonly motionOk: boolean;
  readonly warmupDone: boolean;
  readonly qualityBreakdown: {
    readonly sharpness: number;
    readonly exposure: number;
    readonly stillness: number;
    readonly framing: number;
    readonly expression: number;
  };
  readonly weakOrMissingSlots: number[];
}

/**
 * Evaluates a frame in autonomous Apple Face ID-style capture mode.
 *
 * Enforces:
 * 1. 1.5s exposure/focus warmup after camera start.
 * 2. Face-ROI anti-overexposure (>245) and anti-underexposure (<20) gate.
 * 3. Motion-blur gate (landmarkVelocity + Laplacian sharpness).
 * 4. Best-of-N continuous replacement across all 16 yaw buckets.
 * 5. Automatic guidance back to any empty or low-quality yaw range.
 */
export function evaluateAutonomousScanFrame(input: AutonomousScanFrameInput): AutonomousScanEvaluation {
  const locale: Locale = input.locale ?? "en";
  const L = <T>(en: T, pl: T): T => pickLocale(locale, { en, pl });
  const presetId: Capture16YawPresetId = input.yawPreset ?? "standard";
  const preset = CAPTURE16_YAW_PRESETS[presetId];
  const slots = presetId === "standard" ? CAPTURE16_SLOTS : buildCapture16Slots(presetId);

  const {
    faceCount,
    box,
    pose,
    faceMetrics,
    landmarkVelocity,
    cameraElapsedMs,
    blendshapes,
    capturedSlots,
    visitedLeftEdge = false,
    visitedRightEdge = false,
    recentYawDeg = null,
  } = input;

  let completedCount = 0;
  const weakOrMissingSlots: number[] = [];
  for (let i = 0; i < CAPTURE16_COUNT; i++) {
    const entry = capturedSlots[i];
    if (entry) {
      completedCount += 1;
      if (!entry.locked && entry.qualityScore < CAPTURE16_LOW_QUALITY_THRESHOLD) {
        weakOrMissingSlots.push(i);
      }
    } else {
      weakOrMissingSlots.push(i);
    }
  }
  const allComplete = completedCount >= CAPTURE16_COUNT && weakOrMissingSlots.length === 0;

  const hasPose =
    pose !== null && Number.isFinite(pose.yaw) && Number.isFinite(pose.pitch) && Number.isFinite(pose.roll);
  const currentYaw = hasPose ? pose!.yaw : (recentYawDeg ?? 0);

  const hasCenterLock = Boolean(
    (capturedSlots[7] && capturedSlots[7].qualityScore >= CAPTURE16_LOW_QUALITY_THRESHOLD) ||
    (capturedSlots[8] && capturedSlots[8].qualityScore >= CAPTURE16_LOW_QUALITY_THRESHOLD),
  );
  const leftCovered = visitedLeftEdge || Array.from({ length: 4 }, (_, i) => i).some((i) => Boolean(capturedSlots[i]));
  const rightCovered =
    visitedRightEdge || Array.from({ length: 4 }, (_, i) => 12 + i).some((i) => Boolean(capturedSlots[i]));

  const warmupDone = cameraElapsedMs >= CAPTURE16_WARMUP_MS && faceMetrics !== null;

  let phase: AutonomousScanPhase;
  let arrow: AutonomousArrow;
  let targetSlot: Capture16SlotSpec;

  if (allComplete) {
    phase = "complete";
    arrow = "done";
    targetSlot = slots[7]!;
  } else if (!warmupDone) {
    phase = "warmup";
    arrow = "center";
    targetSlot = slots[7]!;
  } else if (!hasCenterLock) {
    phase = "center";
    arrow = "center";
    targetSlot = slots[7]!;
  } else if (!leftCovered) {
    phase = "sweep-left";
    arrow = "left";
    targetSlot = slots[0]!;
  } else if (!rightCovered) {
    phase = "sweep-right";
    arrow = "right";
    targetSlot = slots[CAPTURE16_COUNT - 1]!;
  } else {
    phase = "fill-gaps";
    // Pick nearest empty or low-quality slot so arrow guides straight back to that angle.
    let best = slots[weakOrMissingSlots[0] ?? 7]!;
    let bestDist = Infinity;
    for (const idx of weakOrMissingSlots) {
      const candidate = slots[idx]!;
      const dist = Math.abs(candidate.targetYawDeg - currentYaw);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
    targetSlot = best;
    const delta = best.targetYawDeg - currentYaw;
    arrow = Math.abs(delta) <= 4 ? "center" : delta < 0 ? "left" : "right";
  }

  const bucketSlot = hasPose ? findNearestYawSlot(pose!.yaw, slots) : targetSlot;
  const edgeRelaxed = Boolean(bucketSlot.isEdgeProfile || Math.abs(currentYaw) >= preset.yawMax - 12);
  const minSharpness = edgeRelaxed ? CAPTURE16_AUTONOMOUS_SHARPNESS_EDGE : CAPTURE16_AUTONOMOUS_SHARPNESS_CORE;
  const maxVelocity = edgeRelaxed ? CAPTURE16_MAX_VELOCITY_EDGE : CAPTURE16_MAX_VELOCITY_CORE;

  const fallbackStats: PixelStats = {
    laplacianVariance: faceMetrics?.laplacianVariance ?? 0,
    meanLuma: faceMetrics?.meanLuma ?? 0,
    clippedHighlights: faceMetrics?.overexposedRatio ?? 0,
    clippedShadows: faceMetrics?.underexposedRatio ?? 1,
    contrast: faceMetrics?.contrast ?? 0,
    width: faceMetrics?.width ?? 0,
    height: faceMetrics?.height ?? 0,
  };
  const { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk } = evaluateLighting(
    fallbackStats,
    minSharpness,
    faceMetrics,
  );
  const expression = evaluateNeutralExpression(blendshapes, locale, { edgeRelaxed });
  const vel = landmarkVelocity !== null && Number.isFinite(landmarkVelocity) ? Math.max(0, landmarkVelocity) : 0;
  const motionOk = vel <= maxVelocity;
  const stillness = clamp100(100 - (vel / Math.max(0.05, maxVelocity * 1.4)) * 100);

  const faceOk = faceCount === 1 && box !== null && hasPose;
  const framingOk = evaluateFraming(box, faceOk, edgeRelaxed);
  const pitchOk = !hasPose || Math.abs(pose!.pitch) <= (edgeRelaxed ? 24 : 18);
  const rollOk = !hasPose || Math.abs(pose!.roll) <= (edgeRelaxed ? 20 : 15);
  const angleOk = faceOk && pitchOk && rollOk;

  const yawProx = hasPose ? Math.max(0, 100 - Math.abs(pose!.yaw - bucketSlot.targetYawDeg) * 5.5) : 0;
  const centeringScore = box ? clamp100(100 - (Math.hypot(box.centerX - 0.5, box.centerY - 0.5) / 0.45) * 100) : 0;
  const framingScore = clamp100(0.6 * yawProx + 0.4 * centeringScore);

  const frameQuality = clamp100(
    0.32 * sharpness + 0.22 * exposure + 0.18 * stillness + 0.16 * framingScore + 0.12 * expression.score,
  );

  // Best-of-N capture decision: write empty slot immediately or upgrade unlocked slot with a better/sharper shot.
  let shouldCaptureSlot: number | null = null;
  let isUpgrade = false;
  if (warmupDone && faceOk && framingOk && lightingOk && sharpnessOk && motionOk && expression.neutral && angleOk) {
    const existing = capturedSlots[bucketSlot.index];
    if (!existing) {
      shouldCaptureSlot = bucketSlot.index;
      isUpgrade = false;
    } else if (!existing.locked) {
      const betterOverall = frameQuality > existing.qualityScore + CAPTURE16_AUTONOMOUS_UPGRADE_DELTA;
      const muchSharper = sharpness > (existing.sharpness ?? 0) + 5 && exposure >= 55;
      if (betterOverall || muchSharper) {
        shouldCaptureSlot = bucketSlot.index;
        isUpgrade = true;
      }
    }
  }

  let waitingReason: Capture16WaitingReason;
  let prompt: string;
  if (allComplete) {
    waitingReason = "done";
    prompt = L("Scan complete — building your 3D model.", "Skan gotowy — przygotowuję model 3D.");
  } else if (!warmupDone) {
    waitingReason = "warmup";
    prompt = L("Hold steady — adjusting camera focus & exposure…", "Stabilizowanie ostrości i ekspozycji…");
  } else if (faceCount > 1) {
    waitingReason = "multi-face";
    prompt = L("Only one person in frame.", "Zostaw tylko jedną osobę w kadrze.");
  } else if (!faceOk || !box) {
    waitingReason = "no-face";
    prompt = edgeRelaxed
      ? L("Turn slightly back toward the oval.", "Cofnij głowę lekko w stronę owalu.")
      : L("Place your face inside the oval.", "Umieść twarz wewnątrz owalu.");
  } else if (!lightingOk) {
    if (tooBright) {
      waitingReason = "too-bright";
      prompt = L("Too bright — turn away from the window.", "Za jasno — odwróć się od okna.");
    } else if (tooDark) {
      waitingReason = "too-dark";
      prompt = L("Too dark — move to brighter light.", "Za ciemno — podejdź do światła.");
    } else {
      waitingReason = "lighting";
      prompt = L("Even out the light on your face.", "Wyrównaj światło na twarzy.");
    }
  } else if (!motionOk) {
    waitingReason = "moving-too-fast";
    prompt = L("Turn slower — keep your phone steady.", "Obracaj wolniej — trzymaj telefon stabilnie.");
  } else if (!sharpnessOk) {
    waitingReason = "blurry";
    prompt = L("Keep your phone steady — image is blurry.", "Trzymaj telefon stabilnie — obraz rozmyty.");
  } else if (!framingOk) {
    waitingReason = "framing";
    prompt = box.clipped
      ? L("Move slightly back from the camera.", "Odsuń telefon nieco dalej.")
      : box.area < 0.04
        ? L("Move a little closer.", "Podejdź nieco bliżej.")
        : L("Center your face in the oval.", "Wyśrodkuj twarz w owalu.");
  } else if (!expression.neutral && expression.prompt) {
    waitingReason = "expression";
    prompt = expression.prompt;
  } else if (!pitchOk) {
    waitingReason = "pitch";
    prompt =
      pose!.pitch > 0
        ? L("Lower your chin slightly.", "Opuść lekko podbródek.")
        : L("Raise your chin slightly.", "Unieś lekko podbródek.");
  } else if (!rollOk) {
    waitingReason = "roll";
    prompt = L("Keep your head straight.", "Trzymaj głowę prosto.");
  } else if (phase === "center") {
    waitingReason = "hold-steady";
    prompt = L("Look straight at the camera.", "Patrz prosto w kamerę.");
  } else if (phase === "sweep-left") {
    waitingReason = "turn-left";
    prompt = L("Slowly turn your head to the left.", "Powoli obróć głowę w lewo.");
  } else if (phase === "sweep-right") {
    waitingReason = "turn-right";
    prompt = L("Slowly turn your head to the right.", "Powoli obróć głowę w prawo.");
  } else if (arrow === "left") {
    waitingReason = "turn-left";
    prompt = L(
      `Fill gap on the left (${formatYawTarget(targetSlot.targetYawDeg)}).`,
      `Uzupełnij ujęcie po lewej (${formatYawTarget(targetSlot.targetYawDeg)}).`,
    );
  } else if (arrow === "right") {
    waitingReason = "turn-right";
    prompt = L(
      `Fill gap on the right (${formatYawTarget(targetSlot.targetYawDeg)}).`,
      `Uzupełnij ujęcie po prawej (${formatYawTarget(targetSlot.targetYawDeg)}).`,
    );
  } else {
    waitingReason = shouldCaptureSlot !== null ? "capturing" : "hold-steady";
    prompt = L("Hold still for a moment.", "Zatrzymaj na chwilę.");
  }

  const turnHint: "left" | "right" | "hold" | "done" = arrow === "done" ? "done" : arrow === "center" ? "hold" : arrow;

  return {
    activeSlotIndex: targetSlot.index,
    targetSlot,
    matchedSlotIndex: angleOk ? bucketSlot.index : null,
    shouldCaptureSlot,
    isUpgrade,
    profileAssisted: false,
    edgeRelaxed,
    requiredStableFrames: 1,
    waitingReason,
    frameQuality,
    sharpness,
    exposure,
    expression,
    checks: {
      faceOk,
      framingOk,
      lightingOk,
      sharpnessOk,
      neutralOk: expression.neutral,
      angleOk,
    },
    turnHint,
    prompt,
    completedCount,
    allComplete,
    phase,
    arrow,
    motionOk,
    warmupDone,
    qualityBreakdown: {
      sharpness,
      exposure,
      stillness,
      framing: framingScore,
      expression: expression.score,
    },
    weakOrMissingSlots,
  };
}

/** Computes a centered square crop inside any rectangular video or image frame. */
export function computeCenterSquareCrop(width: number, height: number): { sx: number; sy: number; size: number } {
  const safeW = Math.max(0, width);
  const safeH = Math.max(0, height);
  const size = Math.min(safeW, safeH);
  return {
    sx: Math.round((safeW - size) / 2),
    sy: Math.round((safeH - size) / 2),
    size: Math.round(size),
  };
}

/**
 * Computes a face-centered square crop with generous head/neck headroom inside any camera frame.
 * Falls back to `computeCenterSquareCrop` when no face bounding box is available.
 */
export function computeFaceSquareCrop(
  frameWidth: number,
  frameHeight: number,
  faceBox: GuidedFaceBox | null,
  paddingFactor = 1.95,
): { sx: number; sy: number; size: number } {
  const safeW = Math.max(0, frameWidth);
  const safeH = Math.max(0, frameHeight);
  if (!faceBox || faceBox.width <= 0 || faceBox.height <= 0 || safeW <= 0 || safeH <= 0) {
    return computeCenterSquareCrop(safeW, safeH);
  }
  const maxSquare = Math.min(safeW, safeH);
  const boxW = faceBox.width * safeW;
  const boxH = faceBox.height * safeH;
  const desired = Math.max(boxW, boxH) * Math.max(1.2, paddingFactor);
  const side = Math.round(Math.max(Math.min(maxSquare, 160), Math.min(maxSquare, desired)));

  // Slight upward bias leaves clean space for hair/forehead plus jawline/neck.
  const cx = faceBox.centerX * safeW;
  const cy = (faceBox.centerY - faceBox.height * 0.06) * safeH;
  const sx = Math.round(Math.max(0, Math.min(safeW - side, cx - side / 2)));
  const sy = Math.round(Math.max(0, Math.min(safeH - side, cy - side / 2)));
  return { sx, sy, size: side };
}

/** Captures an unmirrored square `512×512` PNG blob cropped around the detected face (or center fallback). */
export async function captureVideoSquarePng(
  video: HTMLVideoElement,
  size = CAPTURE16_TARGET_SIZE,
  faceBox?: GuidedFaceBox | null,
): Promise<{ blob: Blob; width: number; height: number }> {
  const { sx, sy, size: cropSize } = computeFaceSquareCrop(video.videoWidth, video.videoHeight, faceBox ?? null);
  if (cropSize <= 0) {
    throw new Error("Video frame is not ready yet.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(video, sx, sy, cropSize, cropSize, 0, 0, size, size);
  const blob = await canvasToBlob(canvas, "image/png");
  return { blob, width: size, height: size };
}

/** Converts an uploaded image file into a center-square `512×512` PNG blob for fallback/offline testing. */
export async function imageFileToSquarePng(
  file: File,
  size = CAPTURE16_TARGET_SIZE,
): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  try {
    const { sx, sy, size: cropSize } = computeCenterSquareCrop(bitmap.width, bitmap.height);
    if (cropSize <= 0) {
      throw new Error(`Image ${file.name} has invalid dimensions.`);
    }
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context is unavailable.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, sx, sy, cropSize, cropSize, 0, 0, size, size);
    const blob = await canvasToBlob(canvas, "image/png");
    return { blob, width: size, height: size };
  } finally {
    bitmap.close();
  }
}

export interface Captured16Frame {
  readonly slotIndex: number;
  readonly filename: string;
  readonly blob: Blob;
  readonly previewUrl: string;
  readonly width: number;
  readonly height: number;
  readonly sizeBytes: number;
  readonly targetYawDeg: number;
  readonly measuredPose: HeadPose | null;
  readonly neutralExpression: boolean;
  readonly expressionIssues: ExpressionIssueId[];
  readonly qualityScore: number;
  readonly sharpness: number;
  readonly exposure: number;
  readonly source: Capture16Source;
  readonly capturedAt: number;
  readonly sampleCount?: number;
  readonly locked?: boolean;
}

export interface Capture16ManifestEntry {
  readonly index: number;
  readonly filename: string;
  readonly phase: Capture16Phase;
  readonly targetYawDeg: number;
  readonly measuredPose: HeadPose | null;
  readonly width: number;
  readonly height: number;
  readonly sizeBytes: number;
  readonly mimeType: "image/png";
  readonly neutralExpression: boolean;
  readonly expressionIssues: ExpressionIssueId[];
  readonly qualityScore: number;
  readonly sharpness: number;
  readonly exposure: number;
  readonly source: Capture16Source;
  readonly sampleCount?: number;
  readonly capturedAt: string;
}

export interface Capture16Manifest {
  readonly schemaVersion: 1;
  readonly createdAt: string;
  readonly complete: boolean;
  readonly capturedCount: number;
  readonly expectedViews: number;
  readonly facing: "user" | "environment";
  readonly contract: {
    readonly resolution: [number, number];
    readonly fileExtension: ".png";
    readonly mimeType: "image/png";
    readonly colorOrder: "RGB";
    readonly formField: "views";
    readonly yawRangeDeg: [number, number];
    readonly sweepOrder: "left-to-front-to-right";
  };
  readonly missingSlots: number[];
  readonly views: Capture16ManifestEntry[];
}

export function sortCapture16Frames(frames: readonly Captured16Frame[]): Captured16Frame[] {
  return [...frames].sort((a, b) => a.slotIndex - b.slotIndex);
}

/** Builds a deterministic JSON manifest describing all captured frames and the 3D worker contract. */
export function buildCapture16Manifest(
  frames: readonly Captured16Frame[],
  meta: { facing?: "user" | "environment"; createdAt?: string; yawPreset?: Capture16YawPresetId } = {},
): Capture16Manifest {
  const presetId: Capture16YawPresetId = meta.yawPreset ?? "standard";
  const preset = CAPTURE16_YAW_PRESETS[presetId];
  const slots = presetId === "standard" ? CAPTURE16_SLOTS : buildCapture16Slots(presetId);
  const sorted = sortCapture16Frames(frames);
  const present = new Set(sorted.map((f) => f.slotIndex));
  const missingSlots: number[] = [];
  for (let i = 0; i < CAPTURE16_COUNT; i++) {
    if (!present.has(i)) missingSlots.push(i);
  }
  return {
    schemaVersion: 1,
    createdAt: meta.createdAt ?? new Date().toISOString(),
    complete: missingSlots.length === 0,
    capturedCount: sorted.length,
    expectedViews: CAPTURE16_COUNT,
    facing: meta.facing ?? "user",
    contract: {
      resolution: [CAPTURE16_TARGET_SIZE, CAPTURE16_TARGET_SIZE],
      fileExtension: ".png",
      mimeType: "image/png",
      colorOrder: "RGB",
      formField: "views",
      yawRangeDeg: [preset.yawMin, preset.yawMax],
      sweepOrder: "left-to-front-to-right",
    },
    missingSlots,
    views: sorted.map((frame) => {
      const slot = slots[frame.slotIndex]!;
      return {
        index: frame.slotIndex,
        filename: frame.filename,
        phase: slot.phase,
        targetYawDeg: frame.targetYawDeg,
        measuredPose: frame.measuredPose,
        width: frame.width,
        height: frame.height,
        sizeBytes: frame.sizeBytes,
        mimeType: "image/png",
        neutralExpression: frame.neutralExpression,
        expressionIssues: [...frame.expressionIssues],
        qualityScore: frame.qualityScore,
        sharpness: frame.sharpness,
        exposure: frame.exposure,
        source: frame.source,
        ...(frame.sampleCount !== undefined ? { sampleCount: frame.sampleCount } : {}),
        capturedAt: new Date(frame.capturedAt).toISOString(),
      };
    }),
  };
}

/** Bundles captured PNG frames (`00000.png`..`00015.png`) and `manifest.json` into a downloadable ZIP Blob. */
export async function buildCapture16ZipBlob(
  frames: readonly Captured16Frame[],
  meta: { facing?: "user" | "environment"; createdAt?: string; yawPreset?: Capture16YawPresetId } = {},
): Promise<{ blob: Blob; filename: string; manifest: Capture16Manifest; fileCount: number }> {
  const sorted = sortCapture16Frames(frames);
  const manifest = buildCapture16Manifest(sorted, meta);
  const manifestJson = JSON.stringify(manifest, null, 2);
  const dateStamp = manifest.createdAt.slice(0, 19).replace(/[:T]/g, "-");
  const zipFilename = `facelab-capture16-${dateStamp}.zip`;

  const entries = [
    ...sorted.map((frame) => ({
      name: frame.filename,
      data: frame.blob,
      modifiedAt: new Date(frame.capturedAt),
    })),
    {
      name: "manifest.json",
      data: manifestJson,
      modifiedAt: new Date(manifest.createdAt),
    },
  ];

  const blob = await buildZipBlob(entries);
  return {
    blob,
    filename: zipFilename,
    manifest,
    fileCount: entries.length,
  };
}

/** Prepares a `FormData` payload matching `recon3dClient.ts` (`POST /reconstruct`, field `"views"`). */
export function buildWorkerFormData(
  frames: readonly Captured16Frame[],
  meta: { facing?: "user" | "environment"; createdAt?: string; yawPreset?: Capture16YawPresetId } = {},
): {
  formData: FormData;
  blobs: Blob[];
  filenames: string[];
  manifest: Capture16Manifest;
  totalBytes: number;
} {
  const sorted = sortCapture16Frames(frames);
  const manifest = buildCapture16Manifest(sorted, meta);
  const formData = new FormData();
  const blobs: Blob[] = [];
  const filenames: string[] = [];
  let totalBytes = 0;

  for (const frame of sorted) {
    formData.append("views", frame.blob, frame.filename);
    blobs.push(frame.blob);
    filenames.push(frame.filename);
    totalBytes += frame.sizeBytes;
  }

  const manifestBlob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
  formData.append("manifest", manifestBlob, "manifest.json");
  totalBytes += manifestBlob.size;

  return { formData, blobs, filenames, manifest, totalBytes };
}

/** Summarizes capture completeness, neutral expression consistency, sharpness, and byte size. */
export function summarizeCapture16Quality(frames: readonly Captured16Frame[]): {
  captured: number;
  complete: boolean;
  neutralCount: number;
  avgQuality: number;
  avgSharpness: number;
  totalBytes: number;
  missingSlots: number[];
} {
  const present = new Set<number>();
  let neutralCount = 0;
  let qualitySum = 0;
  let sharpnessSum = 0;
  let totalBytes = 0;

  for (const frame of frames) {
    present.add(frame.slotIndex);
    if (frame.neutralExpression) neutralCount += 1;
    qualitySum += frame.qualityScore;
    sharpnessSum += frame.sharpness;
    totalBytes += frame.sizeBytes;
  }

  const missingSlots: number[] = [];
  for (let i = 0; i < CAPTURE16_COUNT; i++) {
    if (!present.has(i)) missingSlots.push(i);
  }

  const count = frames.length;
  return {
    captured: count,
    complete: missingSlots.length === 0,
    neutralCount,
    avgQuality: count > 0 ? Math.round(qualitySum / count) : 0,
    avgSharpness: count > 0 ? Math.round(sharpnessSum / count) : 0,
    totalBytes,
    missingSlots,
  };
}

function getCameraErrorName(error: unknown): string {
  if (error && typeof error === "object" && "name" in error && typeof error.name === "string") {
    return error.name;
  }
  return "";
}

/** Translates camera startup failures into plain-language recovery instructions. */
export function describeCapture16CameraError(
  error: unknown,
  isSecureContext: boolean = typeof window !== "undefined" ? (window.isSecureContext ?? true) : true,
  locale: Locale = "en",
): string {
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });
  if (!isSecureContext) {
    return L(
      "Live camera requires HTTPS (or localhost). Open this preview over https:// or import photos below.",
      "Kamera na żywo wymaga połączenia HTTPS (lub localhost). Otwórz podgląd przez https:// albo zaimportuj zdjęcia poniżej.",
    );
  }

  switch (getCameraErrorName(error)) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return L(
        "Camera permission was denied. Allow access in browser site settings and retry, or import photos below.",
        "Dostęp do kamery został zablokowany. Zezwól na kamerę w ustawieniach przeglądarki lub zaimportuj zdjęcia poniżej.",
      );
    case "NotFoundError":
    case "DevicesNotFoundError":
      return L(
        "No camera was detected on this device. Use photo import below to test the 16-frame workflow.",
        "Nie wykryto kamery na tym urządzeniu. Użyj importu zdjęć poniżej, aby przetestować zestaw 16 klatek.",
      );
    case "NotReadableError":
    case "TrackStartError":
      return L(
        "Your camera is already used by another app or tab. Close it and tap Start camera again.",
        "Kamera jest używana przez inną aplikację lub kartę. Zamknij ją i spróbuj ponownie.",
      );
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return L(
        "This camera could not match the requested lens or resolution. Try switching camera or retrying.",
        "Kamera nie obsługuje wybranej rozdzielczości lub obiektywu. Spróbuj ponownie albo przełącz aparat.",
      );
    case "SecurityError":
      return L(
        "Camera access was blocked by browser security settings. Check permissions or use photo import below.",
        "Dostęp do kamery zablokowały ustawienia bezpieczeństwa przeglądarki. Sprawdź uprawnienia lub użyj importu zdjęć.",
      );
    case "AbortError":
      return L(
        "Camera startup was interrupted. Tap Start camera again or import photos below.",
        "Uruchamianie kamery zostało przerwane. Spróbuj ponownie lub zaimportuj zdjęcia poniżej.",
      );
    default:
      return L(
        "Could not start the camera. Check permissions and retry, or use photo import below.",
        "Nie udało się uruchomić kamery. Sprawdź uprawnienia i spróbuj ponownie albo zaimportuj zdjęcia poniżej.",
      );
  }
}
