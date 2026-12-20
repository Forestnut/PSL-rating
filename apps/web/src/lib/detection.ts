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
 *    noisy 404 and a slow failure. They are probed in order, one at a time: the CDN is contacted
 *    only when the local model is missing or fails to load.
 *  - Every failure carries a typed code and a diagnostics snapshot. The UI shows the cause and lets
 *    the user copy a report; nothing is swallowed.
 *  - The runtime's stderr is routed by its own severity prefix (`detectionLog.ts`). TensorFlow Lite
 *    prints "INFO: Created TensorFlow Lite XNNPACK delegate for CPU." on the first inference of every
 *    instance; it is progress, not a failure, and must not surface as a console error.
 *  - A GPU delegate that failed while the CPU delegate then worked is not tried again until the
 *    detector is reset. Retrying it on every image threw away the working CPU instance each time.
 *  - The CPU delegate is the default (`DEFAULT_DELEGATE`): the same arithmetic on every device. The
 *    GPU delegate computes in the graphics driver; in the benchmark (software WebGL, synthetic
 *    renders of 1024 px) its landmarks lay 1.2–3.0 px from the CPU's on average and up to 8.9 px at
 *    one landmark for head turns up to 45°, more at 60° (`docs/research/mediapipe-benchmark.md` §4), and a
 *    real GPU will differ again. The GPU stays available as an explicit choice, and the delegate that
 *    produced a result is recorded with it (`LandmarkSet.detection`).
 *  - Detection replaces detector output only. Points a person placed, corrected or defined survive
 *    a repeated run (`mergeDetection`).
 */
import { LANDMARK_BY_ID, LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import {
  clearNativeLog,
  nativeLogMark,
  nativeLogSince,
  withNativeLogRouting,
  withNativeLogRoutingSync,
  type NativeLogEntry,
} from "./detectionLog";
import { isRemoved, removalsBeside } from "@facelab/domain/landmarks/removal";
import { quantizeMesh3d } from "@facelab/domain/geometry/mesh3d";
import type { LandmarkPoint, LandmarkSet, ViewType } from "@facelab/domain/landmarks/types";
import type { HeadPose } from "@facelab/domain/analysis/types";
import { assessDetectionQuality, largestFaceIndex, meshBox } from "./detectionQuality";
import {
  computeFaceCropBox,
  fuseMirroredPoints,
  shouldCropRefine,
  unprojectCropMesh,
  type FaceCropBox,
} from "./detectionRefine";

export type DetectionDelegate = "CPU" | "GPU";

/** Used when a caller does not name a delegate. See the module comment for why it is the CPU. */
export const DEFAULT_DELEGATE: DetectionDelegate = "CPU";

export interface DetectorConfig {
  wasmBase?: string;
  /** Ordered list of model URLs to try. */
  modelUrls?: string[];
  /** Defaults to `DEFAULT_DELEGATE`. `GPU` falls back to the CPU when the GPU path fails. */
  delegate?: DetectionDelegate;
}

export interface DetectionResult {
  points: Record<string, LandmarkPoint>;
  pose: HeadPose | null;
  runtimeMs: number;
  modelUrl: string;
  /** Delegate that produced `points`. */
  delegate: DetectionDelegate;
  /** Delegate that was asked for; differs from `delegate` when the GPU failed and the CPU answered. */
  requestedDelegate: DetectionDelegate;
  warnings: string[];
  faceCount?: number;
  hasIris?: boolean;
  blendshapes?: Record<string, number>;
  mesh3d?: [number, number, number][];
  diagnostics: DetectionDiagnostics;
}

export const DEFAULT_MODEL_URLS = [
  "/models/face_landmarker.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
];

export const DEFAULT_WASM_BASE = "/mediapipe/wasm";
export const DEFAULT_WASM_FALLBACK_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm";

/** Upper bound for the detection texture; landmarks are normalised, so no precision is lost. */
export const DETECTION_MAX_EDGE = 1024;

/**
 * Anything the detector can accept. A canvas is produced internally from bitmaps; the self-test passes
 * a canvas directly. Kept narrow on purpose: MediaPipe's own `ImageSource` union is much wider than
 * the formats FaceLab actually produces.
 */
export type DetectionSource = ImageBitmap | HTMLCanvasElement;

export type DetectionErrorCode =
  "invalid-input" | "unsupported-environment" | "wasm-load" | "model-load" | "inference" | "no-face";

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
  /** What the WASM runtime wrote to stderr during the failing step, with the severity it declared. */
  nativeLog?: NativeLogEntry[];
}

