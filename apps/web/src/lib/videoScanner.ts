/**
 * Client-side uploaded video scanner (`.mp4`, `.webm`, `.mov`) that extracts evenly spaced frames,
 * scores them for pose alignment, sharpness, exposure, coverage, and expression neutrality, and
 * stabilizes the best candidates per view using `stabilizeLandmarkFrames`.
 *
 * Pure validation, scoring, and multi-view selection helpers run cleanly in Node/Vitest.
 */
import { analysePixels } from "@facelab/domain/analysis/quality";
import {
  stabilizeLandmarkFrames,
  type LandmarkFrameInput,
  type StabilizedFrameResult,
} from "@facelab/domain/landmarks/stabilize";
import type { LandmarkSet, ViewType } from "@facelab/domain/landmarks/types";
import type { DetectorConfig } from "./detection";
import type { MeshBox } from "./detectionQuality";
import { classifyHeadPoseAngle, createVideoLandmarkerSession } from "./videoDetection";

export const SUPPORTED_VIDEO_EXTENSIONS = [".mp4", ".webm", ".mov"] as const;
export const SUPPORTED_VIDEO_MIME_PREFIXES = ["video/mp4", "video/webm", "video/quicktime"] as const;
export const MAX_VIDEO_FILE_BYTES = 150 * 1024 * 1024; // 150 MB

export function isSupportedVideoFile(file: { name: string; type?: string; size?: number }): {
  ok: boolean;
  reason?: string;
} {
  if (file.size !== undefined && file.size <= 0) {
    return { ok: false, reason: "The selected video file is empty." };
  }
  if (file.size !== undefined && file.size > MAX_VIDEO_FILE_BYTES) {
    return { ok: false, reason: "Video files must be 150 MB or smaller for in-browser scanning." };
  }
  const lowerName = file.name.toLowerCase();
  const hasSupportedExt = SUPPORTED_VIDEO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const mime = (file.type ?? "").toLowerCase();
  const hasSupportedMime = SUPPORTED_VIDEO_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix));
  if (!hasSupportedExt && !hasSupportedMime) {
    return { ok: false, reason: "Unsupported video format. Please upload an .mp4, .webm, or .mov clip." };
  }
  return { ok: true };
}

export interface VideoScanFrameCandidate extends LandmarkFrameInput {
  readonly index: number;
  readonly timestampMs: number;
  readonly width: number;
  readonly height: number;
  readonly faceBox: MeshBox;
  readonly sharpnessScore: number;
  readonly exposureScore: number;
}

export interface ScoredVideoCandidate {
  readonly candidate: VideoScanFrameCandidate;
  readonly view: ViewType;
  readonly score: number;
  readonly neutralExpression: boolean;
}

const clamp = (value: number, low = 0, high = 100): number => Math.max(low, Math.min(high, value));

/**
 * Score a single video frame candidate (`0..100`) for angle quality, sharpness, exposure,
 * framing, and neutral expression. Returns `null` when pose is explicitly off-axis.
 */
export function scoreVideoFrameCandidate(candidate: VideoScanFrameCandidate): ScoredVideoCandidate | null {
  const hasPose =
    !!candidate.pose &&
    Number.isFinite(candidate.pose.yaw) &&
    Number.isFinite(candidate.pose.pitch) &&
    Number.isFinite(candidate.pose.roll);
  const assessment = classifyHeadPoseAngle(candidate.pose ?? null, candidate.blendshapes);
  if (hasPose && assessment.bucket === "offAxis") return null;

  let poseScore = 62; // moderate baseline when matrix pose is unavailable
  if (hasPose && candidate.pose) {
    const absYaw = Math.abs(candidate.pose.yaw);
    const absPitch = Math.abs(candidate.pose.pitch);
    const absRoll = Math.abs(candidate.pose.roll);
    const targetYaw = assessment.targetView === "front" ? 0 : assessment.targetView === "threeQuarter" ? 35 : 80;
    const yawErr = Math.abs(absYaw - targetYaw);
    poseScore = clamp(100 - yawErr * 1.9 - absPitch * 1.4 - absRoll * 1.2);
  }

  let coverageScore = 100;
  const area = candidate.faceBox.area;
  if (area < 0.08) coverageScore -= (0.08 - area) * 700;
  if (area > 0.65) coverageScore -= (area - 0.65) * 180;
  if (candidate.faceBox.clipped) coverageScore -= 28;
  coverageScore = clamp(coverageScore);

  const sharpness = clamp(Number.isFinite(candidate.sharpnessScore) ? candidate.sharpnessScore : 0);
  const exposure = clamp(Number.isFinite(candidate.exposureScore) ? candidate.exposureScore : 0);
  const expressionPenalty = assessment.neutralExpression ? 0 : assessment.expressionIssues.includes("blink") ? 35 : 18;

  const score = clamp(0.35 * poseScore + 0.25 * sharpness + 0.2 * exposure + 0.2 * coverageScore - expressionPenalty);

  return {
    candidate,
    view: assessment.targetView,
    score,
    neutralExpression: assessment.neutralExpression,
  };
}

