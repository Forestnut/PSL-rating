/**
 * Dedicated MediaPipe `VIDEO`-mode runner for live camera sweeps and uploaded video frame scanning.
 *
 * Uses the exact pinned `@mediapipe/tasks-vision@0.10.35` runtime locally in the browser. All pure
 * pose-bucketing, neutral-expression checks, monotonic timestamp clamping, and result extraction
 * helpers are exported independently so they are unit-testable without WebGL or WASM.
 */
import { quantizeMesh3d } from "@facelab/domain/geometry/mesh3d";
import type { HeadPose } from "@facelab/domain/analysis/types";
import type { LandmarkPoint, ViewType } from "@facelab/domain/landmarks/types";
import {
  collectEnvironment,
  DEFAULT_DELEGATE,
  DEFAULT_MODEL_URLS,
  DEFAULT_WASM_BASE,
  DEFAULT_WASM_FALLBACK_BASE,
  DetectionError,
  hintForFailure,
  mapMeshToLandmarks,
  poseFromMatrix,
  resolveValidatedModelAsset,
  type DetectionDelegate,
  type DetectorConfig,
  type ValidatedModelAsset,
} from "./detection";
import { withNativeLogRouting, withNativeLogRoutingSync } from "./detectionLog";
import { meshBox, selectPrimaryFaceIndex, type MeshBox } from "./detectionQuality";

export type PoseBucket = "front" | "threeQuarterLeft" | "threeQuarterRight" | "sideLeft" | "sideRight" | "offAxis";

export interface LivePoseAssessment {
  readonly bucket: PoseBucket;
  readonly targetView: ViewType;
  readonly neutralExpression: boolean;
  readonly expressionIssues: string[];
}

export interface VideoFrameDetection {
  readonly timestampMs: number;
  readonly width: number;
  readonly height: number;
  readonly points: Record<string, LandmarkPoint>;
  readonly pose: HeadPose | null;
  readonly blendshapes?: Record<string, number>;
  readonly mesh3d?: [number, number, number][];
  readonly faceCount: number;
  readonly hasIris: boolean;
  readonly faceBox: MeshBox;
  readonly assessment: LivePoseAssessment;
}

export interface RawVideoLandmarkerResult {
  readonly faceLandmarks?: { x: number; y: number; z: number }[][];
  readonly faceBlendshapes?: { categories: { categoryName: string; score: number }[] }[];
  readonly facialTransformationMatrixes?: { data: number[] }[];
}

/**
 * Classify head pose into canonical capture buckets and check blendshape neutrality.
 */
export function classifyHeadPoseAngle(
  pose: HeadPose | null,
  blendshapes?: Readonly<Record<string, number>>,
): LivePoseAssessment {
  const expressionIssues: string[] = [];
  if (blendshapes) {
    if ((blendshapes.eyeBlinkLeft ?? 0) > 0.55 || (blendshapes.eyeBlinkRight ?? 0) > 0.55) {
      expressionIssues.push("blink");
    }
    if ((blendshapes.jawOpen ?? 0) > 0.25) {
      expressionIssues.push("mouth-open");
    }
    if ((blendshapes.mouthSmileLeft ?? 0) > 0.45 || (blendshapes.mouthSmileRight ?? 0) > 0.45) {
      expressionIssues.push("smiling");
    }
  }
  const neutralExpression = expressionIssues.length === 0;

  if (!pose || !Number.isFinite(pose.yaw) || !Number.isFinite(pose.pitch) || !Number.isFinite(pose.roll)) {
    return { bucket: "front", targetView: "front", neutralExpression, expressionIssues };
  }

  const absYaw = Math.abs(pose.yaw);
  const absPitch = Math.abs(pose.pitch);
  const absRoll = Math.abs(pose.roll);

  if (absYaw <= 12 && absPitch <= 14 && absRoll <= 14) {
    return { bucket: "front", targetView: "front", neutralExpression, expressionIssues };
  }
  if (pose.yaw >= 22 && pose.yaw <= 55 && absPitch <= 16) {
    return { bucket: "threeQuarterRight", targetView: "threeQuarter", neutralExpression, expressionIssues };
  }
  if (pose.yaw <= -22 && pose.yaw >= -55 && absPitch <= 16) {
    return { bucket: "threeQuarterLeft", targetView: "threeQuarter", neutralExpression, expressionIssues };
  }
  if (pose.yaw >= 62 && absPitch <= 18) {
    return { bucket: "sideRight", targetView: "side", neutralExpression, expressionIssues };
  }
  if (pose.yaw <= -62 && absPitch <= 18) {
    return { bucket: "sideLeft", targetView: "side", neutralExpression, expressionIssues };
  }

  const targetView: ViewType = absYaw < 22 ? "front" : absYaw < 58 ? "threeQuarter" : "side";
  return { bucket: "offAxis", targetView, neutralExpression, expressionIssues };
}