export class DetectionError extends Error {
  constructor(
    readonly code: DetectionErrorCode,
    message: string,
    readonly diagnostics: Partial<DetectionDiagnostics> = {},
    /** Actionable next step shown under the message. */
    readonly hint?: string,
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
        new Uint8Array([
          0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
        ]),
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
  if (error instanceof Error)
    return { name: error.name, message: error.message, stack: error.stack?.split("\n").slice(0, 6).join("\n") };
  return { name: "UnknownError", message: String(error) };
};

/** The underlying runtime message of a failure: a `DetectionError` wraps it in `diagnostics.cause`. */
const rootMessage = (error: unknown): string =>
  error instanceof DetectionError ? (error.diagnostics.cause?.message ?? error.message) : describeCause(error).message;

/** MediaPipe returns 478 vertices with iris refinement, 468 without. */
const mappedHasIris = (mesh: unknown[]): boolean => mesh.length >= 478;

/** Human-readable, copyable report. Deliberately free of image data. */
export const formatDetectionReport = (diagnostics: Partial<DetectionDiagnostics>): string => {
  const env = diagnostics.environment ?? collectEnvironment();
  const lines = [
    `FaceLab detection diagnostics · ${new Date().toISOString()}`,
    `stage: ${diagnostics.stage ?? "unknown"}`,
    `model: ${diagnostics.modelUrl ?? "—"}`,
    `delegate: ${diagnostics.delegate ?? "—"}`,
    `wasmBase: ${diagnostics.wasmBase ?? "—"}`,
    `input: ${
      diagnostics.input
        ? `${diagnostics.input.width}×${diagnostics.input.height}${
            diagnostics.input.preparedWidth
              ? ` (prepared ${diagnostics.input.preparedWidth}×${diagnostics.input.preparedHeight})`
              : ""
          }`
        : "—"
    }`,
    `environment: wasm=${env.webAssembly} simd=${env.simd} webgl2=${env.webgl2} secure=${env.secureContext} isolated=${env.crossOriginIsolated} cores=${env.hardwareConcurrency ?? "?"} memory=${env.deviceMemory ?? "?"}GB`,
    `userAgent: ${env.userAgent}`,
    diagnostics.cause ? `error: ${diagnostics.cause.name}: ${diagnostics.cause.message}` : "error: —",
  ];
  if (diagnostics.cause?.stack) lines.push("stack:", diagnostics.cause.stack);
  if (diagnostics.nativeLog?.length) {
    lines.push("runtime log:", ...diagnostics.nativeLog.map((entry) => `  [${entry.level}] ${entry.text}`));
  }
  return lines.join("\n");
};

/** Maps raw MediaPipe/WASM failures to an actionable hint. The message itself is preserved. */
export const hintForFailure = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  if (/webgl|gpu|texture|texImage2D/i.test(message)) {
    return "The GPU delegate failed while processing the image. FaceLab retries on the CPU automatically; if this persists, switch the delegate back to CPU (the default) in Settings → Detection.";
  }
  if (/(zip archive|MediaPipeTasksStatus\s*=?\s*['"]?104|not a valid.*model)/i.test(message)) {
    return "The downloaded landmark model was not a valid .task archive (often caused by a missing file rewritten to an HTML page). Place face_landmarker.task in public/models/ or allow the CDN download, then retry.";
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

/**
 * `available` — reachable and readable (CORS included), and not an HTML/text SPA fallback.
 * `missing` — the server answered 404/410, or returned HTML/non-ZIP content for a `.task` archive.
 * `blocked` — reachable, but unreadable cross-origin: MediaPipe cannot download it either.
 * `unknown` — the probe itself failed; let MediaPipe try anyway.
 */
export type ProbeStatus = "available" | "missing" | "blocked" | "unknown";

/** Everything a support report needs to know about one model asset, without downloading it. */
export interface ModelProbe {
  url: string;
  status: ProbeStatus;
  httpStatus: number | null;
  contentType: string | null;
  method: "HEAD" | "GET" | "no-cors" | "none";
}

export interface ValidatedModelAsset {
  probe: ModelProbe;
  /** Validated `.task` ZIP bytes when fetched via GET; `null` when unavailable (e.g. stand-in mocks). */
  buffer: Uint8Array | null;
}

const INVALID_MODEL_CONTENT_TYPE_RE = /^(text\/(html|plain)|application\/(xhtml\+xml|json|xml))/i;

/** Returns true when a server responded with HTML/plain text/JSON instead of a binary `.task` archive. */
export const isInvalidModelContentType = (contentType: string | null): boolean =>
  Boolean(contentType && INVALID_MODEL_CONTENT_TYPE_RE.test(contentType.trim()));

/**
 * Verifies that bytes look like a MediaPipe `.task` ZIP archive. The official Google-hosted
 * `face_landmarker.task` starts with two zero bytes BEFORE the `PK\x03\x04` signature, so a strict
 * offset-0 check wrongly rejected a valid HTTP 200 download. The signature is searched near the start.
 */
const ZIP_SIGNATURE_SCAN_BYTES = 1024;
export const hasZipHeader = (bytes: Uint8Array): boolean => {
  const limit = Math.min(bytes.byteLength - 3, ZIP_SIGNATURE_SCAN_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      (bytes[i + 2] === 0x03 || bytes[i + 2] === 0x05 || bytes[i + 2] === 0x07)
    ) {
      return true;
    }
  }
  return false;
};

const probeCache = new Map<string, { promise: Promise<ModelProbe>; at: number }>();
const modelBufferCache = new Map<string, Promise<Uint8Array>>();
/** Negative results expire: a user can add the model file while the app is open. */
const PROBE_TTL_MS = 30_000;

/**
 * Probes a model URL without downloading the model.
 *
 * `HEAD` is cheap and tells us the status plus the content type — an HTTP 200 carrying `text/html`
 * (SPA fallback rewrite) is classified as `missing` so MediaPipe never receives `index.html`.
 */
export const probeModelAsset = (url: string): Promise<ModelProbe> => {
  if (typeof fetch === "undefined") {
    return Promise.resolve({ url, status: "unknown", httpStatus: null, contentType: null, method: "none" });
  }
  const cached = probeCache.get(url);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.promise;

  const probe = (async (): Promise<ModelProbe> => {
    try {
      const response = await fetch(url, { method: "HEAD", cache: "no-store" });
      const contentType = response.headers?.get?.("content-type") ?? null;
      if (response.ok) {
        if (isInvalidModelContentType(contentType)) {
          return { url, status: "missing", httpStatus: response.status, contentType, method: "HEAD" };
        }
        return { url, status: "available", httpStatus: response.status, contentType, method: "HEAD" };
      }
      if (response.status === 404 || response.status === 410) {
        return { url, status: "missing", httpStatus: response.status, contentType, method: "HEAD" };
      }
      if (response.status === 403 || response.status === 405) {
        return { url, status: "blocked", httpStatus: response.status, contentType, method: "HEAD" };
      }
      return { url, status: "unknown", httpStatus: response.status, contentType, method: "HEAD" };
    } catch {
      try {
        await fetch(url, { mode: "no-cors", cache: "no-store" });
        return { url, status: "blocked", httpStatus: null, contentType: null, method: "no-cors" };
      } catch {
        return { url, status: "unknown", httpStatus: null, contentType: null, method: "none" };
      }
    }
  })();
  probeCache.set(url, { promise: probe, at: Date.now() });
  return probe;
};

/**
 * Fetches and validates a `.task` archive in a SINGLE request (no separate HEAD round-trip).
 * Rejects SPA HTML fallbacks and non-ZIP payloads before MediaPipe ever tries to open them.
 */
export const resolveValidatedModelAsset = async (url: string): Promise<ValidatedModelAsset> => {
  if (typeof fetch === "undefined") {
    return {
      probe: { url, status: "unknown", httpStatus: null, contentType: null, method: "none" },
      buffer: null,
    };
  }

  const cachedBytes = modelBufferCache.get(url);
  if (cachedBytes) {
    try {
      const bytes = await cachedBytes;
      return {
        probe: { url, status: "available", httpStatus: 200, contentType: "application/octet-stream", method: "GET" },
        buffer: bytes,
      };
    } catch {
      modelBufferCache.delete(url);
    }
  }

  try {
    const response = await fetch(url, { cache: "default" });
    const contentType = response.headers?.get?.("content-type") ?? null;
    if (!response.ok) {
      const status: ProbeStatus =
        response.status === 404 || response.status === 410
          ? "missing"
          : response.status === 403 || response.status === 405
            ? "blocked"
            : "unknown";
      return { probe: { url, status, httpStatus: response.status, contentType, method: "GET" }, buffer: null };
    }
    if (isInvalidModelContentType(contentType)) {
      return {
        probe: { url, status: "missing", httpStatus: response.status, contentType, method: "GET" },
        buffer: null,
      };
    }

    if (typeof response.arrayBuffer === "function") {
      const bufferPromise = response.arrayBuffer().then((raw) => {
        const bytes = new Uint8Array(raw);
        if (!hasZipHeader(bytes)) {
          throw new Error("Invalid .task archive: missing ZIP header");
        }
        return bytes;
      });
      try {
        const bytes = await bufferPromise;
        modelBufferCache.set(url, Promise.resolve(bytes));
        return {
          probe: { url, status: "available", httpStatus: response.status, contentType, method: "GET" },
          buffer: bytes,
        };
      } catch {
        return {
          probe: {
            url,
            status: "missing",
            httpStatus: response.status,
            contentType: contentType ? `${contentType} (invalid zip)` : "invalid zip",
            method: "GET",
          },
          buffer: null,
        };
      }
    }

    // Minimal mocked Response stand-ins without `.arrayBuffer` fall back to `modelAssetPath`.
    return {
      probe: { url, status: "available", httpStatus: response.status, contentType, method: "GET" },
      buffer: null,
    };
  } catch {
    return { probe: { url, status: "unknown", httpStatus: null, contentType: null, method: "none" }, buffer: null };
  }
};

/** Convenience wrapper used by callers that only need the verdict. */
export const probeModelUrl = async (url: string): Promise<ProbeStatus> => (await probeModelAsset(url)).status;

/** Clears the probe and validated model buffer caches (used after changing settings or retrying). */
export const clearDetectionCaches = () => {
  probeCache.clear();
  modelBufferCache.clear();
  gpuRejected.clear();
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

const validateSource = (source: DetectionSource | null | undefined): { width: number; height: number } => {
  if (!source) throw new DetectionError("invalid-input", "No image was provided for detection.", { stage: "prepare" });
  const width = source.width ?? 0;
  const height = source.height ?? 0;
  if (!width || !height) {
    throw new DetectionError(
      "invalid-input",
      "The image could not be decoded (zero width or height). Re-import the photograph.",
      { stage: "prepare", input: { width, height } },
      "Decoding can fail for corrupt files or unsupported formats. Try a JPEG or PNG export of the same photo.",
    );
  }
  if (Math.max(width, height) < 64) {
    throw new DetectionError(
      "invalid-input",
      `The image is too small for landmark detection (${width}×${height}).`,
      { stage: "prepare", input: { width, height } },
      "Detection needs at least 64 px on the long edge. Use the original photograph rather than a thumbnail; manual placement still works.",
    );
  }
  return { width, height };
};

/**
 * Draws the bitmap onto a canvas at a bounded size and returns it as the detection input.
 * A canvas is the most consistently supported `ImageSource` across browsers and it keeps GPU
 * texture uploads predictable, which removes a whole class of `detect()` failures.
 */
export const prepareDetectionInput = (source: DetectionSource, maxEdge = DETECTION_MAX_EDGE): PreparedInput => {
  const { width, height } = validateSource(source);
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
    throw new DetectionError(
      "unsupported-environment",
      "A 2D canvas context is unavailable, so the image cannot be prepared for detection.",
      {
        stage: "prepare",
        input: { width, height },
      },
    );
  }
  context.imageSmoothingQuality = "high";
  try {
    context.drawImage(source, 0, 0, preparedWidth, preparedHeight);
  } catch (error) {
    // A closed ImageBitmap throws here. Say so instead of leaking a raw DOM exception.
    throw new DetectionError(
      "invalid-input",
      "The image could not be drawn for detection. It may have been released before the detector read it.",
      { stage: "prepare", input: { width, height }, environment: collectEnvironment(), cause: describeCause(error) },
      "Re-open the analysis and start detection again. If it repeats, re-import the photograph.",
    );
  }
  return { canvas, width, height, preparedWidth, preparedHeight, scaled: scale < 1 };
};

// ------------------------------------------------------------------------------- serialisation

let detectionQueue: Promise<unknown> = Promise.resolve();

/** MediaPipe tasks are not re-entrant: overlapping calls abort the shared WASM graph. */
const serialise = <T>(task: () => Promise<T>): Promise<T> => {
  const run = detectionQueue.then(task, task);
  detectionQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
};

// ------------------------------------------------------------------------------ landmarker cache

interface LoadedLandmarker {
  instance: FaceLandmarkerLike;
  modelUrl: string;
  delegate: DetectionDelegate;
}

let landmarkerCache: { key: string; promise: Promise<LoadedLandmarker> } | null = null;

/**
 * Configurations whose GPU delegate failed while the CPU delegate then produced a result. The chain
 * skips the GPU for them until the detector is reset: trying it again for every image disposed the
 * working CPU instance, failed the same way and then loaded the model once more for the CPU.
 */
const gpuRejected = new Set<string>();

const configKey = (config: DetectorConfig): string =>
  JSON.stringify({
    wasmBase: config.wasmBase ?? DEFAULT_WASM_BASE,
    modelUrls: config.modelUrls?.length ? config.modelUrls : DEFAULT_MODEL_URLS,
    delegate: config.delegate ?? DEFAULT_DELEGATE,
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

/** Releases the model instance and forgets a remembered GPU failure, so the next detection starts from scratch. */
export const resetLandmarker = async (): Promise<void> => {
  gpuRejected.clear();
  clearNativeLog();
  await disposeLandmarker();
};

/** Model creation can stall on a slow CDN. A typed timeout beats an indefinite "Detecting…". */
const LOAD_TIMEOUT_MS = 45_000;

const withTimeout = <T>(
  promise: Promise<T>,
  ms: number,
  label: string,
  onLateResolve: (value: T) => void,
): Promise<T> => {
  let finished = false;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      finished = true;
      reject(
        new DetectionError(
          "model-load",
          `${label} did not finish within ${Math.round(ms / 1000)} seconds.`,
          { stage: "load", environment: collectEnvironment() },
          "Check the network connection (or place the model in public/models/ so it loads locally), then retry. The CPU delegate is used automatically if the GPU one fails.",
        ),
      );
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        if (finished) {
          // The race was lost; make sure the late instance is not leaked.
          onLateResolve(value);
          return;
        }
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        if (!finished) reject(error);
      },
    );
  });
};

const createLandmarker = async (config: DetectorConfig, delegate: DetectionDelegate): Promise<LoadedLandmarker> => {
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
      "Reinstall dependencies (npm install) and rebuild; the runtime ships with @mediapipe/tasks-vision.",
    );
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
          { stage: "load", wasmBase, delegate, environment, cause: describeCause(error) },
          hintForFailure(error),
        );
      }
    } else {
      throw new DetectionError(
        "wasm-load",
        `The MediaPipe WASM files under ${wasmBase} could not be initialised.`,
        { stage: "load", wasmBase, delegate, environment, cause: describeCause(error) },
        hintForFailure(error),
      );
    }
  }

  // URLs are tried in order, and the next one is only contacted when the previous one is missing,
  // serves HTML/non-ZIP content, or fails to load.
  const probes: ModelProbe[] = [];
  let attemptedUrl: string | null = null;
  let lastError: unknown = null;
  const logMark = nativeLogMark();
  for (const url of urls) {
    const resolved = await resolveValidatedModelAsset(url);
    const candidate = resolved.probe;
    probes.push(candidate);
    if (candidate.status === "missing") continue;
    attemptedUrl ??= candidate.url;
    try {
      const baseOptions = resolved.buffer
        ? { modelAssetBuffer: resolved.buffer.slice(), delegate }
        : { modelAssetPath: candidate.url, delegate };
      // The WASM module binds its stderr while it is being created, so the routing has to be in place now.
      const instance = await withNativeLogRouting(() =>
        withTimeout(
          mod.FaceLandmarker.createFromOptions(fileset, {
            baseOptions,
            runningMode: "IMAGE",
            numFaces: 2,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
            minFaceDetectionConfidence: 0.4,
            minFacePresenceConfidence: 0.4,
            minTrackingConfidence: 0.4,
          }),
          LOAD_TIMEOUT_MS,
          `Loading ${candidate.url} (${delegate})`,
          (late) => {
            try {
              late.close();
            } catch {
              /* nothing to release */
            }
          },
        ),
      );
      return { instance: instance as unknown as FaceLandmarkerLike, modelUrl: candidate.url, delegate };
    } catch (error) {
      lastError = error;
    }
  }

  if (attemptedUrl === null) {
    const tried = probes
      .map((probe) => `${probe.url} (${probe.status}${probe.httpStatus ? ` HTTP ${probe.httpStatus}` : ""})`)
      .join(", ");
    throw new DetectionError(
      "model-load",
      `No landmark model is available. Tried: ${tried}.`,
      { stage: "load", wasmBase, delegate, environment },
      "Place face_landmarker.task in public/models/ (the README explains the download) or allow the CDN download in Settings → Detection, then retry. Detection is optional — manual placement and every measurement work without it.",
    );
  }

  throw new DetectionError(
    "model-load",
    `The landmark model could not be initialised (delegate ${delegate}).`,
    {
      stage: "load",
      wasmBase,
      delegate,
      modelUrl: attemptedUrl,
      environment,
      cause: describeCause(lastError),
      nativeLog: nativeLogSince(logMark),
    },
    hintForFailure(lastError),
  );
};

