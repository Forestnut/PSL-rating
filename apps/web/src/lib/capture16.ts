/**
 * Pure 16-frame guided 3D capture engine (center calibration -> left turn -> right turn -> fill gaps).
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
export const CAPTURE16_YAW_MIN = -45;
export const CAPTURE16_YAW_MAX = 45;
export const CAPTURE16_YAW_TOLERANCE_DEG = 6.5;
export const CAPTURE16_QUALITY_UPGRADE_DELTA = 6;
export const CAPTURE16_AUTONOMOUS_UPGRADE_DELTA = 3;
export const CAPTURE16_STABLE_FRAMES_CORE = 2;
export const CAPTURE16_STABLE_FRAMES_EDGE = 1;
export const CAPTURE16_SHARPNESS_MIN_CORE = 18;
export const CAPTURE16_SHARPNESS_MIN_EDGE = 11;
export const CAPTURE16_SWEEP_DURATION_MS = 7500;
export const CAPTURE16_SWEEP_UPGRADE_DELTA = 2;

export const CAPTURE16_EDGE_MARGIN = 0.04;
export const CAPTURE16_EYE_BLINK_MAX = 0.55;
export const CAPTURE16_EAR_MIN = 0.16;
export const CAPTURE16_CLIPPED_WHITE_MAX = 0.15;
export const CAPTURE16_MIN_LUMA_HARD = 24;
export const CAPTURE16_MAX_LUMA_HARD = 242;
export const CAPTURE16_CENTER_CALIBRATION_MS = 450;
export const CAPTURE16_ISSUE_HYSTERESIS_MS = 800;

export type Capture16Phase = "left" | "front" | "right";
export type Capture16Source = "auto" | "manual" | "upload";
export type Capture16Mode = "step" | "sweep";
export type Capture16YawPresetId = "standard" | "wide";
export type ExpressionIssueId = "blink" | "mouth-open" | "smiling" | "raised-brows" | "pucker";
export type FaceIdPhase = "center" | "turn-left" | "turn-right" | "fill-gaps" | "done";
export type FaceIdArrow = "center" | "left" | "right" | "done";
export type Capture16CorrectiveIssue =
  | "no-face"
  | "face-margin"
  | "eyes-closed"
  | "too-dark"
  | "too-bright"
  | "moving-too-fast"
  | "blurry"
  | "expression"
  | "pitch"
  | "roll";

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
    yawMin: -45,
    yawMax: 45,
    toleranceDeg: 6.5,
    edgeToleranceDeg: 11.0,
    labelEn: "Standard ±45°",
    labelPl: "Standard ±45°",
  },
  wide: {
    id: "wide",
    yawMin: -54,
    yawMax: 54,
    toleranceDeg: 7.5,
    edgeToleranceDeg: 11.5,
    labelEn: "Wide ±54°",
    labelPl: "Szeroki ±54°",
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

/** Builds 16 symmetric yaw slots for the selected range preset (`standard ±45°` or `wide ±54°`). */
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
      maxPitchDeg: isEdgeProfile ? 24 : 20,
      maxRollDeg: isEdgeProfile ? 18 : 14,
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

// ---------------------------------------------------------------------------
// Quality gates: FullFaceGate, EyeOpenGate, Adaptive Lighting, Motion, Hysteresis
// ---------------------------------------------------------------------------

export type FullFaceGateReason =
  "ok" | "no-landmarks" | "edge-margin" | "too-small" | "too-close" | "proportions" | "off-center";

export interface FullFaceGateResult {
  readonly ok: boolean;
  readonly reason: FullFaceGateReason;
  readonly box: GuidedFaceBox | null;
  readonly aspectRatioPx: number | null;
}

const REQUIRED_CORE_LANDMARKS: readonly number[] = [105, 334, 9, 151, 152, 33, 133, 362, 263, 1, 61, 291, 13, 14];
const FOREHEAD_TOP_INDEX = 10;
const FOREHEAD_TOP_MIN_Y = 0.015;

function meshPointValid(
  mesh: readonly (readonly [number, number, number])[],
  index: number,
): readonly [number, number, number] | null {
  const pt = mesh[index];
  if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
  return pt;
}

/**
 * Ensures a full, realistically proportioned face is inside the safe frame margins.
 * Rejects hands, hair-only false positives, and cropped faces (forehead, chin, eyes, mouth).
 */
