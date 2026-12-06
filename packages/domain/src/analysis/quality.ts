/**
 * Image quality assessment.
 *
 * Two deterministic layers:
 *   1. Pixel statistics computed from a downscaled grayscale copy (sharpness, exposure, contrast).
 *   2. Geometric checks against the detected landmark set (face coverage, roll, yaw, completeness).
 *
 * No model is involved, so the report is reproducible and explains itself. Body-camera effects
 * (perspective distortion, focal length) cannot be measured from a single frame; the report says so
 * instead of pretending to detect them.
 */
import type { LandmarkPoint, LandmarkSet, ViewType } from "../landmarks/types";
import { CORE_LANDMARKS_BY_VIEW, isCorePlaced } from "../landmarks/catalog";
import type { HeadPose, ImageQualityReport, QualityIssue } from "./types";

export interface PixelStats {
  laplacianVariance: number;
  meanLuma: number;
  clippedHighlights: number;
  clippedShadows: number;
  /** Standard deviation of luma, 0–255 scale. */
  contrast: number;
  width: number;
  height: number;
}

/** Compute image statistics from a downscaled RGBA buffer (max 256 px on the long edge). */
export const analysePixels = (rgba: Uint8ClampedArray, width: number, height: number): PixelStats => {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    gray[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  let sum = 0;
  let highlights = 0;
  let shadows = 0;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    sum += v;
    if (v > 250) highlights++;
    if (v < 5) shadows++;
  }
  const mean = sum / gray.length;
  let varianceSum = 0;
  for (let i = 0; i < gray.length; i++) varianceSum += (gray[i] - mean) ** 2;
  const stdDev = Math.sqrt(varianceSum / gray.length);

  // 4-neighbour Laplacian, excluding the border.
  let lapSum = 0;
  let lapSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width];
      lapSum += lap;
      lapSq += lap * lap;
      count++;
    }
  }
  const lapMean = count ? lapSum / count : 0;
  const lapVar = count ? lapSq / count - lapMean * lapMean : 0;

  return {
    laplacianVariance: Math.max(0, lapVar),
    meanLuma: mean,
    clippedHighlights: highlights / gray.length,
    clippedShadows: shadows / gray.length,
    contrast: stdDev,
    width,
    height,
  };
};

/** Sharpness 0–100 from Laplacian variance, log-scaled because the raw value spans decades. */
export const sharpnessScore = (laplacianVariance: number): number => {
  if (!Number.isFinite(laplacianVariance) || laplacianVariance <= 0) return 0;
  const scaled = (Math.log10(laplacianVariance + 1) - 1) / 1.6; // 10 → 0, ~4000 → 1
  return Math.round(Math.max(0, Math.min(1, scaled)) * 100);
};

export const exposureScore = (meanLuma: number, clippedHighlights: number, clippedShadows: number): number => {
  const target = 128;
  const distance = Math.abs(meanLuma - target) / target; // 0 ideal
  const clipPenalty = Math.min(1, clippedHighlights * 4 + clippedShadows * 4);
  const score = Math.max(0, 1 - distance * 1.4) * (1 - clipPenalty * 0.7);
  return Math.round(score * 100);
};

export const contrastScore = (stdDev: number): number => {
  const ideal = 55;
  return Math.round(Math.max(0, Math.min(1, 1 - Math.abs(stdDev - ideal) / 70)) * 100);
};

export const resolutionScore = (width: number, height: number): number => {
  const shortEdge = Math.min(width, height);
  if (shortEdge >= 1400) return 100;
  if (shortEdge >= 1000) return 88;
  if (shortEdge >= 720) return 70;
  if (shortEdge >= 500) return 45;
  if (shortEdge >= 320) return 22;
  return 8;
};

/** Coverage of the frame by the face bounding box, 0–1. */
export const faceCoverage = (points: Record<string, LandmarkPoint>, width: number, height: number): number | null => {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of Object.values(points)) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    xs.push(p.x);
    ys.push(p.y);
  }
  if (xs.length < 6) return null;
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  return Math.max(0, Math.min(1, (w * h) / (width * height)));
};

/** Roll (head tilt in the image plane) inferred from the interpupillary line. */
export const rollFromLandmarks = (set: LandmarkSet): number | null => {
  const l = set.points["pupil.l"];
  const r = set.points["pupil.r"];
  if (!l || !r) return null;
  let deg = (Math.atan2(r.y - l.y, r.x - l.x) * 180) / Math.PI;
  // Normalise to (-90, 90]: the interpupillary line is undirected.
  while (deg > 90) deg -= 180;
  while (deg <= -90) deg += 180;
  return deg;
};

/**
 * Yaw estimate from canthal foreshortening. A face rotated away from the camera shows one
 * palpebral fissure shorter than the other; the ratio approximates cos(yaw). This is a coarse
 * fallback for when the detector cannot supply a transformation matrix.
 */
