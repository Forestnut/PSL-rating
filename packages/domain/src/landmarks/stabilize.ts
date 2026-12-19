/**
 * Multi-frame facial landmark stabilization for live camera sweeps and uploaded video scans.
 *
 * Pre-filters pose drift and blink frames, selects a neutral reference frame, aligns every kept
 * frame into the reference coordinate space via a closed-form 2D similarity (Procrustes/Umeyama)
 * transform, rejects alignment outliers, and fuses landmarks, pose, blendshapes, and optional
 * 468-point 3D mesh vertices using a symmetric trimmed mean.
 *
 * Pure TypeScript — zero DOM or I/O dependencies.
 */
import type { HeadPose } from "../analysis/types";
import { clamp } from "../geometry/point";
import type { LandmarkPoint, ViewType } from "./types";

export interface LandmarkFrameInput {
  readonly points: Readonly<Record<string, LandmarkPoint>>;
  readonly mesh3d?: readonly (readonly [number, number, number])[];
  readonly pose?: HeadPose | null;
  readonly blendshapes?: Readonly<Record<string, number>>;
  readonly timestampMs?: number;
  readonly qualityScore?: number;
}

export interface StabilizeOptions {
  view?: ViewType;
  /** Fraction trimmed from each sorted tail when >= 4 samples exist (default 0.2). */
  trimFraction?: number;
  /** Max normalized anchor RMS residual relative to face width before rejecting a frame (default 0.06). */
  outlierThreshold?: number;
  /** Max yaw/pitch/roll deviation from the sequence median before pre-filtering a frame (default 10°). */
  maxPoseDriftDeg?: number;
  /** Max left/right eye blink blendshape score before pre-filtering a frame (default 0.55). */
  maxBlinkScore?: number;
}

export interface StabilizedFrameResult {
  readonly points: Record<string, LandmarkPoint>;
  readonly mesh3d?: [number, number, number][];
  readonly pose: HeadPose | null;
  readonly blendshapes?: Record<string, number>;
  readonly frameCount: number;
  readonly usedFrameCount: number;
  readonly rejectedFrameIndices: number[];
  readonly referenceFrameIndex: number;
  readonly jitterPx: number;
  readonly normalizedJitter: number;
  readonly stabilityScore: number;
}

const RIGID_ANCHOR_IDS: readonly string[] = [
  "endocanthion.l",
  "endocanthion.r",
  "exocanthion.l",
  "exocanthion.r",
  "pupil.l",
  "pupil.r",
  "nasion",
  "glabella",
  "subnasale",
  "alare.l",
  "alare.r",
  "zygion.l",
  "zygion.r",
  "menton",
];

const MESH_ANCHOR_INDICES: readonly number[] = [10, 152, 234, 454, 33, 133, 263, 362, 168, 4, 2, 61, 291];

const round4 = (value: number): number => (Number.isFinite(value) ? Math.round(value * 10_000) / 10_000 : 0);

const isFinitePose = (pose: HeadPose | null | undefined): pose is HeadPose =>
  !!pose && Number.isFinite(pose.yaw) && Number.isFinite(pose.pitch) && Number.isFinite(pose.roll);

const isFinitePoint = (p: LandmarkPoint | undefined): p is LandmarkPoint =>
  !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const trimmedMean = (values: readonly number[], trimFraction: number): number => {
  if (values.length === 0) return 0;
  if (values.length <= 2) return values.reduce((sum, v) => sum + v, 0) / values.length;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 3) return sorted[1]!;
  const k = Math.min(Math.floor(sorted.length * clamp(trimFraction, 0, 0.45)), Math.floor((sorted.length - 1) / 2));
  const slice = sorted.slice(k, sorted.length - k);
  return slice.reduce((sum, v) => sum + v, 0) / slice.length;
};

interface Similarity2D {
  readonly a: number;
  readonly b: number;
  readonly scale: number;
  readonly muPx: number;
  readonly muPy: number;
  readonly muQx: number;
  readonly muQy: number;
}