const loadLandmarker = (config: DetectorConfig, delegate: DetectionDelegate): Promise<LoadedLandmarker> => {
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
  config: DetectorConfig = {},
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
    const probe = await probeModelAsset(url);
    // A 200 response that is actually an HTML error page is a classic deployment mistake.
    const wrongType = probe.contentType ? /text\/html/i.test(probe.contentType) : false;
    const tone =
      probe.status === "available" && !wrongType ? "ok" : probe.status === "missing" || wrongType ? "fail" : "warn";
    const detail = [
      `${url} → ${probe.status}`,
      probe.httpStatus ? `HTTP ${probe.httpStatus}` : null,
      probe.contentType ?? null,
      probe.method === "no-cors" ? "opaque (CORS)" : null,
      wrongType ? "served as an HTML page, not a model" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    checks.push({
      id: `model:${url}`,
      label: url === urls[0] ? "Local model" : "Fallback model",
      status: tone,
      detail,
    });
  }

  const report = [
    formatDetectionReport({
      stage: "load",
      wasmBase,
      delegate: config.delegate ?? DEFAULT_DELEGATE,
      modelUrl: urls[0],
      environment,
    }),
    "",
    ...checks.map((check) => `${check.status.toUpperCase()} ${check.label}: ${check.detail}`),
  ].join("\n");
  return { checks, report };
};