export function evaluateFullFaceGate(input: {
  mesh3d?: readonly (readonly [number, number, number])[] | null;
  box?: GuidedFaceBox | null;
  frameWidth?: number;
  frameHeight?: number;
  edgeMargin?: number;
}): FullFaceGateResult {
  const margin = Math.max(0, Math.min(0.2, input.edgeMargin ?? CAPTURE16_EDGE_MARGIN));

  if (input.mesh3d !== undefined) {
    const mesh = input.mesh3d;
    if (!mesh || mesh.length < 468) {
      return { ok: false, reason: "no-landmarks", box: null, aspectRatioPx: null };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < 468; i++) {
      const pt = mesh[i];
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
        return { ok: false, reason: "no-landmarks", box: null, aspectRatioPx: null };
      }
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }

    const width = Math.max(0, maxX - minX);
    const height = Math.max(0, maxY - minY);
    const area = width * height;
    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    const clipped = minX < margin || minY < margin || maxX > 1 - margin || maxY > 1 - margin;
    const box: GuidedFaceBox = { width, height, area, centerX, centerY, clipped };

    const sx = input.frameWidth && input.frameWidth > 0 ? input.frameWidth : 1;
    const sy = input.frameHeight && input.frameHeight > 0 ? input.frameHeight : 1;
    const wPx = width * sx;
    const hPx = height * sy;
    const aspectRatioPx = wPx > 1e-6 ? Math.round((hPx / wPx) * 1000) / 1000 : null;

    for (const idx of REQUIRED_CORE_LANDMARKS) {
      const pt = meshPointValid(mesh, idx);
      if (!pt) return { ok: false, reason: "no-landmarks", box, aspectRatioPx };
      if (pt[0] < margin || pt[0] > 1 - margin || pt[1] < margin || pt[1] > 1 - margin) {
        return { ok: false, reason: "edge-margin", box, aspectRatioPx };
      }
    }

    const foreheadTop = meshPointValid(mesh, FOREHEAD_TOP_INDEX);
    if (!foreheadTop) return { ok: false, reason: "no-landmarks", box, aspectRatioPx };
    if (
      foreheadTop[0] < margin ||
      foreheadTop[0] > 1 - margin ||
      foreheadTop[1] < FOREHEAD_TOP_MIN_Y ||
      foreheadTop[1] > 1 - margin
    ) {
      return { ok: false, reason: "edge-margin", box, aspectRatioPx };
    }

    if (area < 0.035 || width < 0.14 || height < 0.16) {
      return { ok: false, reason: "too-small", box, aspectRatioPx };
    }
    if (area > 0.78 || width > 0.88 || height > 0.9) {
      return { ok: false, reason: "too-close", box, aspectRatioPx };
    }
    if (centerX < 0.14 || centerX > 0.86 || centerY < 0.14 || centerY > 0.86) {
      return { ok: false, reason: "off-center", box, aspectRatioPx };
    }

    if (aspectRatioPx === null || aspectRatioPx < 0.78 || aspectRatioPx > 2.15) {
      return { ok: false, reason: "proportions", box, aspectRatioPx };
    }

    const browsY = (mesh[105]![1] + mesh[334]![1]) * 0.5;
    const eyesY = (mesh[33]![1] + mesh[133]![1] + mesh[362]![1] + mesh[263]![1]) * 0.25;
    const noseY = mesh[1]![1];
    const mouthY = (mesh[13]![1] + mesh[14]![1]) * 0.5;
    const chinY = mesh[152]![1];

    const validOrder =
      browsY < eyesY &&
      eyesY + 0.01 < noseY &&
      noseY + 0.005 < mouthY &&
      mouthY + 0.01 < chinY &&
      chinY - browsY >= 0.08;
    if (!validOrder) {
      return { ok: false, reason: "proportions", box, aspectRatioPx };
    }

    const eyeRX = (mesh[33]![0] + mesh[133]![0]) * 0.5;
    const eyeRY = (mesh[33]![1] + mesh[133]![1]) * 0.5;
    const eyeLX = (mesh[362]![0] + mesh[263]![0]) * 0.5;
    const eyeLY = (mesh[362]![1] + mesh[263]![1]) * 0.5;
    const interEyePx = Math.hypot((eyeLX - eyeRX) * sx, (eyeLY - eyeRY) * sy);
    const faceH = (chinY - browsY) * sy;
    const eyeToHeight = faceH > 1e-6 ? interEyePx / faceH : 0;
    if (eyeToHeight < 0.16 || eyeToHeight > 0.95) {
      return { ok: false, reason: "proportions", box, aspectRatioPx };
    }

    return { ok: true, reason: "ok", box, aspectRatioPx };
  }

  const box = input.box ?? null;
  if (!box) return { ok: false, reason: "no-landmarks", box: null, aspectRatioPx: null };
  if (box.clipped) return { ok: false, reason: "edge-margin", box, aspectRatioPx: null };
  if (box.area < 0.035) return { ok: false, reason: "too-small", box, aspectRatioPx: null };
  if (box.area > 0.78) return { ok: false, reason: "too-close", box, aspectRatioPx: null };
  if (box.centerX < 0.14 || box.centerX > 0.86 || box.centerY < 0.14 || box.centerY > 0.86) {
    return { ok: false, reason: "off-center", box, aspectRatioPx: null };
  }
  return { ok: true, reason: "ok", box, aspectRatioPx: null };
}

export interface EyeOpenGateResult {
  readonly open: boolean;
  readonly source: "blendshapes" | "ear" | "unavailable";
  readonly blinkLeft: number | null;
  readonly blinkRight: number | null;
  readonly earLeft: number | null;
  readonly earRight: number | null;
  readonly openScore: number;
}

