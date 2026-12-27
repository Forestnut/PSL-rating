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

export type Capture16Phase = "left" | "front" | "right";
export type Capture16Source = "auto" | "manual" | "upload";
export type Capture16Mode = "step" | "sweep";
export type Capture16YawPresetId = "standard" | "wide";
export type ExpressionIssueId = "blink" | "mouth-open" | "smiling" | "raised-brows" | "pucker";
export type Capture16WaitingReason =
  | "done"
  | "detector-unavailable"
  | "no-face"
  | "multi-face"
  | "too-dark"
  | "too-bright"
  | "lighting"
  | "blurry"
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

export interface Capture16SlotSummary {
  qualityScore: number;
  sharpness?: number;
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
): {
  exposure: number;
  sharpness: number;
  tooDark: boolean;
  tooBright: boolean;
  lightingOk: boolean;
  sharpnessOk: boolean;
} {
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

  const { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk } = evaluateLighting(stats, minSharpness);
  const expression = evaluateNeutralExpression(blendshapes, locale, { edgeRelaxed });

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
    const edgeLighting = evaluateLighting(stats, CAPTURE16_SHARPNESS_MIN_EDGE);
    const frameQuality = clamp100(0.55 * edgeLighting.sharpness + 0.45 * edgeLighting.exposure);
    const ready = edgeLighting.lightingOk && edgeLighting.sharpnessOk;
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
    faceOk && framingOk && lightingOk && sharpnessOk && expression.neutral && matchedSlotIndex !== null;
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
      prompt = L("Move to brighter light.", "Przejdź w jaśniejsze światło.");
    } else if (tooBright) {
      waitingReason = "too-bright";
      prompt = L("Avoid harsh backlight.", "Unikaj mocnego światła z tyłu.");
    } else {
      waitingReason = "lighting";
      prompt = L("Even out the lighting.", "Wyrównaj oświetlenie twarzy.");
    }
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

/** Captures an unmirrored center-square `512×512` PNG blob directly from an active `<video>` element. */
export async function captureVideoSquarePng(
  video: HTMLVideoElement,
  size = CAPTURE16_TARGET_SIZE,
): Promise<{ blob: Blob; width: number; height: number }> {
  const { sx, sy, size: cropSize } = computeCenterSquareCrop(video.videoWidth, video.videoHeight);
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
