/**
 * Facial landmark detection.
 *
 * MediaPipe Face Landmarker runs entirely in the browser (WASM + a downloaded .task model). The
 * model file is resolved at runtime: a local `/models/face_landmarker.task` is preferred, and the
 * official CDN is used as a fallback. If neither is available the caller receives a typed error and
 * the UI falls back to manual placement — the app never pretends detection succeeded.
 *
 * No image data leaves the device during detection.
 */
import { LANDMARK_CATALOG } from "../domain/landmarks/catalog";
import type { LandmarkPoint, LandmarkSet, ViewType } from "../domain/landmarks/types";
import type { HeadPose } from "../domain/analysis/types";

export interface DetectorConfig {
  wasmBase?: string;
  /** Ordered list of model URLs to try. */
  modelUrls?: string[];
  delegate?: "GPU" | "CPU";
}

export interface DetectionResult {
  points: Record<string, LandmarkPoint>;
  pose: HeadPose | null;
  runtimeMs: number;
  modelUrl: string;
  warnings: string[];
  blendshapes?: Record<string, number>;
}

export const DEFAULT_MODEL_URLS = [
  "/models/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
];

type FaceLandmarkerInstance = {
  detect: (image: HTMLCanvasElement | ImageBitmap) => {
    faceLandmarks: { x: number; y: number; z: number }[][];
    faceBlendshapes?: { categories: { categoryName: string; score: number }[] }[];
    facialTransformationMatrixes?: { data: number[] }[];
  };
  close: () => void;
};

let landmarkerPromise: Promise<{ instance: FaceLandmarkerInstance; modelUrl: string; delegate: string }> | null = null;

const loadModule = async () => {
  const mod = await import("@mediapipe/tasks-vision");
  return mod;
};

export const resetLandmarker = () => {
  landmarkerPromise = null;
};

