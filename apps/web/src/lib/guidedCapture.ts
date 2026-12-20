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