const IDENTITY_SIMILARITY: Similarity2D = { a: 1, b: 0, scale: 1, muPx: 0, muPy: 0, muQx: 0, muQy: 0 };

/**
 * Closed-form 2D similarity transform mapping `src` points onto `dst` points in least squares:
 *   x' = a * (x - muPx) - b * (y - muPy) + muQx
 *   y' = b * (x - muPx) + a * (y - muPy) + muQy
 */
const fitSimilarity2d = (
  src: readonly { x: number; y: number }[],
  dst: readonly { x: number; y: number }[],
): Similarity2D => {
  const n = Math.min(src.length, dst.length);
  if (n < 2) return IDENTITY_SIMILARITY;

  let muPx = 0;
  let muPy = 0;
  let muQx = 0;
  let muQy = 0;
  for (let i = 0; i < n; i++) {
    muPx += src[i]!.x;
    muPy += src[i]!.y;
    muQx += dst[i]!.x;
    muQy += dst[i]!.y;
  }
  muPx /= n;
  muPy /= n;
  muQx /= n;
  muQy /= n;

  let denom = 0;
  let numA = 0;
  let numB = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i]!.x - muPx;
    const py = src[i]!.y - muPy;
    const qx = dst[i]!.x - muQx;
    const qy = dst[i]!.y - muQy;
    denom += px * px + py * py;
    numA += px * qx + py * qy;
    numB += px * qy - py * qx;
  }
  if (!Number.isFinite(denom) || denom <= 1e-12) return IDENTITY_SIMILARITY;

  const a = numA / denom;
  const b = numB / denom;
  const scale = Math.hypot(a, b);
  if (!Number.isFinite(scale) || scale <= 1e-6) return IDENTITY_SIMILARITY;
  return { a, b, scale, muPx, muPy, muQx, muQy };
};

const applySimilarity2d = (t: Similarity2D, x: number, y: number): { x: number; y: number } => {
  const dx = x - t.muPx;
  const dy = y - t.muPy;
  return {
    x: t.a * dx - t.b * dy + t.muQx,
    y: t.b * dx + t.a * dy + t.muQy,
  };
};