const createLandmarker = async (config: DetectorConfig = {}) => {
  const { FaceLandmarker, FilesetResolver } = await loadModule();
  const wasmBase = config.wasmBase ?? "/mediapipe/wasm";
  const urls = config.modelUrls?.length ? config.modelUrls : DEFAULT_MODEL_URLS;
  const delegate = config.delegate ?? "GPU";
  const fileset = await FilesetResolver.forVisionTasks(wasmBase);

  let lastError: unknown = null;
  for (const modelUrl of urls) {
    for (const attemptDelegate of delegate === "GPU" ? (["GPU", "CPU"] as const) : (["CPU"] as const)) {
      try {
        const instance = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: modelUrl, delegate: attemptDelegate },
          runningMode: "IMAGE",
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
          minFaceDetectionConfidence: 0.4,
          minFacePresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
        return { instance: instance as unknown as FaceLandmarkerInstance, modelUrl, delegate: attemptDelegate };
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw new Error(
    `Could not load the facial landmark model. Place face_landmarker.task in public/models/ or allow the CDN download. Details: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`
  );
};

export const getLandmarker = (config?: DetectorConfig) => {
  if (!landmarkerPromise) {
    landmarkerPromise = createLandmarker(config).catch((error) => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
};

const averageIndices = (mesh: { x: number; y: number; z: number }[], indices: number[], width: number, height: number) => {
  let x = 0;
  let y = 0;
  let z = 0;
  let count = 0;
  for (const index of indices) {
    const vertex = mesh[index];
    if (!vertex) continue;
    x += vertex.x;
    y += vertex.y;
    z += vertex.z;
    count++;
  }
  if (count === 0) return null;
  return { x: (x / count) * width, y: (y / count) * height, z: z / count };
};

/** Extract yaw/pitch/roll from a column-major 4×4 transformation matrix. */
export const poseFromMatrix = (data: number[]): HeadPose | null => {
  if (!data || data.length < 16) return null;
  const m00 = data[0];
  const m01 = data[4];
  const m02 = data[8];
  const m10 = data[1];
  const m11 = data[5];
  const m12 = data[9];
  const m20 = data[2];
  const m21 = data[6];
  const m22 = data[10];
  const rad2deg = 180 / Math.PI;
  const yaw = Math.atan2(m02, m22) * rad2deg;
  const pitch = Math.asin(Math.max(-1, Math.min(1, -m12))) * rad2deg;
  const roll = Math.atan2(m10, m11) * rad2deg;
  // Guard against sign flips producing nonsensical magnitudes.
  return {
    yaw: Number.isFinite(yaw) ? Math.max(-90, Math.min(90, yaw)) : 0,
    pitch: Number.isFinite(pitch) ? Math.max(-60, Math.min(60, pitch)) : 0,
    roll: Number.isFinite(roll) ? Math.max(-90, Math.min(90, roll)) : 0,
  };
};

export const detectLandmarks = async (
  bitmap: ImageBitmap,
  view: ViewType,
  config: DetectorConfig = {}
): Promise<DetectionResult> => {
  const started = performance.now();
  const { instance, modelUrl } = await getLandmarker(config);
  const result = instance.detect(bitmap);
  const mesh = result.faceLandmarks?.[0];
  if (!mesh || mesh.length < 400) {
    throw new Error("No face detected. Use a well-lit, unobstructed photograph with the whole face visible.");
  }
  const warnings: string[] = [];
  const width = bitmap.width;
  const height = bitmap.height;
  const hasIris = mesh.length >= 478;
  if (!hasIris) warnings.push("Iris landmarks unavailable — pupil centres were estimated from the canthal midpoint.");

  const points: Record<string, LandmarkPoint> = {};
  for (const def of LANDMARK_CATALOG) {
    if (!def.mesh) continue;
    const averaged = averageIndices(mesh, def.mesh, width, height);
    if (!averaged) continue;

    const isPupil = def.id.startsWith("pupil.");
    if (isPupil && !hasIris) {
      const side = def.id.endsWith(".l") ? "l" : "r";
      const inner = points[`endocanthion.${side}`];
      const outer = points[`exocanthion.${side}`];
      if (!inner || !outer) continue;
      points[def.id] = {
        x: (inner.x + outer.x) / 2,
        y: (inner.y + outer.y) / 2 + (inner.y - outer.y) * 0,
        confidence: 0.55,
        source: "detected",
        z: averaged.z,
      };
      continue;
    }

    let confidence = 0.92;
    if (view === "side") {
      // A frontal mesh extrapolates anything on the far side of the head in profile.
      if (def.hiddenInProfile || def.group === "eye" || def.group === "brow") confidence = 0.45;
      if (def.group === "ear") confidence = 0.6;
    }
    if (view === "threeQuarter") confidence *= 0.95;
    if (def.id.startsWith("trichion")) confidence = 0.7; // hairline estimate from the mesh boundary

    points[def.id] = { x: averaged.x, y: averaged.y, z: averaged.z, confidence, source: "detected" };
  }

  // Rolling from the eye line is more stable than the matrix-derived roll.
  const pl = points["pupil.l"];
  const pr = points["pupil.r"];
  const matrix = result.facialTransformationMatrixes?.[0]?.data;
  let pose = matrix ? poseFromMatrix(matrix) : null;
  if (pl && pr) {
    let roll = (Math.atan2(pr.y - pl.y, pr.x - pl.x) * 180) / Math.PI;
    while (roll > 90) roll -= 180;
    while (roll <= -90) roll += 180;
    pose = { yaw: pose?.yaw ?? 0, pitch: pose?.pitch ?? 0, roll };
  }

  const blendshapes = result.faceBlendshapes?.[0]?.categories
    ? Object.fromEntries(result.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]))
    : undefined;

  return {
    points,
    pose,
    runtimeMs: Math.round(performance.now() - started),
    modelUrl,
    warnings,
    blendshapes,
  };
};

/** Convert a detection result into a full LandmarkSet, preserving any existing custom landmarks. */
export const toLandmarkSet = (view: ViewType, detection: DetectionResult, existing?: LandmarkSet): LandmarkSet => {
  const points: Record<string, LandmarkPoint> = { ...detection.points };
  // Keep manually adjusted custom landmarks from a previous run.
  for (const custom of existing?.customDefs ?? []) {
    const previous = existing?.points[custom.id];
    if (previous) points[custom.id] = previous;
  }
  return {
    view,
    points,
    customDefs: existing?.customDefs ?? [],
    detection: {
      provider: "mediapipe",
      model: detection.modelUrl.split("/").pop(),
      at: Date.now(),
      runtimeMs: detection.runtimeMs,
    },
    pose: detection.pose ?? undefined,
  } as LandmarkSet;
};