// ------------------------------------------------------------------------------------ inference

const averageIndices = (
  mesh: { x: number; y: number; z: number }[],
  indices: number[],
  width: number,
  height: number,
) => {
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
  input: PreparedInput,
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
  const logMark = nativeLogMark();
  try {
    const result = withNativeLogRoutingSync(() => landmarker.instance.detect(input.canvas));
    return { result, diagnostics };
  } catch (error) {
    throw new DetectionError(
      "inference",
      `Landmark detection failed inside the MediaPipe runtime (delegate ${landmarker.delegate}).`,
      { ...diagnostics, cause: describeCause(error), nativeLog: nativeLogSince(logMark) },
      hintForFailure(error),
    );
  }
};

/**
 * Normalised MediaPipe mesh → the application's landmark representation.
 *
 * Pure and exported so the mapping (vertex averaging, iris fallback, confidence per view, missing
 * vertices) is testable without a browser or a model. Coordinates are scaled to image pixels; a
 * vertex that does not exist is skipped, never interpolated.
 */
export const mapMeshToLandmarks = (
  mesh: { x: number; y: number; z: number }[],
  width: number,
  height: number,
  view: ViewType,
  defs: typeof LANDMARK_CATALOG = LANDMARK_CATALOG,
): { points: Record<string, LandmarkPoint>; hasIris: boolean } => {
  const hasIris = mesh.length >= 478;
  const points: Record<string, LandmarkPoint> = {};

  const isPupil = (id: string) => id.startsWith("pupil.");

  // Pass 1 — every landmark that has mesh vertices. Pupils are skipped when the mesh has no iris
  // refinement, because their vertex indices do not exist in a 468-vertex mesh.
  for (const def of defs) {
    if (!def.mesh) continue;
    if (isPupil(def.id) && !hasIris) continue;
    const averaged = averageIndices(mesh, def.mesh, width, height);
    if (!averaged) continue;

    let confidence = 0.92;
    if (view === "side") {
      // A frontal mesh extrapolates anything on the far side of the head in profile.
      if (def.group === "eye" || def.group === "brow") confidence = 0.45;
      if (def.group === "ear") confidence = 0.6;
    }
    if (view === "threeQuarter") confidence *= 0.95;
    if (def.id.startsWith("trichion")) confidence = 0.7; // hairline estimate from the mesh boundary

    points[def.id] = { x: averaged.x, y: averaged.y, z: averaged.z, confidence, source: "detected" };
  }

  // Pass 2 — without iris vertices the pupil centre is the canthal midpoint. It is an estimate, so it
  // carries a lower confidence and is never presented as a measured vertex. This runs after pass 1 so
  // both canthi are guaranteed to exist.
  if (!hasIris) {
    for (const def of defs) {
      if (!isPupil(def.id)) continue;
      const side = def.id.endsWith(".l") ? "l" : "r";
      const inner = points[`endocanthion.${side}`];
      const outer = points[`exocanthion.${side}`];
      if (!inner || !outer) continue;
      points[def.id] = {
        x: (inner.x + outer.x) / 2,
        y: (inner.y + outer.y) / 2,
        confidence: 0.55,
        source: "detected",
      };
    }
  }

  return { points, hasIris };
};