/** Computes geometric Eye Aspect Ratio (EAR) from 468-point MediaPipe eyelid landmarks. */
export function computeEyeAspectRatio(
  mesh3d: readonly (readonly [number, number, number])[] | null | undefined,
  eye: "left" | "right",
  frameWidth = 1,
  frameHeight = 1,
): number | null {
  if (!mesh3d || mesh3d.length < 468) return null;
  const sx = frameWidth > 0 ? frameWidth : 1;
  const sy = frameHeight > 0 ? frameHeight : 1;

  const [h1, h2, v1a, v1b, v2a, v2b] = eye === "right" ? [33, 133, 160, 144, 158, 153] : [362, 263, 385, 380, 387, 373];

  const ph1 = meshPointValid(mesh3d, h1);
  const ph2 = meshPointValid(mesh3d, h2);
  const pv1a = meshPointValid(mesh3d, v1a);
  const pv1b = meshPointValid(mesh3d, v1b);
  const pv2a = meshPointValid(mesh3d, v2a);
  const pv2b = meshPointValid(mesh3d, v2b);
  if (!ph1 || !ph2 || !pv1a || !pv1b || !pv2a || !pv2b) return null;

  const dist = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
    Math.hypot((a[0] - b[0]) * sx, (a[1] - b[1]) * sy);

  const horiz = dist(ph1, ph2);
  if (horiz <= 1e-6) return null;
  const ear = (dist(pv1a, pv1b) + dist(pv2a, pv2b)) / (2 * horiz);
  return Math.round(ear * 1000) / 1000;
}

/** Rejects blinked/closed eyes via MediaPipe blendshapes (`> 0.55`) with isotropic EAR geometric fallback. */
export function evaluateEyeOpenGate(input: {
  blendshapes?: Readonly<Record<string, number>>;
  mesh3d?: readonly (readonly [number, number, number])[] | null;
  frameWidth?: number;
  frameHeight?: number;
}): EyeOpenGateResult {
  const bs = input.blendshapes;
  const hasLeft = bs !== undefined && bs.eyeBlinkLeft !== undefined && Number.isFinite(bs.eyeBlinkLeft);
  const hasRight = bs !== undefined && bs.eyeBlinkRight !== undefined && Number.isFinite(bs.eyeBlinkRight);

  if (bs && (hasLeft || hasRight)) {
    const blinkLeft = hasLeft ? bs.eyeBlinkLeft! : 0;
    const blinkRight = hasRight ? bs.eyeBlinkRight! : 0;
    const open = blinkLeft <= CAPTURE16_EYE_BLINK_MAX && blinkRight <= CAPTURE16_EYE_BLINK_MAX;
    const openScore = clamp100((1 - Math.max(blinkLeft, blinkRight)) * 100);
    return { open, source: "blendshapes", blinkLeft, blinkRight, earLeft: null, earRight: null, openScore };
  }

  if (input.mesh3d && input.mesh3d.length >= 468) {
    const earLeft = computeEyeAspectRatio(input.mesh3d, "left", input.frameWidth, input.frameHeight);
    const earRight = computeEyeAspectRatio(input.mesh3d, "right", input.frameWidth, input.frameHeight);
    const open = earLeft !== null && earRight !== null && earLeft >= CAPTURE16_EAR_MIN && earRight >= CAPTURE16_EAR_MIN;
    const minEar = Math.min(earLeft ?? 0, earRight ?? 0);
    const openScore = clamp100(((minEar - 0.1) / 0.22) * 100);
    return { open, source: "ear", blinkLeft: null, blinkRight: null, earLeft, earRight, openScore };
  }

  return {
    open: true,
    source: "unavailable",
    blinkLeft: null,
    blinkRight: null,
    earLeft: null,
    earRight: null,
    openScore: 75,
  };
}

export interface AdaptiveLightBaseline {
  readonly baselineLuma: number;
  readonly sampleCount: number;
  readonly calibrated: boolean;
}

export function createLightBaseline(): AdaptiveLightBaseline {
  return { baselineLuma: 128, sampleCount: 0, calibrated: false };
}

/** Updates ambient luminance baseline during the center calibration phase, ignoring pitch-black/blown outliers. */
export function updateLightBaseline(
  prev: AdaptiveLightBaseline,
  meanLuma: number,
  options: { forceCalibrated?: boolean } = {},
): AdaptiveLightBaseline {
  if (!Number.isFinite(meanLuma) || meanLuma < 20 || meanLuma > 245) {
    return options.forceCalibrated && !prev.calibrated ? { ...prev, calibrated: true } : prev;
  }
  const nextCount = prev.sampleCount + 1;
  const baselineLuma =
    prev.sampleCount === 0 ? meanLuma : (prev.baselineLuma * prev.sampleCount + meanLuma) / nextCount;
  return {
    baselineLuma: Math.round(baselineLuma * 10) / 10,
    sampleCount: nextCount,
    calibrated: Boolean(options.forceCalibrated || prev.calibrated || nextCount >= 5),
  };
}

