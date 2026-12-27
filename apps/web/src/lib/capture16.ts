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
export const CAPTURE16_YAW_MIN = -64;
export const CAPTURE16_YAW_MAX = 64;
export const CAPTURE16_YAW_TOLERANCE_DEG = 6.5;
export const CAPTURE16_QUALITY_UPGRADE_DELTA = 6;

export type Capture16Phase = "left" | "front" | "right";
export type Capture16Source = "auto" | "manual" | "upload";
export type ExpressionIssueId = "blink" | "mouth-open" | "smiling" | "raised-brows" | "pucker";

export interface Capture16SlotSpec {
  readonly index: number;
  readonly filename: string;
  readonly targetYawDeg: number;
  readonly minYawDeg: number;
  readonly maxYawDeg: number;
  readonly maxPitchDeg: number;
  readonly maxRollDeg: number;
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

export const CAPTURE16_SLOTS: readonly Capture16SlotSpec[] = Array.from({ length: CAPTURE16_COUNT }, (_, index) => {
  const span = CAPTURE16_YAW_MAX - CAPTURE16_YAW_MIN;
  const targetYawDeg = Math.round((CAPTURE16_YAW_MIN + (span * index) / (CAPTURE16_COUNT - 1)) * 10) / 10;
  const isEdgeProfile = index <= 1 || index >= CAPTURE16_COUNT - 2;
  const labels = slotLabels(index);
  return {
    index,
    filename: formatCapture16Filename(index),
    targetYawDeg,
    minYawDeg: Math.round((targetYawDeg - CAPTURE16_YAW_TOLERANCE_DEG) * 10) / 10,
    maxYawDeg: Math.round((targetYawDeg + CAPTURE16_YAW_TOLERANCE_DEG) * 10) / 10,
    maxPitchDeg: isEdgeProfile ? 20 : 16,
    maxRollDeg: isEdgeProfile ? 16 : 12,
    ...labels,
  };
});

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
        en: "Keep your eyes open and relaxed.",
        pl: "Otwórz oczy i patrz spokojnie.",
      });
    case "mouth-open":
      return pickLocale(locale, {
        en: "Close your mouth for a neutral expression.",
        pl: "Zamknij usta (neutralna mina).",
      });
    case "smiling":
      return pickLocale(locale, {
        en: "Relax your face — keep a neutral expression (no smile).",
        pl: "Utrzymaj neutralną minę — nie uśmiechaj się.",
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
): NeutralExpressionEvaluation {
  if (!blendshapes) {
    return { neutral: true, issues: [], score: 80, prompt: null };
  }
  const issues: ExpressionIssueId[] = [];
  if ((blendshapes.eyeBlinkLeft ?? 0) > 0.52 || (blendshapes.eyeBlinkRight ?? 0) > 0.52) {
    issues.push("blink");
  }
  if ((blendshapes.jawOpen ?? 0) > 0.22) {
    issues.push("mouth-open");
  }
  if ((blendshapes.mouthSmileLeft ?? 0) > 0.4 || (blendshapes.mouthSmileRight ?? 0) > 0.4) {
    issues.push("smiling");
  }
  if (
    (blendshapes.browInnerUp ?? 0) > 0.45 ||
    (blendshapes.browOuterUpLeft ?? 0) > 0.5 ||
    (blendshapes.browOuterUpRight ?? 0) > 0.5
  ) {
    issues.push("raised-brows");
  }
  if ((blendshapes.mouthPucker ?? 0) > 0.4) {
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
    targetSlot: CAPTURE16_SLOTS[activeSlotIndex]!,
  };
}

function formatYawTarget(yaw: number): string {
  const rounded = Math.round(yaw);
  return `${rounded > 0 ? "+" : ""}${rounded}°`;
}

function slotLabel(slot: Capture16SlotSpec, locale: Locale): string {
  return pickLocale(locale, { en: slot.labelEn, pl: slot.labelPl });
}

function evaluateLighting(stats: PixelStats): {
  exposure: number;
  sharpness: number;
  tooDark: boolean;
  tooBright: boolean;
  lightingOk: boolean;
  sharpnessOk: boolean;
} {
  const exposure = exposureScore(stats.meanLuma, stats.clippedHighlights, stats.clippedShadows);
  const sharpness = sharpnessScore(stats.laplacianVariance);
  const tooDark = stats.meanLuma < 50;
  const tooBright = stats.meanLuma > 220 || stats.clippedHighlights > 0.25;
  const lightingOk = !tooDark && !tooBright && exposure >= 42;
  const sharpnessOk = sharpness >= 20;
  return { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk };
}

function matchPoseToSlot(
  pose: HeadPose,
  focusedSlotIndex: number | null | undefined,
): { matchedSlotIndex: number | null; yawError: number } {
  if (!Number.isFinite(pose.yaw) || !Number.isFinite(pose.pitch) || !Number.isFinite(pose.roll)) {
    return { matchedSlotIndex: null, yawError: Infinity };
  }

  const candidates =
    typeof focusedSlotIndex === "number" &&
    Number.isInteger(focusedSlotIndex) &&
    focusedSlotIndex >= 0 &&
    focusedSlotIndex < CAPTURE16_COUNT
      ? [CAPTURE16_SLOTS[focusedSlotIndex]!]
      : CAPTURE16_SLOTS;

  let bestIdx: number | null = null;
  let bestErr = Infinity;
  for (const slot of candidates) {
    if (pose.yaw < slot.minYawDeg || pose.yaw > slot.maxYawDeg) continue;
    if (Math.abs(pose.pitch) > slot.maxPitchDeg) continue;
    if (Math.abs(pose.roll) > slot.maxRollDeg) continue;
    const err = Math.abs(pose.yaw - slot.targetYawDeg);
    if (err < bestErr) {
      bestErr = err;
      bestIdx = slot.index;
    }
  }
  return { matchedSlotIndex: bestIdx, yawError: bestErr };
}

/**
 * Evaluates one live video frame against the 16-slot guided sweep (`-64°` left -> `0°` front -> `+64°` right).
 */
export function evaluateCapture16Frame(input: Capture16FrameInput): Capture16Evaluation {
  const locale: Locale = input.locale ?? "en";
  const L = <T>(en: T, pl: T): T => pickLocale(locale, { en, pl });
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
  } = input;

  const { completedCount, allComplete, activeSlotIndex, targetSlot } = resolveSlotCounts(
    capturedSlots,
    focusedSlotIndex,
  );
  const { exposure, sharpness, tooDark, tooBright, lightingOk, sharpnessOk } = evaluateLighting(stats);
  const expression = evaluateNeutralExpression(blendshapes, locale);

  // Profile-lock assist when MediaPipe drops landmarks at extreme profile yaw (±50°+).
  const isEdgeTarget = activeSlotIndex === 0 || activeSlotIndex === CAPTURE16_COUNT - 1;
  const crossedEdge =
    !allComplete || focusedSlotIndex === activeSlotIndex
      ? isEdgeTarget &&
        faceCount === 0 &&
        recentYawDeg !== null &&
        Number.isFinite(recentYawDeg) &&
        (activeSlotIndex === 0 ? recentYawDeg <= -50 : recentYawDeg >= 50)
      : false;

  if (crossedEdge && (!capturedSlots[activeSlotIndex] || focusedSlotIndex === activeSlotIndex)) {
    const frameQuality = clamp100(0.55 * sharpness + 0.45 * exposure);
    const ready = lightingOk && sharpnessOk;
    return {
      activeSlotIndex,
      targetSlot,
      matchedSlotIndex: ready ? activeSlotIndex : null,
      shouldCaptureSlot: ready ? activeSlotIndex : null,
      isUpgrade: Boolean(capturedSlots[activeSlotIndex]),
      profileAssisted: true,
      frameQuality,
      sharpness,
      exposure,
      expression,
      checks: {
        faceOk: true,
        framingOk: true,
        lightingOk,
        sharpnessOk,
        neutralOk: true,
        angleOk: true,
      },
      turnHint: "hold",
      prompt: ready
        ? L(
            `Profile captured (${formatYawTarget(targetSlot.targetYawDeg)}) — hold steady.`,
            `Profil uchwycony (${formatYawTarget(targetSlot.targetYawDeg)}) — trzymaj chwilę.`,
          )
        : !lightingOk
          ? L("Improve lighting on your face.", "Popraw oświetlenie twarzy.")
          : L("Hold steady — image looks blurry.", "Nie ruszaj się — obraz jest rozmyty."),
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
        `Tracker unavailable — position for ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}) and tap Capture.`,
        `Śledzenie niedostępne — ustaw ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}) i kliknij Zrób klatkę.`,
      ),
      completedCount,
      allComplete,
    };
  }

  const faceOk = faceCount === 1 && box !== null;
  const framingOk =
    faceOk &&
    !box.clipped &&
    box.area >= 0.04 &&
    box.area <= 0.75 &&
    box.centerX >= 0.18 &&
    box.centerX <= 0.82 &&
    box.centerY >= 0.18 &&
    box.centerY <= 0.82;

  const { matchedSlotIndex } = pose ? matchPoseToSlot(pose, focusedSlotIndex) : { matchedSlotIndex: null };
  const angleOk = faceOk && matchedSlotIndex !== null;

  const qualityRefSlot = matchedSlotIndex !== null ? CAPTURE16_SLOTS[matchedSlotIndex]! : targetSlot;
  const yawProx = pose
    ? Math.max(0, 100 - (Math.abs(pose.yaw - qualityRefSlot.targetYawDeg) / CAPTURE16_YAW_TOLERANCE_DEG) * 45)
    : 0;
  const levelScore = pose ? Math.max(0, 100 - Math.abs(pose.pitch) * 2.4 - Math.abs(pose.roll) * 2.6) : 0;
  const frameQuality = clamp100(
    0.4 * yawProx + 0.15 * levelScore + 0.25 * sharpness + 0.1 * exposure + 0.1 * expression.score,
  );

  let shouldCaptureSlot: number | null = null;
  let isUpgrade = false;
  if (faceOk && framingOk && lightingOk && sharpnessOk && expression.neutral && matchedSlotIndex !== null) {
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

  let prompt: string;
  if (allComplete && focusedSlotIndex == null) {
    prompt = L(
      "All 16 frames captured! Review the grid or export ZIP.",
      "Wszystkie 16 klatek gotowe! Sprawdź podgląd lub wyeksportuj ZIP.",
    );
  } else if (faceCount > 1) {
    prompt = L("Keep only one person in the frame.", "W kadrze powinna być jedna osoba.");
  } else if (!faceOk || !box) {
    prompt = L(
      `Place your face inside the oval — start with ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
      `Umieść twarz w owalu — cel: ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
    );
  } else if (!lightingOk) {
    prompt = tooDark
      ? L("Move to brighter, even light.", "Przejdź w jaśniejsze, równe światło.")
      : tooBright
        ? L("Too bright — avoid harsh backlight.", "Za jasno — unikaj mocnego światła z tyłu.")
        : L("Even out the lighting on your face.", "Wyrównaj oświetlenie twarzy.");
  } else if (!sharpnessOk) {
    prompt = L("Turn more slowly — frame is blurry.", "Obracaj głowę wolniej — obraz rozmyty.");
  } else if (!framingOk) {
    prompt = box.clipped
      ? L("Step back slightly so your whole face fits.", "Odsuń się nieco, aby cała twarz była w kadrze.")
      : box.area < 0.04
        ? L("Move a little closer.", "Podejdź nieco bliżej.")
        : box.area > 0.75
          ? L("Step back slightly.", "Odsuń się nieco dalej.")
          : L("Center your face inside the oval.", "Wyśrodkuj twarz w owalu.");
  } else if (!expression.neutral && expression.prompt) {
    prompt = expression.prompt;
  } else if (shouldCaptureSlot !== null) {
    const slot = CAPTURE16_SLOTS[shouldCaptureSlot]!;
    prompt = isUpgrade
      ? L(
          `Sharpening slot ${slot.index + 1}/16 (${formatYawTarget(slot.targetYawDeg)})…`,
          `Poprawiam klatkę ${slot.index + 1}/16 (${formatYawTarget(slot.targetYawDeg)})…`,
        )
      : L(
          `Capturing ${slot.index + 1}/16 — ${slotLabel(slot, locale)} (${formatYawTarget(slot.targetYawDeg)})…`,
          `Zapisuję ${slot.index + 1}/16 — ${slotLabel(slot, locale)} (${formatYawTarget(slot.targetYawDeg)})…`,
        );
  } else if (pose && Math.abs(pose.pitch) > targetSlot.maxPitchDeg) {
    prompt =
      pose.pitch > 0
        ? L("Lower your chin slightly.", "Opuść lekko podbródek.")
        : L("Raise your chin slightly.", "Unieś lekko podbródek.");
  } else if (pose && Math.abs(pose.roll) > targetSlot.maxRollDeg) {
    prompt = L("Keep your head level.", "Trzymaj głowę prosto (nie przechylaj na bok).");
  } else if (turnHint === "left") {
    prompt = L(
      `Slowly turn left toward ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
      `Powoli obróć głowę w lewo → ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
    );
  } else if (turnHint === "right") {
    prompt = L(
      `Slowly turn right toward ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
      `Powoli obróć głowę w prawo → ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
    );
  } else {
    prompt = L(
      `Hold steady for ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
      `Trzymaj spokojnie: ${slotLabel(targetSlot, locale)} (${formatYawTarget(targetSlot.targetYawDeg)}).`,
    );
  }

  return {
    activeSlotIndex,
    targetSlot,
    matchedSlotIndex,
    shouldCaptureSlot,
    isUpgrade,
    profileAssisted: false,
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
  meta: { facing?: "user" | "environment"; createdAt?: string } = {},
): Capture16Manifest {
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
      yawRangeDeg: [CAPTURE16_YAW_MIN, CAPTURE16_YAW_MAX],
      sweepOrder: "left-to-front-to-right",
    },
    missingSlots,
    views: sorted.map((frame) => {
      const slot = CAPTURE16_SLOTS[frame.slotIndex]!;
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
  meta: { facing?: "user" | "environment"; createdAt?: string } = {},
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
  meta: { facing?: "user" | "environment"; createdAt?: string } = {},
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