export const yawFromLandmarks = (set: LandmarkSet): number | null => {
  const enl = set.points["endocanthion.l"];
  const exl = set.points["exocanthion.l"];
  const enr = set.points["endocanthion.r"];
  const exr = set.points["exocanthion.r"];
  if (!enl || !exl || !enr || !exr) return null;
  const left = Math.hypot(exl.x - enl.x, exl.y - enl.y);
  const right = Math.hypot(exr.x - enr.x, exr.y - enr.y);
  if (left < 1 || right < 1) return null;
  const ratio = Math.min(left, right) / Math.max(left, right);
  const magnitude = (Math.acos(Math.max(-1, Math.min(1, ratio))) * 180) / Math.PI;
  // Which side shrank tells us the direction of rotation.
  return left < right ? magnitude : -magnitude;
};

const clamp100 = (v: number) => Math.round(Math.max(0, Math.min(100, v)));

export const composeQuality = (args: {
  stats: PixelStats | null;
  set: LandmarkSet | null;
  imageWidth: number;
  imageHeight: number;
  pose?: HeadPose | null;
  poseSource?: "mediapipe" | "landmarks" | "none";
}): ImageQualityReport => {
  const { stats, set, imageWidth, imageHeight } = args;
  const issues: QualityIssue[] = [];

  const sharp = stats ? sharpnessScore(stats.laplacianVariance) : 0;
  const exposure = stats ? exposureScore(stats.meanLuma, stats.clippedHighlights, stats.clippedShadows) : 0;
  const contrast = stats ? contrastScore(stats.contrast) : 0;
  const resolution = resolutionScore(imageWidth, imageHeight);
  const coverage = set ? faceCoverage(set.points, imageWidth, imageHeight) : null;

  const roll = args.pose?.roll ?? (set ? rollFromLandmarks(set) : null);
  const yaw = args.pose?.yaw ?? (set ? yawFromLandmarks(set) : null);
  const pitch = args.pose?.pitch ?? null;

  const core = set ? CORE_LANDMARKS_BY_VIEW[set.view] : [];
  const present = set ? core.filter((id) => isCorePlaced(set.view, set.points, id)).length : 0;
  const coveragePct = core.length ? present / core.length : 0;

  if (!stats) {
    issues.push({
      id: "no-pixels",
      severity: "warn",
      message: "Pixel analysis not run",
      hint: "Re-open the image so sharpness and exposure can be checked.",
    });
  } else {
    if (sharp < 40)
      issues.push({
        id: "soft",
        severity: "error",
        message: "Image looks soft or out of focus",
        hint: "Use a tripod or brace your phone; motion blur corrupts landmark placement.",
      });
    else if (sharp < 62)
      issues.push({
        id: "soft-ish",
        severity: "warn",
        message: "Sharpness is marginal",
        hint: "A sharper frame will give noticeably more stable measurements.",
      });
    if (exposure < 45)
      issues.push({
        id: "exposure",
        severity: "warn",
        message: "Exposure will hide surface detail",
        hint: "Use soft, even front lighting without a strong side cast.",
      });
    if (stats.clippedHighlights > 0.02)
      issues.push({
        id: "highlights",
        severity: "warn",
        message: "Blown-out highlights on the skin",
        hint: "Diffuse the light source, or step away from direct sunlight.",
      });
    if (stats.contrast < 22)
      issues.push({
        id: "flat",
        severity: "info",
        message: "Low contrast — shadows may flatten the jawline",
        hint: "A little directional light makes soft-tissue contours easier to judge.",
      });
  }
  if (resolution < 60) {
    issues.push({
      id: "resolution",
      severity: "warn",
      message: "Resolution is low for landmark precision",
      hint: "Aim for at least 1000 px on the short edge.",
    });
  }
  if (coverage !== null && coverage < 0.12) {
    issues.push({
      id: "coverage",
      severity: "warn",
      message: "Face occupies a small part of the frame",
      hint: "Crop closer so the face fills roughly half the frame height.",
    });
  }
  if (coverage !== null && coverage > 0.75) {
    issues.push({
      id: "coverage-high",
      severity: "info",
      message: "Face fills almost the entire frame",
      hint: "Leave a margin around the head so perspective distortion is easier to spot.",
    });
  }
  if (roll !== null && Math.abs(roll) > 4) {
    issues.push({
      id: "roll",
      severity: Math.abs(roll) > 8 ? "error" : "warn",
      message: `Head is tilted ${Math.abs(roll).toFixed(1)}° in the image plane`,
      hint: "Vertical proportions and symmetry are roll-sensitive. Re-shoot level, or correct the landmark placement.",
    });
  }
  if (yaw !== null) {
    if (Math.abs(yaw) > 12) {
      issues.push({
        id: "yaw",
        severity: Math.abs(yaw) > 25 ? "error" : "warn",
        message: `Head is rotated about ${Math.abs(yaw).toFixed(0)}° away from the camera`,
        hint: "Front-view width and symmetry metrics assume a frontal face. Use the three-quarter view for this image instead.",
      });
    }
  }
  if (pitch !== null && Math.abs(pitch) > 10) {
    issues.push({
      id: "pitch",
      severity: "warn",
      message: `Camera is pitched ${Math.abs(pitch).toFixed(0)}°`,
      hint: "A low or high camera changes perceived jaw and forehead proportions.",
    });
  }
  if (set && coveragePct < 0.7) {
    issues.push({
      id: "landmarks",
      severity: "warn",
      message: `${Math.round(coveragePct * 100)}% of core landmarks are placed`,
      hint: "Complete the landmark set in the editor for full metric coverage.",
    });
  }
  if (!set) {
    issues.push({
      id: "no-landmarks",
      severity: "info",
      message: "No landmarks detected yet",
      hint: "Run detection in the editor or place landmarks manually.",
    });
  }
  issues.push({
    id: "perspective",
    severity: "info",
    message: "Focal length and camera distance cannot be verified",
    hint: "Use the main (1×) rear camera at arm's length or farther. Close-up selfies inflate the nose and narrow the face.",
  });

  const frontSuit = clamp100(
    0.35 * sharp +
      0.2 * exposure +
      0.15 * resolution +
      0.3 * (yaw === null ? 55 : Math.max(0, 100 - Math.abs(yaw) * 4)),
  );
  const sideSuit = clamp100(
    0.35 * sharp + 0.2 * exposure + 0.15 * resolution + 0.3 * (yaw === null ? 45 : Math.min(100, Math.abs(yaw) * 2.4)),
  );
  const threeQuarterSuit = clamp100(
    0.35 * sharp +
      0.2 * exposure +
      0.15 * resolution +
      0.3 * (yaw === null ? 60 : Math.max(0, 100 - Math.abs(Math.abs(yaw) - 35) * 3)),
  );

  const issuesPenalty =
    issues.filter((i) => i.severity === "error").length * 9 + issues.filter((i) => i.severity === "warn").length * 3;
  const overall = clamp100(
    0.3 * sharp +
      0.18 * exposure +
      0.08 * contrast +
      0.16 * resolution +
      0.14 * (coveragePct * 100) +
      0.14 * (100 - Math.min(60, Math.abs(yaw ?? 0) * 2)) -
      issuesPenalty,
  );

  return {
    overall,
    sharpness: sharp,
    exposure,
    contrast,
    resolution,
    faceCoverage: coverage,
    headPose:
      yaw !== null || roll !== null || pitch !== null ? { yaw: yaw ?? 0, pitch: pitch ?? 0, roll: roll ?? 0 } : null,
    suitability: { front: frontSuit, side: sideSuit, threeQuarter: threeQuarterSuit },
    issues,
    raw: {
      laplacianVariance: stats?.laplacianVariance ?? 0,
      meanLuma: stats?.meanLuma ?? 0,
      clippedHighlights: stats?.clippedHighlights ?? 0,
      clippedShadows: stats?.clippedShadows ?? 0,
      megapixels: (imageWidth * imageHeight) / 1_000_000,
      landmarkCoverage: coveragePct,
      yaw,
      roll,
      pitch,
    },
    measuredAt: Date.now(),
    poseSource: args.poseSource ?? (args.pose ? "mediapipe" : set ? "landmarks" : "none"),
  };
};