/** Evaluates exposure and sharpness relative to calibrated ambient room brightness. */
export function evaluateAdaptiveLighting(
  stats: PixelStats,
  baseline?: AdaptiveLightBaseline | null,
  minSharpness = CAPTURE16_SHARPNESS_MIN_CORE,
): {
  exposure: number;
  sharpness: number;
  tooDark: boolean;
  tooBright: boolean;
  lightingOk: boolean;
  sharpnessOk: boolean;
} {
  const sharpness = sharpnessScore(stats.laplacianVariance);
  const tooBright = stats.clippedHighlights > CAPTURE16_CLIPPED_WHITE_MAX || stats.meanLuma > CAPTURE16_MAX_LUMA_HARD;
  const minLuma = baseline?.calibrated ? Math.max(CAPTURE16_MIN_LUMA_HARD, baseline.baselineLuma * 0.48) : 26;
  const tooDark = stats.meanLuma < minLuma || stats.clippedShadows > 0.65;
  const lightingOk = !tooDark && !tooBright;
  const sharpnessOk = sharpness >= minSharpness;

  const target = baseline?.calibrated ? Math.max(60, Math.min(185, baseline.baselineLuma)) : 128;
  const relDist = Math.abs(stats.meanLuma - target) / Math.max(40, target);
  const clipPenalty = Math.min(1, stats.clippedHighlights * 3.5 + stats.clippedShadows * 1.4);
  const adaptiveExp = clamp100(Math.max(0, 1 - relDist * 0.9) * (1 - clipPenalty * 0.65) * 100);
  const rawExp = exposureScore(stats.meanLuma, stats.clippedHighlights, stats.clippedShadows);
  const exposure = baseline?.calibrated ? Math.max(rawExp, adaptiveExp) : rawExp;

  return { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk };
}

export interface LandmarkMotionState {
  readonly prevAnchors: readonly (readonly [number, number])[] | null;
  readonly prevTimestampMs: number | null;
}

const MOTION_ANCHOR_INDICES: readonly number[] = [1, 33, 263, 152];

export function createLandmarkMotionState(): LandmarkMotionState {
  return { prevAnchors: null, prevTimestampMs: null };
}

/** Measures normalized head/hand motion speed across key anchor points (`0..1` per second). */
export function measureLandmarkMotion(
  state: LandmarkMotionState,
  mesh3d: readonly (readonly [number, number, number])[] | null | undefined,
  timestampMs: number,
  options: { edgeRelaxed?: boolean } = {},
): {
  state: LandmarkMotionState;
  velocityNormPerSec: number;
  stillness: number;
  motionOk: boolean;
} {
  if (!mesh3d || mesh3d.length < 468) {
    return {
      state: createLandmarkMotionState(),
      velocityNormPerSec: 0,
      stillness: 80,
      motionOk: true,
    };
  }

  const anchors: [number, number][] = [];
  for (const idx of MOTION_ANCHOR_INDICES) {
    const pt = meshPointValid(mesh3d, idx);
    if (!pt) {
      return { state: createLandmarkMotionState(), velocityNormPerSec: 0, stillness: 80, motionOk: true };
    }
    anchors.push([pt[0], pt[1]]);
  }

  if (!state.prevAnchors || state.prevTimestampMs === null || anchors.length !== state.prevAnchors.length) {
    return {
      state: { prevAnchors: anchors, prevTimestampMs: timestampMs },
      velocityNormPerSec: 0,
      stillness: 95,
      motionOk: true,
    };
  }

  const dtSec = Math.max(0.016, (timestampMs - state.prevTimestampMs) / 1000);
  let totalDisp = 0;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i]!;
    const b = state.prevAnchors[i]!;
    totalDisp += Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  const avgDisp = totalDisp / anchors.length;
  const velocityNormPerSec = Math.round((avgDisp / dtSec) * 1000) / 1000;
  const stillness = clamp100(100 - velocityNormPerSec * 115);
  const maxVel = options.edgeRelaxed ? 0.95 : 0.78;

  return {
    state: { prevAnchors: anchors, prevTimestampMs: timestampMs },
    velocityNormPerSec,
    stillness,
    motionOk: velocityNormPerSec <= maxVel,
  };
}

export interface PromptHysteresisState {
  readonly displayedPrompt: string;
  readonly displayedKind: "guidance" | "issue";
  readonly activeIssue: Capture16CorrectiveIssue | null;
  readonly pendingIssue: Capture16CorrectiveIssue | null;
  readonly pendingIssueSinceMs: number | null;
  readonly clearSinceMs: number | null;
  readonly lastGuidanceChangeMs: number;
}

export function createPromptHysteresisState(initialPrompt = ""): PromptHysteresisState {
  return {
    displayedPrompt: initialPrompt,
    displayedKind: "guidance",
    activeIssue: null,
    pendingIssue: null,
    pendingIssueSinceMs: null,
    clearSinceMs: null,
    lastGuidanceChangeMs: 0,
  };
}

/**
 * Suppresses transient corrective warnings so the bottom status pill stays calm.
 * Corrective prompts only surface after persisting continuously for `issueDelayMs` (default 800 ms).
 */
