import { exposureScore, sharpnessScore, type PixelStats } from "@facelab/domain/analysis/quality";
import type { LandmarkSet } from "@facelab/domain/landmarks/types";
import type { MeshPoint } from "@/lib/detectionQuality";

export type CaptureMode = "front" | "side";
export type CaptureCheckId = "face" | "framing" | "angle" | "lighting" | "sharpness";

export interface GuidedFaceBox {
  /** Normalized 0..1 bounding box dimensions and center. */
  width: number;
  height: number;
  area: number;
  centerX: number;
  centerY: number;
  clipped: boolean;
}

export interface GuidedFrameInput {
  mode: CaptureMode;
  faceCount: number;
  box: GuidedFaceBox | null;
  pose: { yaw: number; pitch: number; roll: number } | null;
  stats: PixelStats;
  /** False when the on-device detector could not run; lighting/sharpness still evaluate. */
  detectorAvailable?: boolean;
}

export interface GuidedCheck {
  ok: boolean;
  label: string;
}

export interface GuidedEvaluation {
  checks: Record<CaptureCheckId, GuidedCheck>;
  ready: boolean;
  prompt: string;
}

export const AUTO_CAPTURE_STABLE_FRAMES = 3;

export const nextStableCount = (current: number, ready: boolean): number =>
  ready ? Math.min(AUTO_CAPTURE_STABLE_FRAMES, current + 1) : 0;

/** Normalized bounding box and center from detected landmark pixel coordinates. */
export const faceBoxFromPoints = (
  points: readonly MeshPoint[],
  imageWidth: number,
  imageHeight: number,
): GuidedFaceBox | null => {
  if (points.length < 4 || imageWidth <= 0 || imageHeight <= 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const nx = p.x / imageWidth;
    const ny = p.y / imageHeight;
    if (nx < minX) minX = nx;
    if (nx > maxX) maxX = nx;
    if (ny < minY) minY = ny;
    if (ny > maxY) maxY = ny;
  }
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  const edge = 0.02;
  return {
    width,
    height,
    area: width * height,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
    clipped: minX < edge || minY < edge || maxX > 1 - edge || maxY > 1 - edge,
  };
};

const evaluatePixels = (stats: PixelStats) => {
  const exposure = exposureScore(stats.meanLuma, stats.clippedHighlights, stats.clippedShadows);
  const sharp = sharpnessScore(stats.laplacianVariance);
  const tooDark = stats.meanLuma < 55;
  const tooBright = stats.meanLuma > 215 || stats.clippedHighlights > 0.25;
  const lightingOk = !tooDark && !tooBright && exposure >= 45;
  const sharpnessOk = sharp >= 20;
  return { lightingOk, sharpnessOk, tooDark, tooBright };
};