const hasIrisUnavailableWarning = (warnings: readonly string[]): boolean =>
  warnings.some((warning) => /iris landmarks unavailable/i.test(warning));

/**
 * Re-targets a completed `DetectionResult`'s landmark confidences to match `view` using the same
 * rules as `mapMeshToLandmarks`, without mutating the incoming detection.
 */
export const retargetDetectionRole = (detection: DetectionResult, view: ViewType): DetectionResult => {
  const irisUnavailable = detection.hasIris === false || hasIrisUnavailableWarning(detection.warnings);
  const updatedPoints: Record<string, LandmarkPoint> = {};

  for (const [id, point] of Object.entries(detection.points)) {
    if (point.source !== "detected") {
      updatedPoints[id] = { ...point };
      continue;
    }

    const def = LANDMARK_BY_ID[id];
    let confidence = 0.92;
    if (view === "side") {
      if (def?.group === "eye" || def?.group === "brow") confidence = 0.45;
      if (def?.group === "ear") confidence = 0.6;
    }
    if (view === "threeQuarter") confidence *= 0.95;
    if (id.startsWith("trichion")) confidence = 0.7;

    if (
      view !== "side" &&
      id.startsWith("pupil.") &&
      (irisUnavailable || (detection.hasIris !== true && point.confidence > 0.5 && point.confidence <= 0.56))
    ) {
      confidence = 0.55;
    }

    updatedPoints[id] = { ...point, confidence };
  }

  return {
    ...detection,
    points: updatedPoints,
    warnings: [...detection.warnings],
  };
};