export function updatePromptHysteresis(
  state: PromptHysteresisState,
  input: {
    nowMs: number;
    guidancePrompt: string;
    issue: Capture16CorrectiveIssue | null;
    issuePrompt: string | null;
  },
  options: { issueDelayMs?: number; clearDelayMs?: number; immediate?: boolean } = {},
): PromptHysteresisState {
  const issueDelayMs = Math.max(0, options.issueDelayMs ?? CAPTURE16_ISSUE_HYSTERESIS_MS);
  const clearDelayMs = Math.max(0, options.clearDelayMs ?? 250);
  const { nowMs, guidancePrompt, issue, issuePrompt } = input;

  if (options.immediate) {
    return {
      displayedPrompt: guidancePrompt,
      displayedKind: "guidance",
      activeIssue: null,
      pendingIssue: null,
      pendingIssueSinceMs: null,
      clearSinceMs: null,
      lastGuidanceChangeMs: nowMs,
    };
  }

  if (issue === null || !issuePrompt) {
    if (state.displayedKind === "issue") {
      if (state.clearSinceMs === null) {
        return {
          ...state,
          pendingIssue: null,
          pendingIssueSinceMs: null,
          clearSinceMs: nowMs,
        };
      }
      if (nowMs - state.clearSinceMs < clearDelayMs) {
        return {
          ...state,
          pendingIssue: null,
          pendingIssueSinceMs: null,
        };
      }
    }
    return {
      displayedPrompt: guidancePrompt,
      displayedKind: "guidance",
      activeIssue: null,
      pendingIssue: null,
      pendingIssueSinceMs: null,
      clearSinceMs: null,
      lastGuidanceChangeMs: guidancePrompt !== state.displayedPrompt ? nowMs : state.lastGuidanceChangeMs,
    };
  }

  if (state.displayedKind === "issue" && state.activeIssue === issue) {
    return {
      ...state,
      displayedPrompt: issuePrompt,
      pendingIssue: issue,
      clearSinceMs: null,
    };
  }

  if (state.pendingIssue !== issue || state.pendingIssueSinceMs === null) {
    return {
      ...state,
      displayedPrompt: state.displayedKind === "issue" ? state.displayedPrompt : guidancePrompt,
      pendingIssue: issue,
      pendingIssueSinceMs: nowMs,
      clearSinceMs: null,
    };
  }

  if (nowMs - state.pendingIssueSinceMs >= issueDelayMs) {
    return {
      displayedPrompt: issuePrompt,
      displayedKind: "issue",
      activeIssue: issue,
      pendingIssue: issue,
      pendingIssueSinceMs: state.pendingIssueSinceMs,
      clearSinceMs: null,
      lastGuidanceChangeMs: state.lastGuidanceChangeMs,
    };
  }

  return {
    ...state,
    displayedPrompt: state.displayedKind === "issue" ? state.displayedPrompt : guidancePrompt,
    clearSinceMs: null,
  };
}

// ---------------------------------------------------------------------------
// Neutral expression check
// ---------------------------------------------------------------------------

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
        en: "Keep eyes open",
        pl: "Otwórz oczy",
      });
    case "mouth-open":
      return pickLocale(locale, {
        en: "Close your mouth",
        pl: "Zamknij usta",
      });
    case "smiling":
      return pickLocale(locale, {
        en: "Relax your face",
        pl: "Rozluźnij twarz",
      });
    case "raised-brows":
      return pickLocale(locale, {
        en: "Relax your eyebrows",
        pl: "Rozluźnij brwi",
      });
    case "pucker":
      return pickLocale(locale, {
        en: "Relax your lips",
        pl: "Rozluźnij usta",
      });
  }
}

/** Evaluates MediaPipe blendshapes to guard against blinks and non-neutral expressions during 3D capture. */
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
  // Never relax blink gating to `&&` at edges: closed or winking eyes ruin reconstructed eyelids.
  if (blinkL > CAPTURE16_EYE_BLINK_MAX || blinkR > CAPTURE16_EYE_BLINK_MAX) {
    issues.push("blink");
  }
  if ((blendshapes.jawOpen ?? 0) > (edge ? 0.28 : 0.24)) {
    issues.push("mouth-open");
  }
  const smileThr = edge ? 0.54 : 0.42;
  if ((blendshapes.mouthSmileLeft ?? 0) > smileThr || (blendshapes.mouthSmileRight ?? 0) > smileThr) {
    issues.push("smiling");
  }
  if (
    !edge &&
    ((blendshapes.browInnerUp ?? 0) > 0.48 ||
      (blendshapes.browOuterUpLeft ?? 0) > 0.52 ||
      (blendshapes.browOuterUpRight ?? 0) > 0.52)
  ) {
    issues.push("raised-brows");
  }
  if ((blendshapes.mouthPucker ?? 0) > (edge ? 0.54 : 0.42)) {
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

// ---------------------------------------------------------------------------
// Center-start 3-stage Face ID autonomous evaluator
// ---------------------------------------------------------------------------

export interface FaceIdScanInput {
  faceCount: number;
  mesh3d?: readonly (readonly [number, number, number])[] | null;
  box: GuidedFaceBox | null;
  pose: HeadPose | null;
  stats: PixelStats;
  blendshapes?: Readonly<Record<string, number>>;
  capturedSlots: Readonly<Record<number, Capture16SlotSummary | undefined>>;
  focusedSlotIndex?: number | null;
  yawPreset?: Capture16YawPresetId;
  frameWidth?: number;
  frameHeight?: number;
  phase: FaceIdPhase;
  centerElapsedMs: number;
  lightBaseline?: AdaptiveLightBaseline | null;
  stillnessScore?: number;
  motionOk?: boolean;
  locale?: Locale;
}

export interface FaceIdEvaluation {
  readonly phase: FaceIdPhase;
  readonly nextPhase: FaceIdPhase;
  readonly sideJustCompleted: "left" | "right" | null;
  readonly arrow: FaceIdArrow;
  readonly activeSlotIndex: number;
  readonly targetSlot: Capture16SlotSpec;
  readonly matchedSlotIndex: number | null;
  readonly shouldCaptureSlot: number | null;
  readonly isUpgrade: boolean;
  readonly frameQuality: number;
  readonly sharpness: number;
  readonly exposure: number;
  readonly stillness: number;
  readonly fullFace: FullFaceGateResult;
  readonly eyeOpen: EyeOpenGateResult;
  readonly expression: NeutralExpressionEvaluation;
  readonly checks: Capture16Checks;
  readonly guidancePrompt: string;
  readonly correctiveIssue: Capture16CorrectiveIssue | null;
  readonly correctivePrompt: string | null;
  readonly completedCount: number;
  readonly leftCompletedCount: number;
  readonly rightCompletedCount: number;
  readonly allComplete: boolean;
}

function correctivePromptFor(issue: Capture16CorrectiveIssue, locale: Locale): string {
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });
  switch (issue) {
    case "no-face":
      return L("Place face in oval", "Umieść twarz w owalu");
    case "face-margin":
      return L("Keep full face in frame", "Pokaż całą twarz w kadrze");
    case "eyes-closed":
      return L("Keep eyes open", "Otwórz oczy");
    case "too-dark":
      return L("Too dark — add light", "Za ciemno — podejdź do światła");
    case "too-bright":
      return L("Too bright — reduce glare", "Za jasno — unikaj odblasków");
    case "moving-too-fast":
    case "blurry":
      return L("Turn a bit slower", "Obracaj nieco wolniej");
    case "expression":
      return L("Relax your face", "Rozluźnij twarz");
    case "pitch":
      return L("Keep your chin level", "Trzymaj brodę prosto");
    case "roll":
      return L("Keep your head straight", "Wyprostuj głowę");
  }
}

