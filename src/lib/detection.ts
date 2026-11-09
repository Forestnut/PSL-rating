/**
 * Facial landmark detection.
 *
 * MediaPipe Face Landmarker runs entirely in the browser (WASM + a downloaded .task model). The
 * model file is resolved at runtime: a local `/models/face_landmarker.task` is preferred, and the
 * official CDN is used as a fallback. If neither is available the caller receives a typed error and
 * the UI falls back to manual placement — the app never pretends detection succeeded.
 *
 * No image data leaves the device during detection.
 *
 * Reliability rules learned the hard way (2026-11 detection failures):
 *  - The input is normalised to a 2D canvas at a bounded size. `ImageBitmap` is not consistently
 *    handled by every browser/WASM combination, and multi-megapixel textures are a common source of
 *    GPU delegate failures.
 *  - Calls are serialised. MediaPipe tasks are not re-entrant; two overlapping `detect()` calls abort
 *    the shared WASM graph.
 *  - A GPU instance that fails during inference is disposed and the image retried once on the CPU
 *    delegate, because creation can succeed while the WebGL path fails.
 *  - Model URLs are probed before use, so a missing local asset is skipped instead of producing a
 *    noisy 404 and a slow failure.
 *  - Every failure carries a typed code and a diagnostics snapshot. The UI shows the cause and lets
 *    the user copy a report; nothing is swallowed.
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
  diagnostics: DetectionDiagnostics;
}

export const DEFAULT_MODEL_URLS = [
  "/models/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
];

export const DEFAULT_WASM_BASE = "/mediapipe/wasm";

/** Upper bound for the detection texture; landmarks are normalised, so no precision is lost. */
export const DETECTION_MAX_EDGE = 1024;

export type DetectionErrorCode =
  | "invalid-input"
  | "unsupported-environment"
  | "wasm-load"
  | "model-load"
  | "inference"
  | "no-face";

export interface DetectionEnvironment {
  userAgent: string;
  secureContext: boolean;
  crossOriginIsolated: boolean;
  webAssembly: boolean;
  simd: boolean;
  webgl2: boolean;
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
}

export interface DetectionDiagnostics {
  stage: "prepare" | "load" | "infer";
  modelUrl: string | null;
  delegate: string | null;
  wasmBase: string | null;
  input: { width: number; height: number; preparedWidth?: number; preparedHeight?: number } | null;
  environment: DetectionEnvironment;
  cause?: { name: string; message: string; stack?: string };
}

export class DetectionError extends Error {
  constructor(
    readonly code: DetectionErrorCode,
    message: string,
    readonly diagnostics: Partial<DetectionDiagnostics> = {},
    /** Actionable next step shown under the message. */
    readonly hint?: string
  ) {
    super(message);
    this.name = "DetectionError";
  }
}

interface FaceLandmarkerLike {
  detect: (image: HTMLCanvasElement) => {
    faceLandmarks: { x: number; y: number; z: number }[][];
    faceBlendshapes?: { categories: { categoryName: string; score: number }[] }[];
    facialTransformationMatrixes?: { data: number[] }[];
  };
  close: () => void;
}

// --------------------------------------------------------------------------------- diagnostics

/**

 * Environment snapshot used in error reports and in the detector diagnostics panel.
 * Every probe is guarded: this module is also imported during server rendering.
 */
export const collectEnvironment = (): DetectionEnvironment => {
  const hasWindow = typeof window !== "undefined" && typeof document !== "undefined";
  const webAssembly = typeof WebAssembly !== "undefined";
  let simd = false;
  if (webAssembly) {
    try {
      // Minimal module that exercises a SIMD instruction.
      simd = WebAssembly.validate(
        new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
      );
    } catch {
      simd = false;
    }
  }
  let webgl2 = false;
  if (hasWindow) {
    try {
      const canvas = document.createElement("canvas");
      webgl2 = !!canvas.getContext("webgl2");
    } catch {
      webgl2 = false;
    }
  }
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }) : null;
  return {
    userAgent: nav?.userAgent ?? "unknown",
    secureContext: typeof window !== "undefined" ? !!window.isSecureContext : false,
    crossOriginIsolated: typeof window !== "undefined" ? !!window.crossOriginIsolated : false,
    webAssembly,
    simd,
    webgl2,
    hardwareConcurrency: nav?.hardwareConcurrency ?? null,
    deviceMemory: nav?.deviceMemory ?? null,
  };
};

