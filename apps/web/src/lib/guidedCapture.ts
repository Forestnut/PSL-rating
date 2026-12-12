import { exposureScore, sharpnessScore, type PixelStats } from "@facelab/domain/analysis/quality";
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