/** Evaluates one live video frame and returns actionable plain-language coaching. */
export const evaluateGuidedFrame = (input: GuidedFrameInput): GuidedEvaluation => {
  const { mode, faceCount, box, pose, stats, detectorAvailable = true } = input;
  const { lightingOk, sharpnessOk, tooDark, tooBright } = evaluatePixels(stats);

  const lightingCheck: GuidedCheck = {
    ok: lightingOk,
    label: lightingOk ? "Light OK" : tooDark ? "Too dark" : tooBright ? "Too bright" : "Uneven light",
  };
  const sharpnessCheck: GuidedCheck = {
    ok: sharpnessOk,
    label: sharpnessOk ? "Sharp" : "Blurry",
  };

  if (mode === "side") {
    const ready = lightingOk && sharpnessOk;
    let prompt = "Turn your head 90° sideways inside the guide, look level, then tap Take photo.";
    if (!lightingOk) {
      prompt = tooDark ? "Move to brighter, even light." : "Too bright — avoid harsh backlight.";
    } else if (!sharpnessOk) {
      prompt = "Hold steady so the frame stays sharp.";
    }
    return {
      checks: {
        face: { ok: true, label: "Profile (manual)" },
        framing: { ok: true, label: "Fit inside oval" },
        angle: { ok: true, label: "Side 90°" },
        lighting: lightingCheck,
        sharpness: sharpnessCheck,
      },
      ready,
      prompt,
    };
  }

  if (!detectorAvailable) {
    const ready = lightingOk && sharpnessOk;
    return {
      checks: {
        face: { ok: false, label: "Check unavailable" },
        framing: { ok: true, label: "Fit inside oval" },
        angle: { ok: true, label: "Look straight" },
        lighting: lightingCheck,
        sharpness: sharpnessCheck,
      },
      ready: false,
      prompt: !lightingOk
        ? tooDark
          ? "Move to brighter, even light, then tap Take photo."
          : "Too bright — avoid harsh backlight, then tap Take photo."
        : !ready
          ? "Hold steady, line up in the guide, and tap Take photo."
          : "Face check unavailable — line up in the guide and tap Take photo.",
    };
  }

  const singleFace = faceCount === 1 && box !== null;
  const centered =
    box !== null && box.centerX >= 0.28 && box.centerX <= 0.72 && box.centerY >= 0.25 && box.centerY <= 0.75;
  const goodSize = box !== null && !box.clipped && box.area >= 0.06 && box.area <= 0.65;
  const framingOk = singleFace && centered && goodSize;

  const yawOk = !pose || Math.abs(pose.yaw) <= 10;
  const pitchOk = !pose || Math.abs(pose.pitch) <= 12;
  const rollOk = !pose || Math.abs(pose.roll) <= 6;
  const angleOk = singleFace && yawOk && pitchOk && rollOk;

  const ready = singleFace && framingOk && angleOk && lightingOk && sharpnessOk;

  let prompt = "Hold still — capturing…";
  if (faceCount > 1) {
    prompt = "Only one person in the frame.";
  } else if (!singleFace || box === null) {
    prompt = "Place your face inside the guide.";
  } else if (!lightingOk) {
    prompt = tooDark
      ? "Move to brighter, even light."
      : tooBright
        ? "Too bright — avoid harsh backlight."
        : "Even out the lighting on your face.";
  } else if (!sharpnessOk) {
    prompt = "Hold steady — image looks blurry.";
  } else if (box.clipped) {
    prompt = "Step back slightly so your whole face fits.";
  } else if (box.area < 0.06) {
    prompt = "Move a little closer.";
  } else if (box.area > 0.65) {
    prompt = "Step back slightly.";
  } else if (!centered) {
    prompt = "Center your face inside the guide.";
  } else if (!yawOk) {
    prompt = "Look straight at the camera.";
  } else if (!pitchOk) {
    prompt = pose && pose.pitch > 0 ? "Lower your chin slightly." : "Raise your chin slightly.";
  } else if (!rollOk) {
    prompt = "Keep your head level.";
  }

  return {
    checks: {
      face: { ok: singleFace, label: faceCount > 1 ? `${faceCount} faces` : singleFace ? "1 face" : "No face" },
      framing: { ok: framingOk, label: framingOk ? "Framed" : box && box.area < 0.06 ? "Too far" : "Adjust distance" },
      angle: { ok: angleOk, label: angleOk ? "Level" : "Straighten" },
      lighting: lightingCheck,
      sharpness: sharpnessCheck,
    },
    ready,
    prompt,
  };
};

// ----------------------------------------------------------------------- 5-step multi-angle sweep

export type SweepStepId = "front" | "threeQuarterLeft" | "threeQuarterRight" | "sideLeft" | "sideRight";
export type TurnDirection = "center" | "left" | "right";

export const SWEEP_STEPS: readonly SweepStepId[] = [
  "front",
  "threeQuarterLeft",
  "threeQuarterRight",
  "sideLeft",
  "sideRight",
];

export interface SweepStepSpec {
  readonly id: SweepStepId;
  readonly mode: CaptureMode;
  readonly targetView: "front" | "threeQuarter" | "side";
  readonly direction: TurnDirection;
  readonly labelEn: string;
  readonly labelPl: string;
  readonly yawRange: readonly [number, number];
  readonly maxPitchDeg: number;
  readonly maxRollDeg: number;
}

export const SWEEP_STEP_SPECS: Record<SweepStepId, SweepStepSpec> = {
  front: {
    id: "front",
    mode: "front",
    targetView: "front",
    direction: "center",
    labelEn: "Front",
    labelPl: "Przód",
    yawRange: [-12, 12],
    maxPitchDeg: 14,
    maxRollDeg: 8,
  },
  threeQuarterLeft: {
    id: "threeQuarterLeft",
    mode: "front",
    targetView: "threeQuarter",
    direction: "left",
    labelEn: "3/4 Left",
    labelPl: "Półprofil L",
    yawRange: [-44, -18],
    maxPitchDeg: 16,
    maxRollDeg: 14,
  },
  threeQuarterRight: {
    id: "threeQuarterRight",
    mode: "front",
    targetView: "threeQuarter",
    direction: "right",
    labelEn: "3/4 Right",
    labelPl: "Półprofil P",
    yawRange: [18, 44],
    maxPitchDeg: 16,
    maxRollDeg: 14,
  },
  sideLeft: {
    id: "sideLeft",
    mode: "side",
    targetView: "side",
    direction: "left",
    labelEn: "Profile Left",
    labelPl: "Profil L",
    yawRange: [-78, -44],
    maxPitchDeg: 18,
    maxRollDeg: 18,
  },
  sideRight: {
    id: "sideRight",
    mode: "side",
    targetView: "side",
    direction: "right",
    labelEn: "Profile Right",
    labelPl: "Profil P",
    yawRange: [44, 78],
    maxPitchDeg: 18,
    maxRollDeg: 18,
  },
};