const describeCause = (error: unknown): { name: string; message: string; stack?: string } => {
  if (error instanceof Error) return { name: error.name, message: error.message, stack: error.stack?.split("\n").slice(0, 6).join("\n") };
  return { name: "UnknownError", message: String(error) };
};

/** Human-readable, copyable report. Deliberately free of image data. */
export const formatDetectionReport = (diagnostics: Partial<DetectionDiagnostics>): string => {
  const env = diagnostics.environment ?? collectEnvironment();
  const lines = [
    `FaceLab detection diagnostics · ${new Date().toISOString()}`,
    `stage: ${diagnostics.stage ?? "unknown"}`,
    `model: ${diagnostics.modelUrl ?? "—"}`,
    `delegate: ${diagnostics.delegate ?? "—"}`,
    `wasmBase: ${diagnostics.wasmBase ?? "—"}`,
    `input: ${diagnostics.input ? `${diagnostics.input.width}×${diagnostics.input.height}${
      diagnostics.input.preparedWidth ? ` (prepared ${diagnostics.input.preparedWidth}×${diagnostics.input.preparedHeight})` : ""
    }` : "—"}`,
    `environment: wasm=${env.webAssembly} simd=${env.simd} webgl2=${env.webgl2} secure=${env.secureContext} isolated=${env.crossOriginIsolated} cores=${env.hardwareConcurrency ?? "?"} memory=${env.deviceMemory ?? "?"}GB`,
    `userAgent: ${env.userAgent}`,
    diagnostics.cause ? `error: ${diagnostics.cause.name}: ${diagnostics.cause.message}` : "error: —",
  ];
  if (diagnostics.cause?.stack) lines.push("stack:", diagnostics.cause.stack);
  return lines.join("\n");
};

/** Maps raw MediaPipe/WASM failures to an actionable hint. The message itself is preserved. */
export const hintForFailure = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  if (/webgl|gpu|texture|texImage2D/i.test(message)) {
    return "The GPU delegate failed while processing the image. FaceLab retries on the CPU automatically; if this persists, set the delegate to CPU in Settings → Detection.";
  }
  if (/(wasm|abort|compile|instantiate)/i.test(message)) {
    return "The WebAssembly runtime could not start. Make sure the files in /mediapipe/wasm are served (application/wasm), that the page is not blocking WASM, and disable extensions that interfere with WebAssembly.";
  }
  if (/(fetch|network|404|load|model)/i.test(message)) {
    return "The landmark model could not be loaded. Place face_landmarker.task in public/models/ (see README) or allow the CDN download, then try again.";
  }
  return "Detection failed inside the MediaPipe runtime. Copy the diagnostics report and retry with the CPU delegate before reporting the issue.";
};

// ------------------------------------------------------------------------------------- model URLs

type ProbeStatus = "available" | "missing" | "unknown";
const probeCache = new Map<string, { promise: Promise<ProbeStatus>; at: number }>();
/** Negative results expire: a user can add the model file while the app is open. */
const PROBE_TTL_MS = 30_000;

/** HEAD probe so a missing local asset is skipped instead of failing inside MediaPipe. */
export const probeModelUrl = (url: string): Promise<ProbeStatus> => {
  if (typeof fetch === "undefined") return Promise.resolve("unknown");
  const cached = probeCache.get(url);
  // Positive and negative results both expire: the user can add the model file while the app is open.
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.promise;
  const probe = (async (): Promise<ProbeStatus> => {
    try {
      const response = await fetch(url, { method: "HEAD", cache: "force-cache" });
      if (response.ok) return "available";
      if (response.status === 404 || response.status === 410) return "missing";
      return "unknown";
    } catch {
      // CORS/network failures are inconclusive: still let MediaPipe try the URL.
      return "unknown";
    }
  })();
  probeCache.set(url, { promise: probe, at: Date.now() });
  return probe;
};

/** Clears the probe cache (used after the user changes model settings). */
export const clearDetectionCaches = () => {
  probeCache.clear();
  void disposeLandmarker();
};

// ----------------------------------------------------------------------------------- input prep

export interface PreparedInput {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  preparedWidth: number;
  preparedHeight: number;
  scaled: boolean;
}

const validateBitmap = (bitmap: ImageBitmap | null | undefined): { width: number; height: number } => {
  if (!bitmap) throw new DetectionError("invalid-input", "No image was provided for detection.", { stage: "prepare" });
  const width = bitmap.width ?? 0;
  const height = bitmap.height ?? 0;
  if (!width || !height) {
    throw new DetectionError(
      "invalid-input",
      "The image could not be decoded (zero width or height). Re-import the photograph.",
      { stage: "prepare", input: { width, height } },
      "Decoding can fail for corrupt files or unsupported formats. Try a JPEG or PNG export of the same photo."
    );
  }
  return { width, height };
};