const prepareCropInput = (
  source: DetectionSource,
  cropBox: FaceCropBox,
  maxEdge = DETECTION_MAX_EDGE,
): PreparedInput | null => {
  if (typeof document === "undefined") return null;
  const scale = Math.min(1, maxEdge / Math.max(cropBox.sw, cropBox.sh));
  const preparedWidth = Math.max(1, Math.round(cropBox.sw * scale));
  const preparedHeight = Math.max(1, Math.round(cropBox.sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = preparedWidth;
  canvas.height = preparedHeight;
  const context = canvas.getContext("2d", { willReadFrequently: false });
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, cropBox.sx, cropBox.sy, cropBox.sw, cropBox.sh, 0, 0, preparedWidth, preparedHeight);
  return {
    canvas,
    width: cropBox.sw,
    height: cropBox.sh,
    preparedWidth,
    preparedHeight,
    scaled: scale < 1,
  };
};

const prepareMirroredInput = (working: PreparedInput): PreparedInput | null => {
  if (typeof document === "undefined") return null;
  const w = working.canvas.width || working.preparedWidth;
  const h = working.canvas.height || working.preparedHeight;
  if (w <= 0 || h <= 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d", { willReadFrequently: false });
  if (!context || typeof context.translate !== "function" || typeof context.scale !== "function") return null;
  context.imageSmoothingQuality = "high";
  context.translate(w, 0);
  context.scale(-1, 1);
  context.drawImage(working.canvas, 0, 0, w, h);
  return {
    canvas,
    width: working.width,
    height: working.height,
    preparedWidth: w,
    preparedHeight: h,
    scaled: working.scaled,
  };
};

const computeRollPose = (points: Record<string, LandmarkPoint>, basePose: HeadPose | null): HeadPose | null => {
  const pupilLeft = points["pupil.l"];
  const pupilRight = points["pupil.r"];
  if (!pupilLeft || !pupilRight) return basePose;
  let roll = (Math.atan2(pupilRight.y - pupilLeft.y, pupilRight.x - pupilLeft.x) * 180) / Math.PI;
  while (roll > 90) roll -= 180;
  while (roll <= -90) roll += 180;
  return { yaw: basePose?.yaw ?? 0, pitch: basePose?.pitch ?? 0, roll };
};

export const detectLandmarks = async (
  source: DetectionSource,
  view: ViewType,
  config: DetectorConfig = {},
): Promise<DetectionResult> =>
  serialise(async () => {
    const started = performance.now();
    const input = prepareDetectionInput(source);
    const environment = collectEnvironment();

    // The CPU unless the GPU was asked for. A requested GPU is tried first — unless it already failed
    // for this configuration — and an instance that fails at inference is replaced by a CPU one.
    const delegateKey = configKey(config);
    const requestedDelegate: DetectionDelegate = config.delegate ?? DEFAULT_DELEGATE;
    const chain: DetectionDelegate[] =
      requestedDelegate === "GPU" && !gpuRejected.has(delegateKey) ? ["GPU", "CPU"] : ["CPU"];
    let gpuFailure: unknown = null;
    let lastError: unknown = null;
    let loaded: LoadedLandmarker | null = null;
    let diagnostics: DetectionDiagnostics | null;

    for (const delegate of chain) {
      try {
        const landmarker = await loadLandmarker(config, delegate);
        const inferred = inferOnce(landmarker, input);
        loaded = landmarker;
        diagnostics = inferred.diagnostics;
        const result = inferred.result;
        const faceCount = result.faceLandmarks?.length ?? 0;
        const faceIndex = Math.max(0, largestFaceIndex(result.faceLandmarks ?? []));
        const mesh = result.faceLandmarks?.[faceIndex];
        if (!mesh || mesh.length < 400) {
          throw new DetectionError(
            "no-face",
            "No face was detected in this image.",
            inferred.diagnostics,
            "Use a well-lit, unobstructed photograph with the whole face visible, or place the landmarks manually — every measurement works without detection.",
          );
        }

        const width = input.width;
        const height = input.height;

        let activeMesh = mesh;
        let activeMatrix = result.facialTransformationMatrixes?.[faceIndex]?.data;
        let activeBlendshapes = result.faceBlendshapes?.[faceIndex]?.categories;
        let activeInput: PreparedInput = input;
        let activeCropBox: FaceCropBox | null = null;

        // Pass 2 — crop-refine when the face covers a small share of the frame in a bounded input.
        if (typeof document !== "undefined" && shouldCropRefine(mesh, width, height)) {
          const cropBox = computeFaceCropBox(mesh, width, height);
          if (cropBox) {
            try {
              const cropInput = prepareCropInput(source, cropBox, DETECTION_MAX_EDGE);
              if (cropInput) {
                const cropInferred = inferOnce(landmarker, cropInput);
                const cropFaces = cropInferred.result.faceLandmarks ?? [];
                const cropFaceIndex = Math.max(0, largestFaceIndex(cropFaces));
                const cropMesh = cropFaces[cropFaceIndex];
                if (cropMesh && cropMesh.length >= 400) {
                  const initialBox = meshBox(mesh);
                  const cropNormBox = meshBox(cropMesh);
                  const unprojected = unprojectCropMesh(cropMesh, cropBox);
                  const unprojectedBox = meshBox(unprojected);
                  const plausible =
                    cropNormBox.area >= 0.04 &&
                    unprojectedBox.area >= initialBox.area * 0.45 &&
                    unprojectedBox.area <= initialBox.area * 2.5;
                  if (plausible) {
                    activeMesh = unprojected;
                    activeInput = cropInput;
                    activeCropBox = cropBox;
                    if (cropInferred.result.facialTransformationMatrixes?.[cropFaceIndex]?.data) {
                      activeMatrix = cropInferred.result.facialTransformationMatrixes[cropFaceIndex].data;
                    }
                    if (cropInferred.result.faceBlendshapes?.[cropFaceIndex]?.categories) {
                      activeBlendshapes = cropInferred.result.faceBlendshapes[cropFaceIndex].categories;
                    }
                  }
                }
              }
            } catch {
              // Crop-refine is strictly opportunistic; fall back cleanly to the Pass 1 result.
            }
          }
        }

        const warnings: string[] = [];
        if (delegate === "CPU" && gpuFailure !== null) {
          // Proof that the failure was specific to the GPU path: remember it and say so.
          gpuRejected.add(delegateKey);
          warnings.push(
            `The GPU delegate failed (${rootMessage(gpuFailure)}), so this detection ran on the CPU. The GPU is not tried again until the page is reloaded or the detector is reset.`,
          );
        }
        if (!mappedHasIris(activeMesh))
          warnings.push("Iris landmarks unavailable — pupil centres were estimated from the canthal midpoint.");
        if (input.scaled) {
          warnings.push(
            `The image was scaled to ${input.preparedWidth}×${input.preparedHeight} for detection; landmark coordinates are reported in the original ${width}×${height} pixel space.`,
          );
        }

        const mapped = mapMeshToLandmarks(activeMesh, width, height, view);
        let points = mapped.points;

        // Rolling from the eye line is more stable than the matrix-derived roll.
        const matrixPose = activeMatrix ? poseFromMatrix(activeMatrix) : null;
        let pose = computeRollPose(points, matrixPose);

        // Pass 3 — horizontal-flip TTA on near-frontal front-view images to cancel directional bias.
        if (view === "front" && typeof document !== "undefined" && matrixPose && Math.abs(matrixPose.yaw) <= 18) {
          try {
            const mirroredInput = prepareMirroredInput(activeInput);
            if (mirroredInput) {
              const mirroredInferred = inferOnce(landmarker, mirroredInput);
              const mirroredFaces = mirroredInferred.result.faceLandmarks ?? [];
              const mirroredIndex = Math.max(0, largestFaceIndex(mirroredFaces));
              const rawMirroredMesh = mirroredFaces[mirroredIndex];
              if (rawMirroredMesh && rawMirroredMesh.length >= 400) {
                const mirroredFullMesh = activeCropBox
                  ? unprojectCropMesh(rawMirroredMesh, {
                      ...activeCropBox,
                      normX: 1 - activeCropBox.normX - activeCropBox.normW,
                    })
                  : rawMirroredMesh;
                const mirroredMapped = mapMeshToLandmarks(mirroredFullMesh, width, height, view);
                points = fuseMirroredPoints(points, mirroredMapped.points, width);
                pose = computeRollPose(points, matrixPose);
              }
            }
          } catch {
            // Mirror TTA is strictly opportunistic; fall back cleanly to primary landmarks.
          }
        }

        warnings.push(
          ...assessDetectionQuality({ mesh: activeMesh, faceCount, imageWidth: width, imageHeight: height, pose }),
        );

        // Blendshapes and the transformation matrix belong to the face that was chosen, not necessarily the first.
        const mesh3d = activeMesh.length >= 468 ? quantizeMesh3d(activeMesh) : undefined;
        const blendshapes = activeBlendshapes
          ? Object.fromEntries(activeBlendshapes.map((category) => [category.categoryName, category.score]))
          : undefined;

        return {
          points,
          pose,
          runtimeMs: Math.round(performance.now() - started),
          modelUrl: landmarker.modelUrl,
          delegate: landmarker.delegate,
          requestedDelegate,
          warnings,
          faceCount,
          hasIris: mapped.hasIris,
          blendshapes,
          mesh3d,
          diagnostics,
        };
      } catch (error) {
        lastError = error;
        // No face is a valid outcome, not an infrastructure failure: do not retry on another delegate.
        if (error instanceof DetectionError && error.code === "no-face") {
          // The CPU answered, so an earlier GPU failure in this call was specific to the GPU path.
          if (delegate === "CPU" && gpuFailure !== null) gpuRejected.add(delegateKey);
          throw error;
        }
        if (delegate === "GPU") gpuFailure = error;
        // A failed instance is usually unusable; dispose so the next delegate starts from a clean graph.
        await disposeLandmarker();
      }
    }

    if (lastError instanceof DetectionError) throw lastError;
    throw new DetectionError(
      "inference",
      // Say which delegates were actually tried: with the CPU requested there is no second one.
      chain.length > 1
        ? "Landmark detection failed on both the GPU and CPU delegates."
        : "Landmark detection failed on the CPU delegate.",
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
      hintForFailure(lastError),
    );
  });

/** What a run was started on; see `detectionStillApplies`. */
export interface DetectionTarget {
  /** Analysis that was open when the run started. */
  analysisId: string | undefined;
  /** Image the detector was given. */
  imageId: string;
  /** View that image was filed under. */
  view: ViewType;
}

/**
 * Whether the result of a run may still be written when it arrives.
 *
 * A run takes seconds, and its result describes one photograph: the image that was this view's
 * image in the analysis that was open when the run started. If another analysis is open by now, or
 * the view holds a different image, writing the result would put one face's landmarks on another
 * photograph. `current` is the analysis that is open at the moment the result arrives.
 */
export const detectionStillApplies = (
  startedOn: DetectionTarget,
  current: { id: string; images: readonly { id: string; role: string }[] } | null | undefined,
): boolean =>
  !!current &&
  current.id === startedOn.analysisId &&
  current.images.some((image) => image.id === startedOn.imageId && image.role === startedOn.view);

/**
 * Whether a repeated detection may replace this point.
 *
 * Only what the detector itself produced is replaceable. `adjusted` (detected, then moved by a
 * person), `manual` (placed by a person), `custom` (a landmark the user defined) and `template`
 * points are somebody's work or decision and are never overwritten by a detector run.
 */
export const isDetectorOwned = (point: Pick<LandmarkPoint, "source">): boolean => point.source === "detected";

export interface DetectionMerge {
  set: LandmarkSet;
  /** Points of the previous set that the run did not touch, by kind. */
  kept: { manual: number; adjusted: number; custom: number; other: number; total: number };
  /** Ids the detector produced a position for, but a kept point took precedence. */
  superseded: string[];
  /** Detector points of the previous set that the new run no longer produced. */
  dropped: string[];
  /** Ids the detector produced a position for, but a person had removed that landmark: it stays removed. */
  withheld: string[];
}

/**
 * Merges a detection result into the landmark set of a view.
 *
 * - Every point the detector owned before (`source: "detected"`) is replaced by the new result; one
 *   the new run did not produce is removed rather than left behind as a stale position.
 * - Every other point — `manual`, `adjusted`, `custom`, `template`, and any point filed under a
 *   custom landmark definition — keeps its coordinates, confidence and source, also when the
 *   detector produced a position for the same landmark.
 * - A landmark a person removed (`LandmarkSet.removed`) stays removed: the detector's position for
 *   it is not written, and the record of the removal is carried over. Only a person ends a removal.
 * - Custom landmark definitions are kept.
 * - Pose and detector provenance describe the new run, including the delegate that produced it.
 *
 * Pure: `existing` is not modified, so the caller can keep it as the undo step.
 */
export const mergeDetection = (
  view: ViewType,
  detection: DetectionResult,
  existing?: LandmarkSet | null,
): DetectionMerge => {
  const points: Record<string, LandmarkPoint> = {};
  const withheld: string[] = [];
  for (const [id, point] of Object.entries(detection.points)) {
    if (isRemoved(existing, id)) withheld.push(id);
    else points[id] = point;
  }
  const kept = { manual: 0, adjusted: 0, custom: 0, other: 0, total: 0 };
  const superseded: string[] = [];
  const dropped: string[] = [];
  const customIds = new Set((existing?.customDefs ?? []).map((definition) => definition.id));
  for (const [id, previous] of Object.entries(existing?.points ?? {})) {
    const custom = customIds.has(id) || previous.source === "custom";
    if (isDetectorOwned(previous) && !custom) {
      if (!(id in detection.points)) dropped.push(id);
      continue;
    }
    if (id in detection.points && !withheld.includes(id)) superseded.push(id);
    points[id] = previous;
    if (custom) kept.custom += 1;
    else if (previous.source === "manual" || previous.source === "adjusted") kept[previous.source] += 1;
    else kept.other += 1;
    kept.total += 1;
  }
  const set: LandmarkSet = {
    view,
    points,
    customDefs: existing?.customDefs ?? [],
    detection: {
      provider: "mediapipe",
      model: detection.modelUrl.split("/").pop(),
      at: Date.now(),
      runtimeMs: detection.runtimeMs,
      delegate: detection.delegate,
      requestedDelegate: detection.requestedDelegate,
    },
    pose: detection.pose ?? undefined,
  };
  const mesh3d = detection.mesh3d ?? existing?.mesh3d;
  if (mesh3d) set.mesh3d = mesh3d;
  const removed = removalsBeside(points, existing?.removed);
  if (removed) set.removed = removed;
  return { set, kept, superseded, dropped, withheld };
};

/** The landmark set after a detection run; see `mergeDetection` for what is kept. */
export const toLandmarkSet = (view: ViewType, detection: DetectionResult, existing?: LandmarkSet | null): LandmarkSet =>
  mergeDetection(view, detection, existing).set;

/** One line describing how a view's points were detected, for the editor and for exports. */
export const describeDetection = (detection: LandmarkSet["detection"] | null | undefined): string | null => {
  if (!detection) return null;
  if (detection.provider !== "mediapipe") return `source: ${detection.provider}`;
  const parts = [`model: ${detection.model ?? "unknown"}`];
  if (detection.delegate) {
    parts.push(
      detection.requestedDelegate && detection.requestedDelegate !== detection.delegate
        ? `${detection.delegate} delegate (${detection.requestedDelegate} was requested and failed)`
        : `${detection.delegate} delegate`,
    );
  } else {
    parts.push("delegate not recorded");
  }
  if (typeof detection.runtimeMs === "number") parts.push(`${detection.runtimeMs} ms`);
  return parts.join(" · ");
};

// ------------------------------------------------------------------------------------ self-test

/**
 * A synthetic face, drawn locally, used to prove the whole pipeline runs in *this* browser:
 * WASM init → model download → inference → mesh → landmark mapping. No user image is involved, so the
 * test is safe to run at any time and its report contains no personal data.
 *
 * A drawn face usually produces "no face detected", which is the healthy outcome: it proves the model
 * executed. Anything else means infrastructure is broken, and the stage tells us which part.
 */
export const createSyntheticFaceCanvas = (size = 512): HTMLCanvasElement => {
  if (typeof document === "undefined") {
    throw new DetectionError("unsupported-environment", "The self-test needs a browser canvas.", { stage: "prepare" });
  }
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new DetectionError("unsupported-environment", "A 2D canvas context is unavailable.", { stage: "prepare" });
  }
  const cx = size / 2;

  context.fillStyle = "#1b2027";
  context.fillRect(0, 0, size, size);

  // Head
  const skin = context.createRadialGradient(cx - size * 0.07, size * 0.4, size * 0.04, cx, size * 0.5, size * 0.4);
  skin.addColorStop(0, "#e9c8ac");
  skin.addColorStop(1, "#c29473");
  context.fillStyle = skin;
  context.beginPath();
  context.ellipse(cx, size * 0.52, size * 0.22, size * 0.3, 0, 0, Math.PI * 2);
  context.fill();

  // Hairline
  context.fillStyle = "#2a211d";
  context.beginPath();
  context.ellipse(cx, size * 0.5, size * 0.235, size * 0.315, 0, Math.PI * 1.05, Math.PI * 1.95);
  context.fill();

  // Brows
  context.strokeStyle = "#3a2b24";
  context.lineWidth = size * 0.014;
  context.lineCap = "round";
  for (const side of [-1, 1]) {
    context.beginPath();
    context.arc(cx + side * size * 0.1, size * 0.45, size * 0.075, Math.PI * 1.15, Math.PI * 1.85);
    context.stroke();
  }

  // Eyes: sclera, iris, pupil, highlight
  for (const side of [-1, 1]) {
    const eyeX = cx + side * size * 0.1;
    const eyeY = size * 0.47;
    context.fillStyle = "#f4f1ec";
    context.beginPath();
    context.ellipse(eyeX, eyeY, size * 0.055, size * 0.028, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#4b6b7a";
    context.beginPath();
    context.arc(eyeX, eyeY, size * 0.021, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#101418";
    context.beginPath();
    context.arc(eyeX, eyeY, size * 0.009, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "rgba(255,255,255,0.75)";
    context.beginPath();
    context.arc(eyeX - size * 0.007, eyeY - size * 0.007, size * 0.004, 0, Math.PI * 2);
    context.fill();
  }

  // Nose and mouth shading
  const shadow = context.createLinearGradient(cx, size * 0.5, cx, size * 0.66);
  shadow.addColorStop(0, "rgba(120,86,64,0)");
  shadow.addColorStop(1, "rgba(120,86,64,0.35)");
  context.fillStyle = shadow;
  context.beginPath();
  context.ellipse(cx, size * 0.57, size * 0.035, size * 0.08, 0, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = "#8d4a48";
  context.lineWidth = size * 0.012;
  context.beginPath();
  context.moveTo(cx - size * 0.055, size * 0.68);
  context.quadraticCurveTo(cx, size * 0.7, cx + size * 0.055, size * 0.68);
  context.stroke();

  return canvas;
};

export type SelfTestOutcome =
  "detected" | "pipeline-ok" | "model-missing" | "runtime-unavailable" | "inference-failed" | "input-failed";

export interface DetectionSelfTest {
  /** True when the pipeline executed end-to-end, whether or not a face was found. */
  ok: boolean;
  outcome: SelfTestOutcome;
  title: string;
  detail: string;
  durationMs: number;
  /** Copyable report — environment and failure stage, never image content. */
  report: string;
}

const SELF_TEST_TITLES: Record<SelfTestOutcome, string> = {
  detected: "Detection pipeline works",
  "pipeline-ok": "Detection pipeline works",
  "model-missing": "Landmark model unavailable",
  "runtime-unavailable": "MediaPipe runtime unavailable",
  "inference-failed": "Inference failed in this browser",
  "input-failed": "The test image could not be prepared",
};

/**
 * Runs the real detector against a generated image, so a user can prove the pipeline works without
 * waiting for a real import to fail, and support can be given a report that names the failing stage.
 */
export const runDetectionSelfTest = async (config: DetectorConfig = {}): Promise<DetectionSelfTest> => {
  const started = performance.now();
  let canvas: HTMLCanvasElement;
  try {
    canvas = createSyntheticFaceCanvas(512);
  } catch (error) {
    const diagnostics = {
      stage: "prepare" as const,
      environment: collectEnvironment(),
      cause: describeCause(error),
    };
    return {
      ok: false,
      outcome: "input-failed",
      title: SELF_TEST_TITLES["input-failed"],
      detail: error instanceof Error ? error.message : String(error),
      durationMs: Math.round(performance.now() - started),
      report: formatDetectionReport(diagnostics),
    };
  }

  try {
    const result = await detectLandmarks(canvas, "front", config);
    return {
      ok: true,
      outcome: "detected",
      title: SELF_TEST_TITLES.detected,
      detail: `Model loaded, inference ran, and ${Object.keys(result.points).length} landmarks were mapped in ${result.runtimeMs} ms (${result.modelUrl.split("/").pop()} · ${result.diagnostics.delegate ?? "?"} delegate).`,
      durationMs: Math.round(performance.now() - started),
      report: formatDetectionReport(result.diagnostics),
    };
  } catch (error) {
    if (error instanceof DetectionError && error.code === "no-face") {
      return {
        ok: true,
        outcome: "pipeline-ok",
        title: SELF_TEST_TITLES["pipeline-ok"],
        detail:
          "The model loaded and inference completed. No face was found in the generated test image — that is the expected result for a drawing, and it proves the pipeline runs in this browser.",
        durationMs: Math.round(performance.now() - started),
        report: formatDetectionReport(error.diagnostics),
      };
    }
    const outcome: SelfTestOutcome =
      error instanceof DetectionError
        ? error.code === "model-load"
          ? "model-missing"
          : error.code === "wasm-load" || error.code === "unsupported-environment"
            ? "runtime-unavailable"
            : error.code === "inference"
              ? "inference-failed"
              : "input-failed"
        : "inference-failed";
    const diagnostics = error instanceof DetectionError ? error.diagnostics : { stage: "infer" as const };
    const message = error instanceof Error ? error.message : String(error);
    const hint = error instanceof DetectionError ? error.hint : undefined;
    return {
      ok: false,
      outcome,
      title: SELF_TEST_TITLES[outcome],
      detail: hint ? `${message} ${hint}` : message,
      durationMs: Math.round(performance.now() - started),
      report: formatDetectionReport({ environment: collectEnvironment(), ...diagnostics }),
    };
  }
};