export interface SweepFrameInput extends Omit<GuidedFrameInput, "mode"> {
  /** Most recent yaw observed while the user was rotating toward this angle (used for profile lock assist). */
  recentYawDeg?: number | null;
  /** Locale for coaching prompts. Defaults to "en". */
  locale?: "en" | "pl";
}

export interface SweepEvaluation extends GuidedEvaluation {
  readonly step: SweepStepId;
  readonly direction: TurnDirection;
  readonly profileAssisted: boolean;
}

/**
 * Evaluates a single frame against one step of the 5-angle live scan sweep.
 *
 * Uses realistic yaw windows where MediaPipe FaceLandmarker stays confident (`±18..44°` for 3/4,
 * `±44..78°` for profile). If tracking briefly drops past `±38°` during a pure profile turn while
 * lighting and sharpness remain good, profile-lock assist lets auto-capture complete smoothly
 * instead of hanging forever.
 */
export const evaluateSweepFrame = (step: SweepStepId, input: SweepFrameInput): SweepEvaluation => {
  const spec = SWEEP_STEP_SPECS[step];
  const pl = input.locale === "pl";
  const { faceCount, box, pose, stats, detectorAvailable = true, recentYawDeg = null } = input;
  const { lightingOk, sharpnessOk, tooDark, tooBright } = evaluatePixels(stats);

  const lightingCheck: GuidedCheck = {
    ok: lightingOk,
    label: lightingOk
      ? pl
        ? "Światło OK"
        : "Light OK"
      : tooDark
        ? pl
          ? "Za ciemno"
          : "Too dark"
        : tooBright
          ? pl
            ? "Za jasno"
            : "Too bright"
          : pl
            ? "Nierówne światło"
            : "Uneven light",
  };
  const sharpnessCheck: GuidedCheck = {
    ok: sharpnessOk,
    label: sharpnessOk ? (pl ? "Ostry" : "Sharp") : pl ? "Rozmyty" : "Blurry",
  };

  const isSideStep = step === "sideLeft" || step === "sideRight";
  const isLeftStep = step === "threeQuarterLeft" || step === "sideLeft";
  const [minYaw, maxYaw] = spec.yawRange;

  // Profile-lock assist: MediaPipe drops landmarks at extreme yaw (~75–90°).
  const crossedThreshold =
    isSideStep &&
    recentYawDeg !== null &&
    Number.isFinite(recentYawDeg) &&
    (step === "sideLeft" ? recentYawDeg <= -38 : recentYawDeg >= 38);

  if (isSideStep && faceCount === 0 && crossedThreshold) {
    const ready = lightingOk && sharpnessOk;
    return {
      step,
      direction: spec.direction,
      profileAssisted: true,
      ready,
      prompt: ready
        ? pl
          ? "Profil uchwycony — trzymaj chwilę…"
          : "Profile angle reached — holding steady…"
        : !lightingOk
          ? pl
            ? "Popraw oświetlenie twarzy."
            : "Move to brighter, even light."
          : pl
            ? "Nie ruszaj się — obraz jest rozmyty."
            : "Hold steady so the frame stays sharp.",
      checks: {
        face: { ok: true, label: pl ? "Profil" : "Profile" },
        framing: { ok: true, label: pl ? "Kadr OK" : "Framed" },
        angle: { ok: true, label: pl ? spec.labelPl : spec.labelEn },
        lighting: lightingCheck,
        sharpness: sharpnessCheck,
      },
    };
  }

  if (!detectorAvailable) {
    return {
      step,
      direction: spec.direction,
      profileAssisted: false,
      ready: false,
      prompt: pl ? "Ustaw głowę w owalu i kliknij przycisk zdjęcia." : "Line up in the guide and tap Take photo.",
      checks: {
        face: { ok: false, label: pl ? "Brak detekcji" : "Check unavailable" },
        framing: { ok: true, label: pl ? "Owal" : "Fit inside oval" },
        angle: { ok: true, label: pl ? spec.labelPl : spec.labelEn },
        lighting: lightingCheck,
        sharpness: sharpnessCheck,
      },
    };
  }

  const singleFace = faceCount === 1 && box !== null;
  const centered =
    box !== null &&
    box.centerX >= (isSideStep ? 0.2 : 0.25) &&
    box.centerX <= (isSideStep ? 0.8 : 0.75) &&
    box.centerY >= 0.2 &&
    box.centerY <= 0.8;
  const minArea = isSideStep ? 0.04 : 0.055;
  const goodSize = box !== null && !box.clipped && box.area >= minArea && box.area <= 0.7;
  const framingOk = singleFace && centered && goodSize;

  const yaw = pose?.yaw ?? 0;
  const pitch = pose?.pitch ?? 0;
  const roll = pose?.roll ?? 0;

  const yawOk = !!pose && yaw >= minYaw && yaw <= maxYaw;
  const pitchOk = !!pose && Math.abs(pitch) <= spec.maxPitchDeg;
  const rollOk = !!pose && Math.abs(roll) <= spec.maxRollDeg;
  const angleOk = singleFace && yawOk && pitchOk && rollOk;
  const ready = singleFace && framingOk && angleOk && lightingOk && sharpnessOk;

  let prompt: string;
  if (ready) {
    prompt = pl ? "Świetnie — trzymaj chwilę…" : "Perfect — holding steady…";
  } else if (faceCount > 1) {
    prompt = pl ? "W kadrze powinna być jedna osoba." : "Only one person in the frame.";
  } else if (!singleFace || box === null) {
    prompt = isSideStep
      ? pl
        ? isLeftStep
          ? "Obróć głowę w lewo do profilu."
          : "Obróć głowę w prawo do profilu."
        : isLeftStep
          ? "Turn your head left into profile."
          : "Turn your head right into profile."
      : pl
        ? "Umieść twarz w owalu."
        : "Place your face inside the guide.";
  } else if (!lightingOk) {
    prompt = tooDark
      ? pl
        ? "Przejdź w jaśniejsze, równe światło."
        : "Move to brighter, even light."
      : tooBright
        ? pl
          ? "Za jasno — unikaj światła z tyłu."
          : "Too bright — avoid harsh backlight."
        : pl
          ? "Wyrównaj oświetlenie twarzy."
          : "Even out the lighting on your face.";
  } else if (!sharpnessOk) {
    prompt = pl ? "Trzymaj stabilnie — obraz rozmyty." : "Hold steady — image looks blurry.";
  } else if (box.clipped) {
    prompt = pl ? "Odsuń się nieco od aparatu." : "Step back slightly so your whole face fits.";
  } else if (box.area < minArea) {
    prompt = pl ? "Podejdź nieco bliżej." : "Move a little closer.";
  } else if (box.area > 0.7) {
    prompt = pl ? "Odsuń się nieco dalej." : "Step back slightly.";
  } else if (!centered) {
    prompt = pl ? "Wyśrodkuj twarz w owalu." : "Center your face inside the guide.";
  } else if (!yawOk) {
    if (step === "front") {
      prompt = pl ? "Spójrz prosto w kamerę." : "Look straight at the camera.";
    } else if (isLeftStep) {
      prompt =
        yaw > maxYaw
          ? pl
            ? isSideStep
              ? "Obróć głowę bardziej w lewo (profil)."
              : "Obróć głowę lekko w lewo."
            : isSideStep
              ? "Turn further left into profile."
              : "Turn your head gently left."
          : pl
            ? "Cofnij głowę minimalnie do środka."
            : "Turn back slightly toward center.";
    } else {
      prompt =
        yaw < minYaw
          ? pl
            ? isSideStep
              ? "Obróć głowę bardziej w prawo (profil)."
              : "Obróć głowę lekko w prawo."
            : isSideStep
              ? "Turn further right into profile."
              : "Turn your head gently right."
          : pl
            ? "Cofnij głowę minimalnie do środka."
            : "Turn back slightly toward center.";
    }
  } else if (!pitchOk) {
    prompt =
      pitch > 0
        ? pl
          ? "Opuść lekko podbródek."
          : "Lower your chin slightly."
        : pl
          ? "Unieś lekko podbródek."
          : "Raise your chin slightly.";
  } else {
    prompt = pl ? "Trzymaj głowę prosto." : "Keep your head level.";
  }

  return {
    step,
    direction: spec.direction,
    profileAssisted: false,
    ready,
    prompt,
    checks: {
      face: {
        ok: singleFace,
        label:
          faceCount > 1
            ? pl
              ? `${faceCount} twarze`
              : `${faceCount} faces`
            : singleFace
              ? pl
                ? "1 twarz"
                : "1 face"
              : pl
                ? "Brak"
                : "No face",
      },
      framing: {
        ok: framingOk,
        label: framingOk ? (pl ? "Kadr OK" : "Framed") : pl ? "Popraw kadr" : "Adjust distance",
      },
      angle: {
        ok: angleOk,
        label: angleOk ? (pl ? "Kąt OK" : "Angle OK") : pl ? spec.labelPl : spec.labelEn,
      },
      lighting: lightingCheck,
      sharpness: sharpnessCheck,
    },
  };
};