/** Guarantee strictly increasing integer timestamps required by MediaPipe `detectForVideo`. */
export function clampMonotonicTimestamp(requestedMs: number, lastTimestampMs: number): number {
  const safeRequested = Number.isFinite(requestedMs) ? Math.floor(requestedMs) : lastTimestampMs + 1;
  const safeLast = Number.isFinite(lastTimestampMs) ? Math.floor(lastTimestampMs) : -1;
  return Math.max(safeRequested, safeLast + 1);
}

const computeEyeLineRoll = (points: Record<string, LandmarkPoint>, basePose: HeadPose | null): HeadPose | null => {
  const pupilLeft = points["pupil.l"];
  const pupilRight = points["pupil.r"];
  if (!pupilLeft || !pupilRight) return basePose;
  let roll = (Math.atan2(pupilRight.y - pupilLeft.y, pupilRight.x - pupilLeft.x) * 180) / Math.PI;
  while (roll > 90) roll -= 180;
  while (roll <= -90) roll += 180;
  return { yaw: basePose?.yaw ?? 0, pitch: basePose?.pitch ?? 0, roll };
};

/** Pure extractor turning raw MediaPipe video output into a structured `VideoFrameDetection`. */
export function extractVideoFrameResult(
  raw: RawVideoLandmarkerResult,
  width: number,
  height: number,
  view: ViewType,
  timestampMs: number,
): VideoFrameDetection | null {
  const faces = raw.faceLandmarks ?? [];
  if (faces.length === 0 || width <= 0 || height <= 0) return null;

  const faceIndex = Math.max(0, selectPrimaryFaceIndex(faces));
  const mesh = faces[faceIndex];
  if (!mesh || mesh.length < 400) return null;

  const mapped = mapMeshToLandmarks(mesh, width, height, view);
  const matrixData = raw.facialTransformationMatrixes?.[faceIndex]?.data;
  const basePose = matrixData ? poseFromMatrix(matrixData) : null;
  const pose = computeEyeLineRoll(mapped.points, basePose);

  const rawBlend = raw.faceBlendshapes?.[faceIndex]?.categories;
  const blendshapes = rawBlend
    ? Object.fromEntries(rawBlend.map((category) => [category.categoryName, category.score]))
    : undefined;

  const assessment = classifyHeadPoseAngle(pose, blendshapes);
  const mesh3d = mesh.length >= 468 ? quantizeMesh3d(mesh) : undefined;

  return {
    timestampMs,
    width,
    height,
    points: mapped.points,
    pose,
    ...(blendshapes ? { blendshapes } : {}),
    ...(mesh3d ? { mesh3d } : {}),
    faceCount: faces.length,
    hasIris: mapped.hasIris,
    faceBox: meshBox(mesh),
    assessment,
  };
}

export interface VideoLandmarkerSession {
  readonly delegate: DetectionDelegate;
  readonly modelUrl: string;
  detectFrame(
    source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap,
    timestampMs: number,
    view?: ViewType,
  ): VideoFrameDetection | null;
  reset(): void;
  dispose(): void;
}

interface VideoLandmarkerLike {
  detectForVideo: (
    source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap,
    timestampMs: number,
  ) => RawVideoLandmarkerResult;
  close: () => void;
}

const sourceSize = (source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap): { width: number; height: number } => {
  if ("videoWidth" in source) return { width: source.videoWidth, height: source.videoHeight };
  return { width: source.width, height: source.height };
};

/**
 * Create a browser-local MediaPipe `VIDEO`-mode session with sequential model probing,
 * GPU-to-CPU fallback, monotonic timestamps, and deterministic disposal.
 */