export interface StabilizedViewScan {
  readonly view: ViewType;
  readonly keyframeIndex: number;
  readonly keyframeTimestampMs: number;
  readonly candidateCount: number;
  readonly stabilized: StabilizedFrameResult;
  readonly landmarkSet: LandmarkSet;
  readonly bestScore: number;
}

export interface VideoScanSelectionReport {
  readonly views: Partial<Record<ViewType, StabilizedViewScan>>;
  readonly totalFrames: number;
  readonly usableFrames: number;
  readonly coveredViews: ViewType[];
  readonly warnings: string[];
}

const VIEW_ORDER: readonly ViewType[] = ["front", "threeQuarter", "side"];

/**
 * Select the highest-scoring video candidates per view and fuse them into stabilized LandmarkSets.
 */
export function selectBestVideoFrames(
  candidates: readonly VideoScanFrameCandidate[],
  options?: { maxFramesPerView?: number },
): VideoScanSelectionReport {
  const maxFramesPerView = Math.max(1, options?.maxFramesPerView ?? 8);
  const grouped: Record<ViewType, ScoredVideoCandidate[]> = {
    front: [],
    threeQuarter: [],
    side: [],
  };

  let usableFrames = 0;
  for (const candidate of candidates) {
    const scored = scoreVideoFrameCandidate(candidate);
    if (!scored) continue;
    usableFrames++;
    grouped[scored.view].push(scored);
  }

  const views: Partial<Record<ViewType, StabilizedViewScan>> = {};
  const coveredViews: ViewType[] = [];
  const warnings: string[] = [];

  for (const view of VIEW_ORDER) {
    const items = grouped[view];
    if (items.length === 0) continue;

    items.sort((a, b) => b.score - a.score || a.candidate.index - b.candidate.index);
    const top = items.slice(0, maxFramesPerView);
    const best = top[0]!;

    const stabilized = stabilizeLandmarkFrames(
      top.map((item) => item.candidate),
      { view },
    );

    const landmarkSet: LandmarkSet = {
      view,
      points: stabilized.points,
      customDefs: [],
      ...(stabilized.pose ? { pose: stabilized.pose } : {}),
      ...(stabilized.blendshapes ? { blendshapes: stabilized.blendshapes } : {}),
      ...(stabilized.mesh3d ? { mesh3d: stabilized.mesh3d } : {}),
      detection: {
        provider: "mediapipe",
        at: Date.now(),
      },
    };

    views[view] = {
      view,
      keyframeIndex: best.candidate.index,
      keyframeTimestampMs: best.candidate.timestampMs,
      candidateCount: top.length,
      stabilized,
      landmarkSet,
      bestScore: best.score,
    };
    coveredViews.push(view);

    if (stabilized.stabilityScore < 0.55 && top.length >= 2) {
      warnings.push(
        `The ${view} frames had noticeable motion or jitter. Holding steady for 1 second improves measurement reliability.`,
      );
    }
  }

  if (!views.front) {
    warnings.push("No clean front-facing frame was found in this video. Record a brief pause looking straight ahead.");
  }

  return {
    views,
    totalFrames: candidates.length,
    usableFrames,
    coveredViews,
    warnings,
  };
}

export interface VideoScanProgress {
  stage: "loading" | "sampling" | "stabilizing" | "done";
  current: number;
  total: number;
}

export interface UploadedVideoScanResult {
  readonly report: VideoScanSelectionReport;
  readonly keyframeBlobs: Partial<Record<ViewType, Blob>>;
  readonly durationSec: number;
}