/**
 * Draws the bitmap onto a canvas at a bounded size and returns it as the detection input.
 * A canvas is the most consistently supported `ImageSource` across browsers and it keeps GPU
 * texture uploads predictable, which removes a whole class of `detect()` failures.
 */
export const prepareDetectionInput = (bitmap: ImageBitmap, maxEdge = DETECTION_MAX_EDGE): PreparedInput => {
  const { width, height } = validateBitmap(bitmap);
  if (typeof document === "undefined") {
    throw new DetectionError("unsupported-environment", "Detection needs a browser environment with a DOM canvas.", {
      stage: "prepare",
      input: { width, height },
    });
  }
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const preparedWidth = Math.max(1, Math.round(width * scale));
  const preparedHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = preparedWidth;
  canvas.height = preparedHeight;
  const context = canvas.getContext("2d", { willReadFrequently: false });
  if (!context) {
    throw new DetectionError("unsupported-environment", "A 2D canvas context is unavailable, so the image cannot be prepared for detection.", {
      stage: "prepare",
      input: { width, height },
    });
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, preparedWidth, preparedHeight);
  return { canvas, width, height, preparedWidth, preparedHeight, scaled: scale < 1 };
};

// ------------------------------------------------------------------------------- serialisation

let detectionQueue: Promise<unknown> = Promise.resolve();

/** MediaPipe tasks are not re-entrant: overlapping calls abort the shared WASM graph. */
const serialise = <T>(task: () => Promise<T>): Promise<T> => {
  const run = detectionQueue.then(task, task);
  detectionQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
};

// ------------------------------------------------------------------------------ landmarker cache

interface LoadedLandmarker {
  instance: FaceLandmarkerLike;
  modelUrl: string;
  delegate: "GPU" | "CPU";
}

let landmarkerCache: { key: string; promise: Promise<LoadedLandmarker> } | null = null;

const configKey = (config: DetectorConfig): string =>
  JSON.stringify({
    wasmBase: config.wasmBase ?? DEFAULT_WASM_BASE,
    modelUrls: config.modelUrls?.length ? config.modelUrls : DEFAULT_MODEL_URLS,
    delegate: config.delegate ?? "GPU",
  });

const disposeLandmarker = async (): Promise<void> => {
  const current = landmarkerCache;
  landmarkerCache = null;
  if (!current) return;
  try {
    const loaded = await current.promise;
    loaded.instance.close();
  } catch {
    // A failed instance has nothing to close.
  }
};

export const resetLandmarker = async (): Promise<void> => {
  await disposeLandmarker();
};

const createLandmarker = async (config: DetectorConfig, delegate: "GPU" | "CPU"): Promise<LoadedLandmarker> => {
  const wasmBase = config.wasmBase ?? DEFAULT_WASM_BASE;
  const urls = config.modelUrls?.length ? config.modelUrls : DEFAULT_MODEL_URLS;
  const environment = collectEnvironment();

  let mod: typeof import("@mediapipe/tasks-vision");
  try {
    mod = await import("@mediapipe/tasks-vision");
  } catch (error) {
    throw new DetectionError(
      "wasm-load",
      "The MediaPipe runtime could not be loaded. The detection bundle is missing from this build.",
      { stage: "load", wasmBase, delegate, environment, cause: describeCause(error) },
      "Reinstall dependencies (npm install) and rebuild; the runtime ships with @mediapipe/tasks-vision."
    );
  }

  let fileset;
  try {
    fileset = await mod.FilesetResolver.forVisionTasks(wasmBase);
  } catch (error) {
    throw new DetectionError(
      "wasm-load",
      `The MediaPipe WASM files under ${wasmBase} could not be initialised.`,
      { stage: "load", wasmBase, delegate, environment, cause: describeCause(error) },
      hintForFailure(error)
    );
  }

  const probes = await Promise.all(urls.map(async (url) => ({ url, status: await probeModelUrl(url) })));
  const candidates = probes.filter((probe) => probe.status !== "missing");
  if (candidates.length === 0) {
    throw new DetectionError(
      "model-load",
      `No landmark model is available. Tried: ${urls.join(", ")}.`,
      { stage: "load", wasmBase, delegate, environment },
      "Place face_landmarker.task in public/models/ (README explains the download) or allow the CDN download, then retry."
    );
  }

  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const instance = await mod.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: candidate.url, delegate },
        runningMode: "IMAGE",
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
        minFaceDetectionConfidence: 0.4,
        minFacePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      });
      return { instance: instance as unknown as FaceLandmarkerLike, modelUrl: candidate.url, delegate };
    } catch (error) {
      lastError = error;
    }
  }

  throw new DetectionError(
    "model-load",
    `The landmark model could not be initialised (delegate ${delegate}).`,
    {
      stage: "load",
      wasmBase,
      delegate,
      modelUrl: candidates[0]?.url ?? null,
      environment,
      cause: describeCause(lastError),
    },
    hintForFailure(lastError)
  );
};