const estimateFaceWidth = (points: Readonly<Record<string, LandmarkPoint>>): number => {
  const zl = points["zygion.l"];
  const zr = points["zygion.r"];
  if (isFinitePoint(zl) && isFinitePoint(zr)) {
    const d = Math.hypot(zl.x - zr.x, zl.y - zr.y);
    if (d > 1e-3) return d;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of Object.values(points)) {
    if (!isFinitePoint(p)) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  const span = maxX - minX;
  return Number.isFinite(span) && span > 1e-3 ? span : 100;
};

const clonePoints = (points: Readonly<Record<string, LandmarkPoint>>): Record<string, LandmarkPoint> => {
  const out: Record<string, LandmarkPoint> = {};
  for (const [id, point] of Object.entries(points)) out[id] = { ...point };
  return out;
};

const cloneMesh = (
  mesh: readonly (readonly [number, number, number])[] | undefined,
): [number, number, number][] | undefined => (mesh ? mesh.map(([x, y, z]) => [x, y, z]) : undefined);

/**
 * Stabilize a burst of landmark frames into a single denoised landmark set and optional 3D mesh.
 */
export function stabilizeLandmarkFrames(
  frames: readonly LandmarkFrameInput[],
  options: StabilizeOptions = {},
): StabilizedFrameResult {
  const trimFraction = options.trimFraction ?? 0.2;
  const outlierThreshold = options.outlierThreshold ?? 0.06;
  const maxPoseDriftDeg = options.maxPoseDriftDeg ?? 10;
  const maxBlinkScore = options.maxBlinkScore ?? 0.55;

  if (frames.length === 0) {
    return {
      points: {},
      pose: null,
      frameCount: 0,
      usedFrameCount: 0,
      rejectedFrameIndices: [],
      referenceFrameIndex: -1,
      jitterPx: 0,
      normalizedJitter: 0,
      stabilityScore: 0,
    };
  }

  if (frames.length === 1) {
    const only = frames[0]!;
    return {
      points: clonePoints(only.points),
      ...(only.mesh3d ? { mesh3d: cloneMesh(only.mesh3d) } : {}),
      pose: isFinitePose(only.pose) ? { ...only.pose } : null,
      ...(only.blendshapes ? { blendshapes: { ...only.blendshapes } } : {}),
      frameCount: 1,
      usedFrameCount: 1,
      rejectedFrameIndices: [],
      referenceFrameIndex: 0,
      jitterPx: 0,
      normalizedJitter: 0,
      stabilityScore: 1,
    };
  }

  // Compute median pose for drift filtering.
  const validPoses = frames.map((f) => f.pose).filter(isFinitePose);
  const hasPoseStats = validPoses.length > 0;
  const medYaw = hasPoseStats ? median(validPoses.map((p) => p.yaw)) : 0;
  const medPitch = hasPoseStats ? median(validPoses.map((p) => p.pitch)) : 0;
  const medRoll = hasPoseStats ? median(validPoses.map((p) => p.roll)) : 0;

  const rejectedSet = new Set<number>();
  const preCandidates: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    const blinkScore = Math.max(frame.blendshapes?.eyeBlinkLeft ?? 0, frame.blendshapes?.eyeBlinkRight ?? 0);
    const blinkReject = Number.isFinite(blinkScore) && blinkScore > maxBlinkScore;
    const poseDriftReject =
      hasPoseStats &&
      isFinitePose(frame.pose) &&
      Math.max(
        Math.abs(frame.pose.yaw - medYaw),
        Math.abs(frame.pose.pitch - medPitch),
        Math.abs(frame.pose.roll - medRoll),
      ) > maxPoseDriftDeg;

    if (blinkReject || poseDriftReject) {
      rejectedSet.add(i);
    } else {
      preCandidates.push(i);
    }
  }

  // Fall back to all frames if strict pre-filtering eliminated everything.
  const candidates = preCandidates.length > 0 ? preCandidates : frames.map((_, i) => i);
  if (preCandidates.length === 0) rejectedSet.clear();

  // Select reference frame closest to median pose, then highest quality, then most landmarks, then middle index.
  const midIdx = (frames.length - 1) / 2;
  const candidateMeta = candidates.map((index) => {
    const frame = frames[index]!;
    const poseDist =
      hasPoseStats && isFinitePose(frame.pose)
        ? Math.hypot(frame.pose.yaw - medYaw, frame.pose.pitch - medPitch, frame.pose.roll - medRoll)
        : 0;
    const landmarkCount = Object.values(frame.points).filter(isFinitePoint).length;
    const quality = Number.isFinite(frame.qualityScore) ? frame.qualityScore! : 0;
    return { index, poseDist, quality, landmarkCount, distFromMid: Math.abs(index - midIdx) };
  });
  candidateMeta.sort(
    (a, b) =>
      a.poseDist - b.poseDist ||
      b.quality - a.quality ||
      b.landmarkCount - a.landmarkCount ||
      a.distFromMid - b.distFromMid,
  );
  const referenceFrameIndex = candidateMeta[0]!.index;
  const refFrame = frames[referenceFrameIndex]!;
  const refFaceWidth = estimateFaceWidth(refFrame.points);

  // Align every candidate into reference coordinates and reject high-residual outliers.
  interface AlignedCandidate {
    readonly index: number;
    readonly frame: LandmarkFrameInput;
    readonly points: Record<string, LandmarkPoint>;
    readonly transform: Similarity2D;
  }

  const kept: AlignedCandidate[] = [];
  for (const idx of candidates) {
    const frame = frames[idx]!;
    if (idx === referenceFrameIndex) {
      kept.push({
        index: idx,
        frame,
        points: clonePoints(frame.points),
        transform: IDENTITY_SIMILARITY,
      });
      continue;
    }

    let anchorIds = RIGID_ANCHOR_IDS.filter(
      (id) => isFinitePoint(frame.points[id]) && isFinitePoint(refFrame.points[id]),
    );
    if (anchorIds.length < 4) {
      anchorIds = Object.keys(refFrame.points).filter(
        (id) => isFinitePoint(frame.points[id]) && isFinitePoint(refFrame.points[id]),
      );
    }

    const srcAnchors = anchorIds.map((id) => ({ x: frame.points[id]!.x, y: frame.points[id]!.y }));
    const dstAnchors = anchorIds.map((id) => ({ x: refFrame.points[id]!.x, y: refFrame.points[id]!.y }));
    const transform = fitSimilarity2d(srcAnchors, dstAnchors);

    // Compute normalized RMS alignment residual over the anchors.
    let sqSum = 0;
    for (let k = 0; k < srcAnchors.length; k++) {
      const mapped = applySimilarity2d(transform, srcAnchors[k]!.x, srcAnchors[k]!.y);
      const dx = mapped.x - dstAnchors[k]!.x;
      const dy = mapped.y - dstAnchors[k]!.y;
      sqSum += dx * dx + dy * dy;
    }
    const rms = srcAnchors.length > 0 ? Math.sqrt(sqSum / srcAnchors.length) : 0;
    if (rms / refFaceWidth > outlierThreshold) {
      rejectedSet.add(idx);
      continue;
    }

    const alignedPoints: Record<string, LandmarkPoint> = {};
    for (const [id, point] of Object.entries(frame.points)) {
      if (!isFinitePoint(point)) continue;
      const mapped = applySimilarity2d(transform, point.x, point.y);
      const z = typeof point.z === "number" && Number.isFinite(point.z) ? point.z * transform.scale : undefined;
      alignedPoints[id] = {
        ...point,
        x: mapped.x,
        y: mapped.y,
        ...(z !== undefined ? { z } : {}),
      };
    }

    kept.push({ index: idx, frame, points: alignedPoints, transform });
  }

  // Fuse landmarks present in at least half of the kept frames.
  const minPresence = Math.ceil(kept.length / 2);
  const allLandmarkIds = new Set<string>();
  for (const item of kept) {
    for (const id of Object.keys(item.points)) allLandmarkIds.add(id);
  }

  const fusedPoints: Record<string, LandmarkPoint> = {};
  const landmarkJitters: number[] = [];

  for (const id of allLandmarkIds) {
    const samples = kept.map((item) => item.points[id]).filter((point): point is LandmarkPoint => isFinitePoint(point));
    if (samples.length < minPresence) continue;

    const x = trimmedMean(
      samples.map((p) => p.x),
      trimFraction,
    );
    const y = trimmedMean(
      samples.map((p) => p.y),
      trimFraction,
    );
    const confidence = clamp(
      trimmedMean(
        samples.map((p) => (Number.isFinite(p.confidence) ? p.confidence : 0)),
        trimFraction,
      ),
      0,
      1,
    );
    const zSamples = samples
      .map((p) => p.z)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    const source = refFrame.points[id]?.source ?? samples[0]!.source ?? "detected";

    fusedPoints[id] = {
      x,
      y,
      confidence,
      source,
      ...(zSamples.length >= minPresence ? { z: trimmedMean(zSamples, trimFraction) } : {}),
    };

    landmarkJitters.push(median(samples.map((p) => Math.hypot(p.x - x, p.y - y))));
  }

  // Fuse pose with trimmed mean.
  const keptPoses = kept.map((item) => item.frame.pose).filter(isFinitePose);
  const fusedPose: HeadPose | null =
    keptPoses.length > 0
      ? {
          yaw: trimmedMean(
            keptPoses.map((p) => p.yaw),
            trimFraction,
          ),
          pitch: trimmedMean(
            keptPoses.map((p) => p.pitch),
            trimFraction,
          ),
          roll: trimmedMean(
            keptPoses.map((p) => p.roll),
            trimFraction,
          ),
        }
      : null;

  // Fuse blendshapes across kept frames that provide them.
  const keptBlendshapes = kept
    .map((item) => item.frame.blendshapes)
    .filter((b): b is Readonly<Record<string, number>> => !!b);
  let fusedBlendshapes: Record<string, number> | undefined;
  if (keptBlendshapes.length > 0) {
    const keys = new Set<string>();
    for (const b of keptBlendshapes) for (const k of Object.keys(b)) keys.add(k);
    const minBlend = Math.ceil(keptBlendshapes.length / 2);
    const out: Record<string, number> = {};
    for (const key of keys) {
      const vals = keptBlendshapes
        .map((b) => b[key])
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      if (vals.length >= minBlend) out[key] = trimmedMean(vals, trimFraction);
    }
    if (Object.keys(out).length > 0) fusedBlendshapes = out;
  }

  // Fuse optional 468+ vertex 3D mesh after per-frame 2D similarity alignment.
  const meshCandidates = kept.filter((item) => Array.isArray(item.frame.mesh3d) && item.frame.mesh3d.length >= 468);
  let fusedMesh: [number, number, number][] | undefined;
  if (meshCandidates.length >= minPresence) {
    const meshRefItem = meshCandidates.find((item) => item.index === referenceFrameIndex) ?? meshCandidates[0]!;
    const meshLength = meshRefItem.frame.mesh3d!.length;
    const sameLength = meshCandidates.filter((item) => item.frame.mesh3d!.length === meshLength);
    if (sameLength.length >= minPresence) {
      const refMesh = meshRefItem.frame.mesh3d!;
      const alignedMeshes = sameLength.map((item) => {
        const mesh = item.frame.mesh3d!;
        if (item === meshRefItem) return mesh;
        const src: { x: number; y: number }[] = [];
        const dst: { x: number; y: number }[] = [];
        for (const idx of MESH_ANCHOR_INDICES) {
          const sp = mesh[idx];
          const dp = refMesh[idx];
          if (
            sp &&
            dp &&
            Number.isFinite(sp[0]) &&
            Number.isFinite(sp[1]) &&
            Number.isFinite(dp[0]) &&
            Number.isFinite(dp[1])
          ) {
            src.push({ x: sp[0], y: sp[1] });
            dst.push({ x: dp[0], y: dp[1] });
          }
        }
        const t = fitSimilarity2d(src, dst);
        return mesh.map<[number, number, number]>(([vx, vy, vz]) => {
          const mapped = applySimilarity2d(t, vx, vy);
          return [mapped.x, mapped.y, vz * t.scale];
        });
      });

      fusedMesh = new Array<[number, number, number]>(meshLength);
      const xs = new Array<number>(alignedMeshes.length);
      const ys = new Array<number>(alignedMeshes.length);
      const zs = new Array<number>(alignedMeshes.length);
      for (let v = 0; v < meshLength; v++) {
        for (let f = 0; f < alignedMeshes.length; f++) {
          const pt = alignedMeshes[f]![v]!;
          xs[f] = pt[0];
          ys[f] = pt[1];
          zs[f] = pt[2];
        }
        fusedMesh[v] = [
          round4(trimmedMean(xs, trimFraction)),
          round4(trimmedMean(ys, trimFraction)),
          round4(trimmedMean(zs, trimFraction)),
        ];
      }
    }
  }

  const jitterPx = median(landmarkJitters);
  const normalizedJitter = refFaceWidth > 0 ? jitterPx / refFaceWidth : 0;
  const stabilityScore = clamp(1 - normalizedJitter / 0.02, 0, 1);

  return {
    points: fusedPoints,
    ...(fusedMesh ? { mesh3d: fusedMesh } : {}),
    pose: fusedPose,
    ...(fusedBlendshapes ? { blendshapes: fusedBlendshapes } : {}),
    frameCount: frames.length,
    usedFrameCount: kept.length,
    rejectedFrameIndices: [...rejectedSet].sort((a, b) => a - b),
    referenceFrameIndex,
    jitterPx,
    normalizedJitter,
    stabilityScore,
  };
}