export async function createVideoLandmarkerSession(
  config: DetectorConfig & { numFaces?: number } = {},
): Promise<VideoLandmarkerSession> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new DetectionError(
      "unsupported-environment",
      "Live video landmark detection requires a browser environment.",
      { stage: "load", environment: collectEnvironment() },
    );
  }

  const wasmBase = config.wasmBase ?? DEFAULT_WASM_BASE;
  const urls = config.modelUrls?.length ? config.modelUrls : DEFAULT_MODEL_URLS;
  const requestedDelegate: DetectionDelegate = config.delegate ?? DEFAULT_DELEGATE;
  const numFaces = Math.max(1, Math.min(5, Math.round(config.numFaces ?? 1)));
  const environment = collectEnvironment();

  let mod: typeof import("@mediapipe/tasks-vision");
  try {
    mod = await import("@mediapipe/tasks-vision");
  } catch (error) {
    throw new DetectionError("wasm-load", "The MediaPipe runtime could not be loaded for video detection.", {
      stage: "load",
      wasmBase,
      delegate: requestedDelegate,
      environment,
      cause: { name: "Error", message: String(error) },
    });
  }

  let fileset;
  try {
    fileset = await mod.FilesetResolver.forVisionTasks(wasmBase);
  } catch (error) {
    if (wasmBase === DEFAULT_WASM_BASE) {
      try {
        fileset = await mod.FilesetResolver.forVisionTasks(DEFAULT_WASM_FALLBACK_BASE);
      } catch {
        throw new DetectionError(
          "wasm-load",
          `The MediaPipe WASM files under ${wasmBase} could not be initialised.`,
          {
            stage: "load",
            wasmBase,
            delegate: requestedDelegate,
            environment,
            cause: { name: "Error", message: String(error) },
          },
          hintForFailure(error),
        );
      }
    } else {
      throw new DetectionError(
        "wasm-load",
        `The MediaPipe WASM files under ${wasmBase} could not be initialised.`,
        {
          stage: "load",
          wasmBase,
          delegate: requestedDelegate,
          environment,
          cause: { name: "Error", message: String(error) },
        },
        hintForFailure(error),
      );
    }
  }

  const chain: DetectionDelegate[] = requestedDelegate === "GPU" ? ["GPU", "CPU"] : ["CPU"];
  const assets: ValidatedModelAsset[] = [];
  let selectedUrl: string | null = null;
  let lastError: unknown = null;

  for (const delegate of chain) {
    for (const url of urls) {
      let resolved = assets.find((entry) => entry.probe.url === url);
      if (!resolved) {
        resolved = await resolveValidatedModelAsset(url);
        assets.push(resolved);
      }
      const probe = resolved.probe;
      if (probe.status === "missing") continue;
      selectedUrl ??= probe.url;
      try {
        const baseOptions = resolved.buffer
          ? { modelAssetBuffer: resolved.buffer.slice(), delegate }
          : { modelAssetPath: probe.url, delegate };
        const instance = await withNativeLogRouting(() =>
          mod.FaceLandmarker.createFromOptions(fileset, {
            baseOptions,
            runningMode: "VIDEO",
            numFaces,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
            minFaceDetectionConfidence: 0.4,
            minFacePresenceConfidence: 0.4,
            minTrackingConfidence: 0.4,
          }),
        );

        const landmarker = instance as unknown as VideoLandmarkerLike;
        let lastTs = -1;
        let disposed = false;

        return {
          delegate,
          modelUrl: probe.url,
          detectFrame(source, timestampMs, view = "front") {
            if (disposed) return null;
            const { width, height } = sourceSize(source);
            if (width <= 0 || height <= 0) return null;
            const monotonicTs = clampMonotonicTimestamp(timestampMs, lastTs);
            lastTs = monotonicTs;
            const raw = withNativeLogRoutingSync(() => landmarker.detectForVideo(source, monotonicTs));
            return extractVideoFrameResult(raw, width, height, view, monotonicTs);
          },
          reset() {
            lastTs = -1;
          },
          dispose() {
            if (disposed) return;
            disposed = true;
            try {
              landmarker.close();
            } catch {
              /* safe cleanup */
            }
          },
        };
      } catch (error) {
        lastError = error;
      }
    }
  }

  if (selectedUrl === null) {
    throw new DetectionError(
      "model-load",
      "No landmark model is available for video detection.",
      { stage: "load", wasmBase, delegate: requestedDelegate, environment },
      "Place face_landmarker.task in public/models/ or allow CDN download in Settings.",
    );
  }

  throw new DetectionError(
    "model-load",
    "Could not initialise MediaPipe FaceLandmarker in VIDEO mode.",
    {
      stage: "load",
      wasmBase,
      delegate: requestedDelegate,
      modelUrl: selectedUrl,
      environment,
      cause: { name: "Error", message: lastError instanceof Error ? lastError.message : String(lastError) },
    },
    hintForFailure(lastError),
  );
}