const loadLandmarker = (config: DetectorConfig, delegate: "GPU" | "CPU"): Promise<LoadedLandmarker> => {
  const key = `${configKey(config)}::${delegate}`;
  if (landmarkerCache?.key === key) return landmarkerCache.promise;
  if (landmarkerCache) void disposeLandmarker();
  const promise = createLandmarker(config, delegate);
  landmarkerCache = { key, promise };
  promise.catch(() => {
    if (landmarkerCache?.promise === promise) landmarkerCache = null;
  });
  return promise;
};

/** Probe the environment and candidate assets without running inference. */
export interface DetectorDiagnosticCheck {
  id: string;
  label: string;
  status: "ok" | "warn" | "fail";
  detail: string;
}

export const runDetectionDiagnostics = async (
  config: DetectorConfig = {}
): Promise<{ checks: DetectorDiagnosticCheck[]; report: string }> => {
  const environment = collectEnvironment();
  const wasmBase = config.wasmBase ?? DEFAULT_WASM_BASE;
  const urls = config.modelUrls?.length ? config.modelUrls : DEFAULT_MODEL_URLS;
  const checks: DetectorDiagnosticCheck[] = [
    {
      id: "webassembly",
      label: "WebAssembly",
      status: environment.webAssembly ? "ok" : "fail",
      detail: environment.webAssembly ? "available" : "unavailable — detection cannot run",
    },
    {
      id: "simd",
      label: "WASM SIMD",
      status: environment.simd ? "ok" : "warn",
      detail: environment.simd ? "supported" : "not supported — the CPU path will be slower",
    },
    {
      id: "webgl2",
      label: "WebGL2 (GPU delegate)",
      status: environment.webgl2 ? "ok" : "warn",
      detail: environment.webgl2 ? "available" : "unavailable — the CPU delegate will be used",
    },
    {
      id: "secure",
      label: "Secure / isolated context",
      status: environment.secureContext ? "ok" : "warn",
      detail: `secure=${environment.secureContext} crossOriginIsolated=${environment.crossOriginIsolated}`,
    },
  ];

  try {
    const response = await fetch(`${wasmBase}/vision_wasm_internal.js`, { method: "HEAD" });
    checks.push({
      id: "wasm-assets",
      label: "WASM fileset",
      status: response.ok ? "ok" : "fail",
      detail: `${wasmBase} → HTTP ${response.status}`,
    });
  } catch (error) {
    checks.push({
      id: "wasm-assets",
      label: "WASM fileset",
      status: "fail",
      detail: `${wasmBase} → ${describeCause(error).message}`,
    });
  }

  for (const url of urls) {
    const status = await probeModelUrl(url);
    checks.push({
      id: `model:${url}`,
      label: url === urls[0] ? "Local model" : "Fallback model",
      status: status === "available" ? "ok" : status === "missing" ? "fail" : "warn",
      detail: `${url} → ${status}`,
    });
  }

  const report = [
    formatDetectionReport({ stage: "load", wasmBase, delegate: config.delegate ?? "GPU", modelUrl: urls[0], environment }),
    "",
    ...checks.map((check) => `${check.status.toUpperCase()} ${check.label}: ${check.detail}`),
  ].join("\n");
  return { checks, report };
};

// ------------------------------------------------------------------------------------ inference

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
  const m02 = data[8];
  const m10 = data[1];
  const m11 = data[5];
  const m12 = data[9];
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