/**
 * Recommended view for the image, based on measured yaw.
 *
 * Returns `null` when no yaw has been measured, which is always the case at import time (no
 * landmarks yet). The suitability figures are then neutral placeholders; ranking them used to
 * recommend "three-quarter" for every freshly imported photograph, so a single frontal image was
 * filed under the wrong role. No measurement, no recommendation.
 */
export const suggestView = (report: ImageQualityReport | undefined): ViewType | null => {
  if (!report || report.raw.yaw === null) return null;
  const { front, side, threeQuarter } = report.suitability;
  if (side > front && side > threeQuarter) return "side";
  if (threeQuarter > front) return "threeQuarter";
  return "front";
};

/** Order in which roles are handed out when nothing is known about an image. */
export const ROLE_ORDER: readonly ViewType[] = ["front", "side", "threeQuarter"];

/**
 * Role for a newly staged image: the measured suggestion when that role is still free, otherwise the
 * first free role in `ROLE_ORDER`. When every role is taken it answers "front" and the import page
 * shows its duplicate-role warning; the user decides which image to drop.
 *
 * `taken` must be the roles of the images staged so far, read at the moment of insertion. Reading
 * them once per batch gave every file of a multi-file selection the same role.
 */
export const assignRole = (taken: readonly ViewType[], suggested: ViewType | null): ViewType => {
  if (suggested && !taken.includes(suggested)) return suggested;
  return ROLE_ORDER.find((role) => !taken.includes(role)) ?? "front";
};