const waitForEvent = (target: EventTarget, event: string, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Video scan cancelled."));
    const cleanup = () => {
      target.removeEventListener(event, onDone);
      target.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };
    const onDone = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Could not decode the uploaded video."));
    };
    const onAbort = () => {
      cleanup();
      reject(new Error("Video scan cancelled."));
    };
    target.addEventListener(event, onDone, { once: true });
    target.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const canvasToJpegBlob = (canvas: HTMLCanvasElement, quality = 0.88): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality));

/**
 * Scan an uploaded `.mp4`/`.webm`/`.mov` video strictly inside the browser, picking and
 * stabilizing the clearest neutral frames across front, 3/4, and side angles.
 */
export async function scanUploadedVideo(
  file: File,
  options: {
    maxFrames?: number;
    maxDurationSec?: number;
    detectorConfig?: DetectorConfig;
    signal?: AbortSignal;
    onProgress?: (progress: VideoScanProgress) => void;
  } = {},
): Promise<UploadedVideoScanResult> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("Video scanning requires a browser environment.");
  }

  const support = isSupportedVideoFile(file);
  if (!support.ok) throw new Error(support.reason ?? "Unsupported video file.");

  const maxFrames = Math.max(6, Math.min(48, options.maxFrames ?? 28));
  const maxDurationSec = Math.max(1, options.maxDurationSec ?? 20);
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = objectUrl;

  let session: Awaited<ReturnType<typeof createVideoLandmarkerSession>> | null = null;
  const capturedBlobs = new Map<number, Blob>();

  try {
    options.onProgress?.({ stage: "loading", current: 0, total: maxFrames });
    await waitForEvent(video, "loadedmetadata", options.signal);

    const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const durationSec = Math.min(rawDuration, maxDurationSec);
    if (video.videoWidth <= 0 || video.videoHeight <= 0) {
      throw new Error("The uploaded video contains no readable visual dimensions.");
    }

    session = await createVideoLandmarkerSession(options.detectorConfig);

    const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D context is unavailable for video scanning.");

    const candidates: VideoScanFrameCandidate[] = [];
    const bestScoreByView: Partial<Record<ViewType, { index: number; score: number }>> = {};

    for (let i = 0; i < maxFrames; i++) {
      if (options.signal?.aborted) throw new Error("Video scan cancelled.");
      const ratio = maxFrames === 1 ? 0 : i / (maxFrames - 1);
      const targetSec = Math.min(durationSec * 0.99, ratio * durationSec);
      video.currentTime = targetSec;
      await waitForEvent(video, "seeked", options.signal);

      ctx.drawImage(video, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const stats = analysePixels(pixels, width, height);
      const sharpnessScore = clamp((stats.laplacianVariance / 400) * 100);
      const exposureScore = clamp(
        100 - Math.abs(stats.meanLuma - 128) * 0.85 - (stats.clippedHighlights + stats.clippedShadows) * 90,
      );

      const detected = session.detectFrame(canvas, Math.round(targetSec * 1000) + i, "front");
      options.onProgress?.({ stage: "sampling", current: i + 1, total: maxFrames });
      if (!detected) continue;

      const candidate: VideoScanFrameCandidate = {
        index: i,
        timestampMs: detected.timestampMs,
        width,
        height,
        points: detected.points,
        mesh3d: detected.mesh3d,
        pose: detected.pose,
        blendshapes: detected.blendshapes,
        faceBox: detected.faceBox,
        sharpnessScore,
        exposureScore,
      };
      candidates.push(candidate);

      const scored = scoreVideoFrameCandidate(candidate);
      if (scored) {
        const prev = bestScoreByView[scored.view];
        if (!prev || scored.score > prev.score) {
          const blob = await canvasToJpegBlob(canvas, 0.88);
          if (blob) {
            if (prev) capturedBlobs.delete(prev.index);
            capturedBlobs.set(i, blob);
            bestScoreByView[scored.view] = { index: i, score: scored.score };
          }
        }
      }
    }

    options.onProgress?.({ stage: "stabilizing", current: maxFrames, total: maxFrames });
    const report = selectBestVideoFrames(candidates);
    const keyframeBlobs: Partial<Record<ViewType, Blob>> = {};
    for (const view of report.coveredViews) {
      const scan = report.views[view];
      if (!scan) continue;
      const blob = capturedBlobs.get(scan.keyframeIndex);
      if (blob) keyframeBlobs[view] = blob;
    }

    options.onProgress?.({ stage: "done", current: maxFrames, total: maxFrames });
    return { report, keyframeBlobs, durationSec };
  } finally {
    session?.dispose();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}