// ---------------------------------------------------------------------- multi-angle 3D fusion

const meshZRange = (mesh: readonly (readonly [number, number, number])[]): number => {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [, , z] of mesh) {
    if (!Number.isFinite(z)) continue;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return Number.isFinite(minZ) && maxZ > minZ ? maxZ - minZ : 0;
};

/**
 * Pure post-processing step that enriches a front 468-pt `mesh3d` using depth span and landmark
 * z-relief captured from stabilized 3/4 and profile angles. Never mutates 2D canonical landmarks.
 */
export function fuseMultiAngleMesh3d(
  frontSet: LandmarkSet,
  sideSets: readonly (LandmarkSet | undefined)[],
): LandmarkSet {
  const baseMesh = frontSet.mesh3d;
  if (!baseMesh || baseMesh.length < 468) return frontSet;

  const validSideMeshes = sideSets
    .map((s) => s?.mesh3d)
    .filter((m): m is [number, number, number][] => Boolean(m && m.length >= 468));

  if (validSideMeshes.length === 0) return frontSet;

  const frontSpan = meshZRange(baseMesh);
  if (frontSpan <= 1e-5) return frontSet;

  const sideSpans = validSideMeshes.map(meshZRange).filter((span) => span > 1e-5);
  if (sideSpans.length === 0) return frontSet;

  const avgSideSpan = sideSpans.reduce((sum, s) => sum + s, 0) / sideSpans.length;
  // Blend gently toward multi-angle depth relief without distorting facial proportions.
  const rawScale = avgSideSpan / frontSpan;
  const clampedScale = Math.max(0.88, Math.min(1.18, 0.72 + 0.28 * rawScale));

  const meanZ = baseMesh.reduce((sum, [, , z]) => sum + (Number.isFinite(z) ? z : 0), 0) / baseMesh.length;

  const fusedMesh: [number, number, number][] = baseMesh.map(([x, y, z], idx) => {
    let weightedZ = meanZ + (z - meanZ) * clampedScale;
    let totalWeight = 1;
    // Blend local relative z-relief softly from side views for vertices with high stability.
    for (const sideMesh of validSideMeshes) {
      const sv = sideMesh[idx];
      if (!sv || !Number.isFinite(sv[2])) continue;
      const sideMeanZ = sv[2];
      weightedZ += sideMeanZ * 0.12;
      totalWeight += 0.12;
    }
    const finalZ = Math.round((weightedZ / totalWeight) * 10_000) / 10_000;
    return [x, y, finalZ];
  });

  // Only update confidence slightly when side confirmation is present; keep 2D coordinates identical.
  const boostedPoints: LandmarkSet["points"] = {};
  for (const [id, pt] of Object.entries(frontSet.points)) {
    const seenInSide = sideSets.some((s) => Boolean(s?.points[id]));
    boostedPoints[id] = seenInSide
      ? { ...pt, confidence: Math.min(1, Math.round((pt.confidence + 0.03) * 1000) / 1000) }
      : pt;
  }

  return {
    ...frontSet,
    points: boostedPoints,
    mesh3d: fusedMesh,
  };
}