/**
 * Center-start (`0°`) autonomous evaluator for the fullscreen Apple Face ID scanner.
 * Strictly requires full face inside safe margins and open eyes on every saved frame.
 */
export function evaluateFaceIdFrame(input: FaceIdScanInput): FaceIdEvaluation {
  const locale: Locale = input.locale ?? "en";
  const L = (en: string, pl: string) => pickLocale(locale, { en, pl });
  const presetId: Capture16YawPresetId = input.yawPreset ?? "standard";
  const preset = CAPTURE16_YAW_PRESETS[presetId];
  const slots = presetId === "standard" ? CAPTURE16_SLOTS : buildCapture16Slots(presetId);

  const {
    faceCount,
    mesh3d,
    box,
    pose,
    stats,
    blendshapes,
    capturedSlots,
    focusedSlotIndex = null,
    frameWidth,
    frameHeight,
    phase,
    centerElapsedMs,
    lightBaseline = null,
    stillnessScore = 90,
    motionOk = true,
  } = input;

  let leftCompletedCount = 0;
  let rightCompletedCount = 0;
  const missingIndices: number[] = [];
  for (let i = 0; i < CAPTURE16_COUNT; i++) {
    if (capturedSlots[i]) {
      if (i < 8) leftCompletedCount += 1;
      else rightCompletedCount += 1;
    } else {
      missingIndices.push(i);
    }
  }
  const completedCount = leftCompletedCount + rightCompletedCount;
  const leftDone = leftCompletedCount === 8;
  const rightDone = rightCompletedCount === 8;
  const allComplete = completedCount >= CAPTURE16_COUNT;

  const hasValidFocus =
    typeof focusedSlotIndex === "number" &&
    Number.isInteger(focusedSlotIndex) &&
    focusedSlotIndex >= 0 &&
    focusedSlotIndex < CAPTURE16_COUNT;

  const hasPose =
    pose !== null && Number.isFinite(pose.yaw) && Number.isFinite(pose.pitch) && Number.isFinite(pose.roll);
  const fullFace: FullFaceGateResult =
    faceCount >= 1
      ? evaluateFullFaceGate({ mesh3d, box, frameWidth, frameHeight })
      : { ok: false, reason: "no-landmarks", box: null, aspectRatioPx: null };
  const eyeOpen = evaluateEyeOpenGate({ blendshapes, mesh3d, frameWidth, frameHeight });

  const { matchedSlotIndex } =
    hasPose && faceCount >= 1 ? matchPoseToSlot(pose!, focusedSlotIndex, slots) : { matchedSlotIndex: null };
  const matchedSlot = matchedSlotIndex !== null ? slots[matchedSlotIndex]! : null;
  const nearExtremeYaw = hasPose && Math.abs(pose!.yaw) >= preset.yawMax - 12;
  const edgeRelaxed = Boolean(matchedSlot?.isEdgeProfile || nearExtremeYaw);

  const minSharpness = edgeRelaxed ? CAPTURE16_SHARPNESS_MIN_EDGE : CAPTURE16_SHARPNESS_MIN_CORE;
  const { exposure, sharpness, tooDark, lightingOk, sharpnessOk } = evaluateAdaptiveLighting(
    stats,
    lightBaseline,
    minSharpness,
  );
  const expression = evaluateNeutralExpression(blendshapes, locale, { edgeRelaxed });
  const stillness = clamp100(stillnessScore);

  const faceOk = faceCount >= 1 && fullFace.ok && hasPose;
  const framingOk = fullFace.ok;
  const angleOk = faceOk && matchedSlotIndex !== null;

  let shouldCaptureSlot: number | null = null;
  let isUpgrade = false;
  let frameQuality = 0;

  if (matchedSlot !== null && hasPose) {
    const tol = matchedSlot.isEdgeProfile ? preset.edgeToleranceDeg : preset.toleranceDeg;
    const yawProx = Math.max(0, 100 - (Math.abs(pose!.yaw - matchedSlot.targetYawDeg) / Math.max(1, tol)) * 42);
    frameQuality = clamp100(
      0.25 * sharpness +
        0.2 * stillness +
        0.2 * yawProx +
        0.15 * eyeOpen.openScore +
        0.1 * exposure +
        0.1 * expression.score,
    );
  }

  const readyToCapture =
    faceCount >= 1 &&
    fullFace.ok &&
    eyeOpen.open &&
    lightingOk &&
    sharpnessOk &&
    motionOk &&
    expression.neutral &&
    matchedSlotIndex !== null &&
    hasPose;

  if (readyToCapture && matchedSlotIndex !== null) {
    const existing = capturedSlots[matchedSlotIndex];
    if (!existing) {
      shouldCaptureSlot = matchedSlotIndex;
      isUpgrade = false;
    } else if (hasValidFocus && focusedSlotIndex === matchedSlotIndex) {
      shouldCaptureSlot = matchedSlotIndex;
      isUpgrade = true;
    } else if (!existing.locked) {
      const betterQuality = frameQuality > existing.qualityScore + CAPTURE16_AUTONOMOUS_UPGRADE_DELTA;
      const muchSharper = sharpness > (existing.sharpness ?? 0) + 6 && eyeOpen.openScore >= 80;
      if (betterQuality || muchSharper) {
        shouldCaptureSlot = matchedSlotIndex;
        isUpgrade = true;
      }
    }
  }

  // Phase state machine: center (0°) -> turn-left -> turn-right -> fill-gaps -> done.
  let nextPhase: FaceIdPhase = phase;
  let sideJustCompleted: "left" | "right" | null = null;

  if (allComplete && !hasValidFocus) {
    nextPhase = "done";
  } else if (phase === "center") {
    const centerReady =
      centerElapsedMs >= CAPTURE16_CENTER_CALIBRATION_MS && (Boolean(capturedSlots[7]) || Boolean(capturedSlots[8]));
    if (centerReady) {
      nextPhase = leftDone ? (rightDone ? "fill-gaps" : "turn-right") : "turn-left";
    }
  } else if (phase === "turn-left") {
    if (leftDone) {
      nextPhase = rightDone ? "fill-gaps" : "turn-right";
      sideJustCompleted = "left";
    }
  } else if (phase === "turn-right") {
    if (rightDone) {
      nextPhase = allComplete ? "done" : "fill-gaps";
      sideJustCompleted = "right";
    }
  } else if (phase === "fill-gaps" && allComplete) {
    nextPhase = "done";
  }

  // Pick next target slot & arrow direction.
  let targetSlot: Capture16SlotSpec;
  let arrow: FaceIdArrow;

  if (hasValidFocus) {
    targetSlot = slots[focusedSlotIndex]!;
    if (hasPose) {
      const delta = targetSlot.targetYawDeg - pose!.yaw;
      arrow = Math.abs(delta) <= 5 ? "center" : delta < 0 ? "left" : "right";
    } else {
      arrow = targetSlot.targetYawDeg < -5 ? "left" : targetSlot.targetYawDeg > 5 ? "right" : "center";
    }
  } else if (nextPhase === "done") {
    targetSlot = slots[7]!;
    arrow = "done";
  } else if (nextPhase === "center") {
    targetSlot = capturedSlots[7] ? slots[8]! : slots[7]!;
    arrow = "center";
  } else if (nextPhase === "turn-left") {
    const missingLeft = missingIndices.filter((i) => i < 8);
    const chosen = missingLeft.length > 0 ? missingLeft[missingLeft.length - 1]! : 0;
    targetSlot = slots[chosen]!;
    arrow = "left";
  } else if (nextPhase === "turn-right") {
    const missingRight = missingIndices.filter((i) => i >= 8);
    const chosen = missingRight.length > 0 ? missingRight[0]! : 15;
    targetSlot = slots[chosen]!;
    arrow = "right";
  } else {
    const fallbackIdx = missingIndices[0] ?? 7;
    let bestIdx = fallbackIdx;
    if (hasPose && missingIndices.length > 0) {
      let bestDist = Infinity;
      for (const idx of missingIndices) {
        const dist = Math.abs(pose!.yaw - slots[idx]!.targetYawDeg);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      }
    }
    targetSlot = slots[bestIdx]!;
    if (hasPose) {
      const delta = targetSlot.targetYawDeg - pose!.yaw;
      arrow = Math.abs(delta) <= 5 ? "center" : delta < 0 ? "left" : "right";
    } else {
      arrow = targetSlot.targetYawDeg < 0 ? "left" : "right";
    }
  }

  let guidancePrompt: string;
  if (nextPhase === "done") {
    guidancePrompt = L("3D scan ready!", "Skan 3D gotowy!");
  } else if (nextPhase === "center") {
    guidancePrompt = L("Look straight ahead", "Spójrz prosto");
  } else if (nextPhase === "turn-left") {
    guidancePrompt = L("Slowly turn head left", "Powoli obróć głowę w lewo");
  } else if (nextPhase === "turn-right") {
    guidancePrompt =
      sideJustCompleted === "left" || (hasPose && pose!.yaw < 0)
        ? L("Great — now turn right", "Świetnie — teraz w prawo")
        : L("Slowly turn head right", "Powoli obróć głowę w prawo");
  } else if (arrow === "left") {
    guidancePrompt = L("Turn slightly left", "Obróć lekko w lewo");
  } else if (arrow === "right") {
    guidancePrompt = L("Turn slightly right", "Obróć lekko w prawo");
  } else {
    guidancePrompt = L("Hold still briefly", "Zatrzymaj na chwilę");
  }

  let correctiveIssue: Capture16CorrectiveIssue | null = null;
  if (nextPhase !== "done") {
    if (faceCount === 0 || fullFace.reason === "no-landmarks") {
      correctiveIssue = "no-face";
    } else if (!fullFace.ok) {
      correctiveIssue = "face-margin";
    } else if (!eyeOpen.open) {
      correctiveIssue = "eyes-closed";
    } else if (!lightingOk) {
      correctiveIssue = tooDark ? "too-dark" : "too-bright";
    } else if (!motionOk) {
      correctiveIssue = "moving-too-fast";
    } else if (!sharpnessOk) {
      correctiveIssue = "blurry";
    } else if (!expression.neutral) {
      correctiveIssue = "expression";
    } else if (hasPose && Math.abs(pose!.pitch) > (matchedSlot?.maxPitchDeg ?? 20)) {
      correctiveIssue = "pitch";
    } else if (hasPose && Math.abs(pose!.roll) > (matchedSlot?.maxRollDeg ?? 14)) {
      correctiveIssue = "roll";
    }
  }

  return {
    phase,
    nextPhase,
    sideJustCompleted,
    arrow,
    activeSlotIndex: targetSlot.index,
    targetSlot,
    matchedSlotIndex,
    shouldCaptureSlot,
    isUpgrade,
    frameQuality,
    sharpness,
    exposure,
    stillness,
    fullFace,
    eyeOpen,
    expression,
    checks: {
      faceOk,
      framingOk,
      lightingOk,
      sharpnessOk,
      neutralOk: expression.neutral && eyeOpen.open,
      angleOk,
    },
    guidancePrompt,
    correctiveIssue,
    correctivePrompt: correctiveIssue ? correctivePromptFor(correctiveIssue, locale) : null,
    completedCount,
    leftCompletedCount,
    rightCompletedCount,
    allComplete,
  };
}