const inferOnce = (
  landmarker: LoadedLandmarker,
  input: PreparedInput
): { result: ReturnType<FaceLandmarkerLike["detect"]>; diagnostics: DetectionDiagnostics } => {
  const diagnostics: DetectionDiagnostics = {
    stage: "infer",
    modelUrl: landmarker.modelUrl,
    delegate: landmarker.delegate,
    wasmBase: null,
    input: {
      width: input.width,
      height: input.height,
      preparedWidth: input.preparedWidth,
      preparedHeight: input.preparedHeight,
    },
    environment: collectEnvironment(),
  };
  try {
    const result = landmarker.instance.detect(input.canvas);
    return { result, diagnostics };
  } catch (error) {
    throw new DetectionError(
      "inference",
      `Landmark detection failed inside the MediaPipe runtime (delegate ${landmarker.delegate}).`,
      { ...diagnostics, cause: describeCause(error) },
      hintForFailure(error)
    );
  }
};

export const detectLandmarks = async (
  bitmap: ImageBitmap,
  view: ViewType,
  config: DetectorConfig = {}
): Promise<DetectionResult> =>
  serialise(async () => {
    const started = performance.now();
    const input = prepareDetectionInput(bitmap);
    const environment = collectEnvironment();

    // GPU first unless the user forced CPU; a GPU instance that fails at inference is replaced.
    const chain: ("GPU" | "CPU")[] = config.delegate === "CPU" ? ["CPU"] : ["GPU", "CPU"];
    let lastError: unknown = null;
    let loaded: LoadedLandmarker | null = null;
    let diagnostics: DetectionDiagnostics | null = null;

    for (const delegate of chain) {
      try {
        const landmarker = await loadLandmarker(config, delegate);
        const inferred = inferOnce(landmarker, input);
        loaded = landmarker;
        diagnostics = inferred.diagnostics;
        const result = inferred.result;
        const mesh = result.faceLandmarks?.[0];
        if (!mesh || mesh.length < 400) {
          throw new DetectionError(
            "no-face",
            "No face was detected in this image.",
            inferred.diagnostics,
            "Use a well-lit, unobstructed photograph with the whole face visible, or place the landmarks manually — every measurement works without detection."
          );
        }

        const width = input.width;
        const height = input.height;
        const warnings: string[] = [];
        const hasIris = mesh.length >= 478;
        if (!hasIris) warnings.push("Iris landmarks unavailable — pupil centres were estimated from the canthal midpoint.");
        if (input.scaled) {
          warnings.push(
            `The image was scaled to ${input.preparedWidth}×${input.preparedHeight} for detection; landmark coordinates are reported in the original ${width}×${height} pixel space.`
          );
        }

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
              y: (inner.y + outer.y) / 2,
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
        const pupilLeft = points["pupil.l"];
        const pupilRight = points["pupil.r"];
        const matrix = result.facialTransformationMatrixes?.[0]?.data;
        let pose = matrix ? poseFromMatrix(matrix) : null;
        if (pupilLeft && pupilRight) {
          let roll = (Math.atan2(pupilRight.y - pupilLeft.y, pupilRight.x - pupilLeft.x) * 180) / Math.PI;
          while (roll > 90) roll -= 180;
          while (roll <= -90) roll += 180;
          pose = { yaw: pose?.yaw ?? 0, pitch: pose?.pitch ?? 0, roll };
        }

        const blendshapes = result.faceBlendshapes?.[0]?.categories
          ? Object.fromEntries(result.faceBlendshapes[0].categories.map((category) => [category.categoryName, category.score]))
          : undefined;

        return {
          points,
          pose,
          runtimeMs: Math.round(performance.now() - started),
          modelUrl: landmarker.modelUrl,
          warnings,
          blendshapes,
          diagnostics,
        };
      } catch (error) {
        lastError = error;
        // No face is a valid outcome, not an infrastructure failure: do not retry on another delegate.
        if (error instanceof DetectionError && error.code === "no-face") throw error;
        // A failed instance is usually unusable; dispose so the next delegate starts from a clean graph.
        await disposeLandmarker();
      }
    }

    if (lastError instanceof DetectionError) throw lastError;
    throw new DetectionError(
      "inference",
      "Landmark detection failed on both the GPU and CPU delegates.",
      {
        stage: "infer",
        modelUrl: loaded?.modelUrl ?? null,
        delegate: loaded?.delegate ?? null,
        wasmBase: config.wasmBase ?? DEFAULT_WASM_BASE,
        input: {
          width: input.width,
          height: input.height,
          preparedWidth: input.preparedWidth,
          preparedHeight: input.preparedHeight,
        },
        environment,
        cause: describeCause(lastError),
      },
      hintForFailure(lastError)
    );
  });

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