// ------------------------------------------------------------ continuous live 3D sweep (FaceID-style)

export const SWEEP_RING_SECTORS = 24;

export type ContinuousSweepDirection = "center" | "left" | "right" | "up" | "down" | "done";
export type ContinuousSweepBucket = "front" | "threeQuarterLeft" | "threeQuarterRight" | "sideLeft" | "sideRight";

export interface ContinuousSweepMilestones {
  readonly front: boolean;
  readonly left: boolean;
  readonly right: boolean;
  readonly up: boolean;
  readonly down: boolean;
}

export interface ContinuousSweepState {
  /** 24 radial sectors clockwise from 12 o'clock (`0` = top/up, `6` = right, `12` = bottom/down, `18` = left). */
  readonly ringSectors: readonly boolean[];
  readonly frontSamples: number;
  readonly leftSamples: number;
  readonly rightSamples: number;
  readonly upSamples: number;
  readonly downSamples: number;
  readonly milestones: ContinuousSweepMilestones;
  /** Smoothly increasing 0..1 overall completion ratio. */
  readonly progress: number;
  readonly nextDirection: ContinuousSweepDirection;
  readonly complete: boolean;
}

export interface ContinuousSweepFrameInput {
  readonly faceCount: number;
  readonly box: GuidedFaceBox | null;
  readonly pose: { yaw: number; pitch: number; roll: number } | null;
  readonly stats: PixelStats;
  readonly neutralExpression?: boolean;
  readonly expressionIssues?: readonly string[];
  readonly locale?: "en" | "pl";
}