// ---------------------------------------------------------------------------
// Legacy step-by-step & sweep evaluators (preserved for compatibility)
// ---------------------------------------------------------------------------

/**
 * Evaluates one live video frame against the 16-slot guided sweep (`-45°` default or `-54°` wide preset).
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
// Crops, capture, manifest, ZIP, FormData, and camera errors
// ---------------------------------------------------------------------------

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
      "Live camera requires HTTPS (or localhost). Open this preview over https:// or import photos in Settings.",
      "Kamera na żywo wymaga HTTPS (lub localhost). Otwórz podgląd przez https:// albo zaimportuj zdjęcia w ustawieniach.",
    );
  }

  switch (getCameraErrorName(error)) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return L(
        "Camera permission was denied. Allow access in browser settings and retry, or import photos in Settings.",
        "Dostęp do kamery został zablokowany. Zezwól na kamerę w przeglądarce lub zaimportuj zdjęcia w ustawieniach.",
      );
    case "NotFoundError":
    case "DevicesNotFoundError":
      return L(
        "No camera was detected on this device. Open Settings to import photos instead.",
        "Nie wykryto kamery na tym urządzeniu. Otwórz ustawienia, aby zaimportować zdjęcia.",
      );
    case "NotReadableError":
    case "TrackStartError":
      return L(
        "Your camera is used by another app or tab. Close it and tap Enable camera.",
        "Kamera jest używana przez inną aplikację lub kartę. Zamknij ją i kliknij Włącz kamerę.",
      );
    case "OverconstrainedError":
    case "ConstraintNotSatisfiedError":
      return L(
        "This camera could not match the requested lens or resolution. Try switching camera or retrying.",
        "Kamera nie obsługuje wybranej rozdzielczości lub obiektywu. Przełącz aparat lub spróbuj ponownie.",
      );
    case "SecurityError":
      return L(
        "Camera access was blocked by browser security settings. Check permissions or import photos in Settings.",
        "Dostęp do kamery zablokowały ustawienia bezpieczeństwa. Sprawdź uprawnienia lub zaimportuj zdjęcia.",
      );
    case "AbortError":
      return L(
        "Camera startup was interrupted. Tap Enable camera or import photos in Settings.",
        "Uruchamianie kamery zostało przerwane. Kliknij Włącz kamerę lub zaimportuj zdjęcia.",
      );
    default:
      return L(
        "Could not start the camera. Check permissions and retry, or import photos in Settings.",
        "Nie udało się uruchomić kamery. Sprawdź uprawnienia lub zaimportuj zdjęcia w ustawieniach.",
      );
  }
}