export interface ContinuousSweepStepResult {
  readonly state: ContinuousSweepState;
  readonly bucket: ContinuousSweepBucket | null;
  readonly frameQuality: number;
  readonly prompt: string;
  readonly trackingOk: boolean;
}

const FRONT_SAMPLES_TARGET = 3;
const TURN_SAMPLES_TARGET = 2;

export const createContinuousSweepState = (): ContinuousSweepState => ({
  ringSectors: Array.from({ length: SWEEP_RING_SECTORS }, () => false),
  frontSamples: 0,
  leftSamples: 0,
  rightSamples: 0,
  upSamples: 0,
  downSamples: 0,
  milestones: { front: false, left: false, right: false, up: false, down: false },
  progress: 0,
  nextDirection: "center",
  complete: false,
});

/** Classifies a head pose into the keyframe bucket used for background multi-angle capture. */
export const classifyContinuousPoseBucket = (
  pose: { yaw: number; pitch: number; roll: number } | null,
): ContinuousSweepBucket | null => {
  if (!pose || !Number.isFinite(pose.yaw) || !Number.isFinite(pose.pitch) || !Number.isFinite(pose.roll)) {
    return null;
  }
  const { yaw, pitch, roll } = pose;
  if (Math.abs(yaw) <= 12 && Math.abs(pitch) <= 12 && Math.abs(roll) <= 10) return "front";
  if (yaw <= -16 && yaw >= -46 && Math.abs(pitch) <= 22) return "threeQuarterLeft";
  if (yaw >= 16 && yaw <= 46 && Math.abs(pitch) <= 22) return "threeQuarterRight";
  if (yaw < -46 && yaw >= -82 && Math.abs(pitch) <= 22) return "sideLeft";
  if (yaw > 46 && yaw <= 82 && Math.abs(pitch) <= 22) return "sideRight";
  return null;
};

/** Partitions sweep captures into explicit front, 3/4, and side buckets without mistaking 3/4 (mode: "front") for front. */
export const partitionSweepCaptures = <T extends { step?: SweepStepId; mode: CaptureMode }>(
  captures: readonly T[],
): { front?: T; threeQuarters: T[]; sides: T[] } => ({
  front: captures.find((c) => c.step === "front" || (!c.step && c.mode === "front")),
  threeQuarters: captures.filter((c) => c.step === "threeQuarterLeft" || c.step === "threeQuarterRight"),
  sides: captures.filter((c) => c.step === "sideLeft" || c.step === "sideRight" || (!c.step && c.mode === "side")),
});

/** Scores a live sweep frame (`0..100`) to pick the sharpest, best-aligned keyframe per angle bucket. */
export const scoreSweepKeyframe = (
  pose: { yaw: number; pitch: number; roll: number } | null,
  stats: PixelStats,
  bucket: ContinuousSweepBucket,
  neutralExpression = true,
): number => {
  const exposure = exposureScore(stats.meanLuma, stats.clippedHighlights, stats.clippedShadows);
  const sharp = sharpnessScore(stats.laplacianVariance);
  let poseScore = 55;
  if (pose && Number.isFinite(pose.yaw) && Number.isFinite(pose.pitch) && Number.isFinite(pose.roll)) {
    const targetYaw =
      bucket === "front"
        ? 0
        : bucket === "threeQuarterLeft"
          ? -30
          : bucket === "threeQuarterRight"
            ? 30
            : bucket === "sideLeft"
              ? -60
              : 60;
    const yawErr = Math.abs(pose.yaw - targetYaw);
    poseScore = Math.max(0, Math.min(100, 100 - yawErr * 2.2 - Math.abs(pose.pitch) * 1.4 - Math.abs(pose.roll) * 1.3));
  }
  const neutralPenalty = neutralExpression ? 0 : 18;
  return Math.max(0, Math.min(100, 0.45 * poseScore + 0.35 * sharp + 0.2 * exposure - neutralPenalty));
};

const markSectorArc = (sectors: boolean[], centerIndex: number, spread = 1) => {
  for (let offset = -spread; offset <= spread; offset++) {
    const idx = (((centerIndex + offset) % SWEEP_RING_SECTORS) + SWEEP_RING_SECTORS) % SWEEP_RING_SECTORS;
    sectors[idx] = true;
  }
};

const directionPrompt = (direction: ContinuousSweepDirection, pl: boolean): string => {
  switch (direction) {
    case "center":
      return pl ? "Spójrz prosto w kamerę" : "Look straight at the camera";
    case "left":
      return pl ? "Powoli obróć głowę w lewo" : "Slowly turn your head left";
    case "right":
      return pl ? "Powoli obróć głowę w prawo" : "Slowly turn your head right";
    case "up":
      return pl ? "Lekko unieś podbródek" : "Tilt your chin slightly up";
    case "down":
      return pl ? "Lekko opuść podbródek" : "Tilt your chin slightly down";
    case "done":
      return pl ? "Skan 3D gotowy!" : "3D scan complete!";
  }
};

const nextDirectionFor = (m: ContinuousSweepMilestones): ContinuousSweepDirection => {
  if (!m.front) return "center";
  if (!m.left) return "left";
  if (!m.right) return "right";
  if (!m.up) return "up";
  if (!m.down) return "down";
  return "done";
};

/**
 * Advances the continuous 3D FaceID-style sweep state with one live camera frame.
 * Every visited yaw/pitch sector smoothly fills the 24-sector ring without pausing or requiring
 * manual shutter clicks.
 */
export const advanceContinuousSweep = (
  prev: ContinuousSweepState,
  input: ContinuousSweepFrameInput,
): ContinuousSweepStepResult => {
  const pl = input.locale === "pl";
  if (prev.complete) {
    return {
      state: prev,
      bucket: null,
      frameQuality: 100,
      prompt: directionPrompt("done", pl),
      trackingOk: true,
    };
  }

  const { faceCount, box, pose, stats, neutralExpression = true, expressionIssues = [] } = input;
  const { lightingOk, sharpnessOk, tooDark, tooBright } = evaluatePixels(stats);

  if (faceCount > 1) {
    return {
      state: prev,
      bucket: null,
      frameQuality: 0,
      prompt: pl ? "W kadrze powinna być jedna osoba" : "Only one person in the frame",
      trackingOk: false,
    };
  }
  if (faceCount !== 1 || !box || !pose) {
    return {
      state: prev,
      bucket: null,
      frameQuality: 0,
      prompt: pl ? "Umieść twarz w pierścieniu" : "Position your face in the ring",
      trackingOk: false,
    };
  }
  if (box.clipped) {
    return {
      state: prev,
      bucket: null,
      frameQuality: 0,
      prompt: pl ? "Odsuń się nieco od aparatu" : "Step back slightly so your whole face fits",
      trackingOk: false,
    };
  }
  if (box.area < 0.045) {
    return {
      state: prev,
      bucket: null,
      frameQuality: 0,
      prompt: pl ? "Podejdź nieco bliżej" : "Move a little closer",
      trackingOk: false,
    };
  }
  if (box.area > 0.72) {
    return {
      state: prev,
      bucket: null,
      frameQuality: 0,
      prompt: pl ? "Odsuń się nieco dalej" : "Step back slightly",
      trackingOk: false,
    };
  }
  if (!lightingOk) {
    return {
      state: prev,
      bucket: null,
      frameQuality: 0,
      prompt: tooDark
        ? pl
          ? "Przejdź w jaśniejsze, równe światło"
          : "Move to brighter, even light"
        : tooBright
          ? pl
            ? "Za jasno — unikaj światła z tyłu"
            : "Too bright — avoid harsh backlight"
          : pl
            ? "Wyrównaj oświetlenie twarzy"
            : "Even out the lighting on your face",
      trackingOk: false,
    };
  }

  const sectors = [...prev.ringSectors];
  let frontSamples = prev.frontSamples;
  let leftSamples = prev.leftSamples;
  let rightSamples = prev.rightSamples;
  let upSamples = prev.upSamples;
  let downSamples = prev.downSamples;

  const { yaw, pitch, roll } = pose;
  const inFront = Math.abs(yaw) <= 12 && Math.abs(pitch) <= 12 && Math.abs(roll) <= 10;
  const inLeft = yaw <= -16 && yaw >= -62 && Math.abs(pitch) <= 22;
  const inRight = yaw >= 16 && yaw <= 62 && Math.abs(pitch) <= 22;
  const inUp = pitch >= 6.5 && Math.abs(yaw) <= 38;
  const inDown = pitch <= -6.5 && Math.abs(yaw) <= 38;

  if (inFront && sharpnessOk && neutralExpression) {
    frontSamples = Math.min(FRONT_SAMPLES_TARGET, frontSamples + 1);
  }
  if (inLeft && sharpnessOk) {
    leftSamples = Math.min(TURN_SAMPLES_TARGET, leftSamples + 1);
    markSectorArc(sectors, 18, 2);
  }
  if (inRight && sharpnessOk) {
    rightSamples = Math.min(TURN_SAMPLES_TARGET, rightSamples + 1);
    markSectorArc(sectors, 6, 2);
  }
  if (inUp && sharpnessOk) {
    upSamples = Math.min(TURN_SAMPLES_TARGET, upSamples + 1);
    markSectorArc(sectors, 0, 2);
  }
  if (inDown && sharpnessOk) {
    downSamples = Math.min(TURN_SAMPLES_TARGET, downSamples + 1);
    markSectorArc(sectors, 12, 2);
  }

  // Continuously illuminate the exact radial ring sector matching the live head turn vector.
  const dx = yaw / 24;
  const dy = -pitch / 11;
  const mag = Math.hypot(dx, dy);
  if (mag >= 0.42 && sharpnessOk) {
    const rad = Math.atan2(dx, -dy);
    const norm = (rad + Math.PI * 2) % (Math.PI * 2);
    const sectorIdx = Math.floor((norm / (Math.PI * 2)) * SWEEP_RING_SECTORS) % SWEEP_RING_SECTORS;
    markSectorArc(sectors, sectorIdx, 1);
  }

  const milestones: ContinuousSweepMilestones = {
    front: frontSamples >= FRONT_SAMPLES_TARGET,
    left: leftSamples >= TURN_SAMPLES_TARGET,
    right: rightSamples >= TURN_SAMPLES_TARGET,
    up: upSamples >= TURN_SAMPLES_TARGET,
    down: downSamples >= TURN_SAMPLES_TARGET,
  };

  const complete = milestones.front && milestones.left && milestones.right && milestones.up && milestones.down;
  if (complete) {
    for (let i = 0; i < SWEEP_RING_SECTORS; i++) sectors[i] = true;
  }

  const filledSectors = sectors.reduce((sum, on) => sum + (on ? 1 : 0), 0);
  const milestoneRatio =
    (Math.min(1, frontSamples / FRONT_SAMPLES_TARGET) * 0.24 +
      Math.min(1, leftSamples / TURN_SAMPLES_TARGET) * 0.2 +
      Math.min(1, rightSamples / TURN_SAMPLES_TARGET) * 0.2 +
      Math.min(1, upSamples / TURN_SAMPLES_TARGET) * 0.1 +
      Math.min(1, downSamples / TURN_SAMPLES_TARGET) * 0.1) /
    0.84;
  const sectorRatio = Math.min(1, filledSectors / 16);
  const progress = complete ? 1 : Math.min(0.98, Math.max(prev.progress, milestoneRatio * 0.72 + sectorRatio * 0.28));
  const nextDirection = nextDirectionFor(milestones);

  const bucket = sharpnessOk ? classifyContinuousPoseBucket(pose) : null;
  const frameQuality = bucket ? scoreSweepKeyframe(pose, stats, bucket, neutralExpression) : 0;

  let prompt: string;
  if (complete) {
    prompt = directionPrompt("done", pl);
  } else if (!sharpnessOk) {
    prompt = pl ? "Obracaj głowę nieco wolniej" : "Turn your head a bit more slowly";
  } else if (!milestones.front && expressionIssues.length > 0) {
    prompt = pl ? "Rozluźnij twarz i spójrz prosto" : "Relax your expression and look straight";
  } else {
    prompt = directionPrompt(nextDirection, pl);
  }

  return {
    state: {
      ringSectors: sectors,
      frontSamples,
      leftSamples,
      rightSamples,
      upSamples,
      downSamples,
      milestones,
      progress,
      nextDirection,
      complete,
    },
    bucket,
    frameQuality,
    prompt,
    trackingOk: true,
  };
};

/**
 * Projects a normalized MediaPipe landmark `(nx, ny)` from video dimensions onto an `object-cover`
 * display canvas, optionally mirroring horizontally for front-facing selfie preview.
 */
export const projectArMeshPoint = (
  nx: number,
  ny: number,
  videoWidth: number,
  videoHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  mirrored: boolean,
): { x: number; y: number } => {
  if (videoWidth <= 0 || videoHeight <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return { x: 0, y: 0 };
  }
  const scale = Math.max(canvasWidth / videoWidth, canvasHeight / videoHeight);
  const renderedW = videoWidth * scale;
  const renderedH = videoHeight * scale;
  const offsetX = (canvasWidth - renderedW) / 2;
  const offsetY = (canvasHeight - renderedH) / 2;
  const rawX = offsetX + nx * renderedW;
  const y = offsetY + ny * renderedH;
  return { x: mirrored ? canvasWidth - rawX : rawX, y };
};
