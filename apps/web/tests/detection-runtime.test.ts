import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The MediaPipe package is replaced by a stand-in, so these tests pin FaceLab's own behaviour around
 * the runtime: how its stderr is routed and which delegate is tried. Whether the real runtime behaves
 * like the stand-in was checked separately in headless Chromium with the real model (see
 * docs/archive/development-log.md, 2026-11-11); that check is not part of `npm test`.
 *
 * Delegate policy since 2026-11-12: the CPU unless the GPU is asked for; a requested GPU still falls
 * back to the CPU. The fallback tests therefore ask for the GPU explicitly.
 */
const GPU = { delegate: "GPU" } as const;
const runtime = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: async () => ({}) },
  FaceLandmarker: { createFromOptions: (...args: unknown[]) => runtime.create(...args) },
}));

import {
  DEFAULT_DELEGATE,
  DetectionError,
  clearDetectionCaches,
  describeDetection,
  detectLandmarks,
  formatDetectionReport,
  mergeDetection,
  resetLandmarker,
  toLandmarkSet,
} from "../src/lib/detection";
import {
  classifyNativeLogLine,
  clearNativeLog,
  nativeLogMark,
  nativeLogSince,
  withNativeLogRouting,
  withNativeLogRoutingSync,
} from "../src/lib/detectionLog";

/** The exact line TensorFlow Lite writes to stderr on the first inference of every instance. */
const XNNPACK = "INFO: Created TensorFlow Lite XNNPACK delegate for CPU.";

const faceMesh = () =>
  Array.from({ length: 478 }, (_, i) => ({ x: 0.3 + (i % 20) * 0.02, y: 0.3 + Math.floor(i / 20) * 0.015, z: 0 }));
const detected = () => ({ faceLandmarks: [faceMesh()] });
const noFace = () => ({ faceLandmarks: [] });

/**
 * Stand-in for one WASM instance. Like the Emscripten glue (`var err = console.error.bind(console)`),
 * it binds whatever `console.error` is at the moment it is created and writes its stderr there.
 */
const wasmInstance = (detect: () => unknown, stderrOnFirstDetect: string[] = [XNNPACK]) => {
  const err = console.error.bind(console);
  let first = true;
  return {
    detect: () => {
      if (first) {
        first = false;
        for (const line of stderrOnFirstDetect) err(line);
      }
      return detect();
    },
    close: vi.fn(),
  };
};

const delegateOf = (call: unknown[]): string => (call[1] as { baseOptions: { delegate: string } }).baseOptions.delegate;
const requestedDelegates = () => runtime.create.mock.calls.map(delegateOf);

const source = { width: 640, height: 480 } as ImageBitmap;

let errorSpy: ReturnType<typeof vi.spyOn>;
let infoSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("document", {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ imageSmoothingQuality: "low", drawImage: () => {} }),
    }),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => "application/octet-stream" } })),
  );
});

afterEach(async () => {
  await resetLandmarker();
  clearDetectionCaches();
  clearNativeLog();
  runtime.create.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runtime log classification", () => {
  it("reads the severity the runtime declared", () => {
    expect(classifyNativeLogLine(XNNPACK)).toBe("info");
    expect(
      classifyNativeLogLine("VERBOSE: Replacing 164 out of 164 node(s) with delegate (TfLiteXNNPackDelegate)"),
    ).toBe("info");
    expect(classifyNativeLogLine("I1111 02:15:00.966000 2213568 gl_context.cc:408] GL version: 3.0")).toBe("info");
    expect(classifyNativeLogLine("WARNING: something is deprecated")).toBe("warning");
    expect(
      classifyNativeLogLine(
        "W1111 02:15:00.905999 2213568 face_landmarker_graph.cc:181] Sets FaceBlendshapesGraph acceleration to xnnpack by default.",
      ),
    ).toBe("warning");
    expect(classifyNativeLogLine("ERROR: Failed to apply delegate")).toBe("error");
    expect(classifyNativeLogLine("E1111 02:15:01.000000 2213568 calculator_graph.cc:887] Calculator failed")).toBe(
      "error",
    );
    expect(classifyNativeLogLine("F1111 02:15:01.000000 2213568 check.cc:12] Check failed")).toBe("error");
  });

  it("never downgrades a line it does not recognise", () => {
    expect(classifyNativeLogLine("RuntimeError: memory access out of bounds")).toBe("error");
    expect(classifyNativeLogLine("Aborted(OOM)")).toBe("error");
    expect(classifyNativeLogLine("")).toBe("error");
    // The prefix has to be the runtime's own, at the start of the line.
    expect(classifyNativeLogLine("Something failed. INFO: details follow")).toBe("error");
    expect(classifyNativeLogLine("Information: this is not the TFLite prefix")).toBe("error");
  });
});

describe("runtime log routing", () => {
  it("keeps the XNNPACK notice off console.error for an instance created inside the window", async () => {
    let err: (...args: unknown[]) => void = () => {};
    await withNativeLogRouting(async () => {
      err = console.error.bind(console);
    });
    // The window is closed: console.error is the page's own function again.
    expect(console.error).toBe(errorSpy);

    err(XNNPACK);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(XNNPACK);
  });

  it("still reports real runtime errors as errors", async () => {
    let err: (...args: unknown[]) => void = () => {};
    await withNativeLogRouting(async () => {
      err = console.error.bind(console);
    });
    err("ERROR: Failed to apply XNNPACK delegate");
    err("RuntimeError: memory access out of bounds");
    err("WARNING: slow path");
    expect(errorSpy.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      "ERROR: Failed to apply XNNPACK delegate",
      "RuntimeError: memory access out of bounds",
    ]);
    expect(warnSpy).toHaveBeenCalledWith("WARNING: slow path");
    expect(infoSpy).not.toHaveBeenCalled();
  });

  it("passes unrelated errors logged during the window through unchanged", async () => {
    const failure = new Error("application failure");
    await withNativeLogRouting(async () => {
      console.error("Warning: %s is not a function", "render", failure);
      console.error(failure);
    });
    expect(errorSpy.mock.calls).toEqual([["Warning: %s is not a function", "render", failure], [failure]]);
  });

  it("restores console.error after nested and failing windows", async () => {
    await expect(
      withNativeLogRouting(async () => {
        withNativeLogRoutingSync(() => {
          expect(console.error).not.toBe(errorSpy);
        });
        expect(console.error).not.toBe(errorSpy);
        throw new Error("load failed");
      }),
    ).rejects.toThrow("load failed");
    expect(console.error).toBe(errorSpy);
    expect(() =>
      withNativeLogRoutingSync(() => {
        throw new Error("detect failed");
      }),
    ).toThrow("detect failed");
    expect(console.error).toBe(errorSpy);
  });

  it("keeps every routed line for the diagnostics report", () => {
    const mark = nativeLogMark();
    withNativeLogRoutingSync(() => {
      console.error(XNNPACK);
      console.error("ERROR: boom");
    });
    expect(nativeLogSince(mark)).toEqual([
      { level: "info", text: XNNPACK },
      { level: "error", text: "ERROR: boom" },
    ]);
    expect(nativeLogSince(nativeLogMark())).toEqual([]);
  });
});

describe("detection with the runtime stand-in", () => {
  it("treats the XNNPACK notice as progress: landmarks are returned and no error is logged", async () => {
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    const result = await detectLandmarks(source, "front");
    expect(Object.keys(result.points).length).toBeGreaterThan(40);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledWith(XNNPACK);
    expect(result.warnings.join(" ")).not.toContain("GPU");
  });

  it("reports the notice as an error when the instance was created outside the routing (the old behaviour)", () => {
    // Documents the mechanism: an instance that bound the page's console.error is not routed.
    const instance = wasmInstance(detected);
    instance.detect();
    expect(errorSpy).toHaveBeenCalledWith(XNNPACK);
  });

  it("remembers a GPU delegate that failed while the CPU worked", async () => {
    runtime.create.mockImplementation(async (_fileset: unknown, options: { baseOptions: { delegate: string } }) =>
      options.baseOptions.delegate === "GPU"
        ? wasmInstance(() => {
            throw new Error("WebGL context lost while uploading texture");
          })
        : wasmInstance(detected),
    );

    const first = await detectLandmarks(source, "front", GPU);
    expect(requestedDelegates()).toEqual(["GPU", "CPU"]);
    expect(first.diagnostics.delegate).toBe("CPU");
    expect(first.warnings[0]).toContain("GPU delegate failed (WebGL context lost while uploading texture)");

    // Before the fix every further image disposed the CPU instance, failed on the GPU again and reloaded the CPU model.
    const second = await detectLandmarks(source, "front", GPU);
    expect(requestedDelegates()).toEqual(["GPU", "CPU"]);
    expect(second.diagnostics.delegate).toBe("CPU");
    expect(second.warnings.join(" ")).not.toContain("GPU delegate failed");

    await resetLandmarker();
    await detectLandmarks(source, "front", GPU);
    expect(requestedDelegates()).toEqual(["GPU", "CPU", "GPU", "CPU"]);
  });

  it("does not blame the GPU when no delegate works", async () => {
    runtime.create.mockImplementation(async () =>
      wasmInstance(() => {
        throw new Error("RuntimeError: abort(OOM)");
      }, [XNNPACK, "ERROR: Failed to allocate tensors"]),
    );
    await expect(detectLandmarks(source, "front", GPU)).rejects.toMatchObject({ code: "inference" });
    await expect(detectLandmarks(source, "front", GPU)).rejects.toBeInstanceOf(DetectionError);
    // Both attempts tried the GPU first: one failed call is no proof that the GPU is the problem.
    expect(requestedDelegates()).toEqual(["GPU", "CPU", "GPU", "CPU"]);
  });

  it("attaches what the runtime wrote to the failure report", async () => {
    runtime.create.mockImplementation(async () =>
      wasmInstance(() => {
        throw new Error("RuntimeError: abort(OOM)");
      }, [XNNPACK, "ERROR: Failed to allocate tensors"]),
    );
    const error = (await detectLandmarks(source, "front", { delegate: "CPU" }).catch(
      (caught) => caught,
    )) as DetectionError;
    expect(error).toBeInstanceOf(DetectionError);
    expect(error.code).toBe("inference");
    expect(error.diagnostics.nativeLog).toEqual([
      { level: "info", text: XNNPACK },
      { level: "error", text: "ERROR: Failed to allocate tensors" },
    ]);
    const report = formatDetectionReport(error.diagnostics);
    expect(report).toContain("runtime log:");
    expect(report).toContain("[info] INFO: Created TensorFlow Lite XNNPACK delegate for CPU.");
    expect(report).toContain("[error] ERROR: Failed to allocate tensors");
    // The real error stays an error on the console; the notice does not.
    expect(errorSpy.mock.calls.map((call: unknown[]) => call[0])).toEqual(["ERROR: Failed to allocate tensors"]);
  });

  it("keeps 'no face' a result, not a delegate failure", async () => {
    runtime.create.mockImplementation(async () => wasmInstance(noFace));
    await expect(detectLandmarks(source, "front", GPU)).rejects.toMatchObject({ code: "no-face" });
    await expect(detectLandmarks(source, "front", GPU)).rejects.toMatchObject({ code: "no-face" });
    // One GPU instance, reused; no CPU retry and no reload.
    expect(requestedDelegates()).toEqual(["GPU"]);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("does not contact the CDN when the local model loads", async () => {
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    const result = await detectLandmarks(source, "front", { delegate: "CPU" });
    expect(result.modelUrl).toBe("/models/face_landmarker.task");
    const contacted = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((call: unknown[]) => call[0]);
    expect(contacted).toEqual(["/models/face_landmarker.task"]);
  });

  it("falls back to the next model URL only when the local one is missing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/models/")
          ? { ok: false, status: 404, headers: { get: () => "text/html" } }
          : { ok: true, status: 200, headers: { get: () => "application/octet-stream" } },
      ),
    );
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    const result = await detectLandmarks(source, "front", { delegate: "CPU" });
    expect(result.modelUrl).toContain("storage.googleapis.com");
    expect(runtime.create).toHaveBeenCalledTimes(1);
  });

  it("names every model URL it tried when none exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, headers: { get: () => "text/html" } })),
    );
    const error = (await detectLandmarks(source, "front", { delegate: "CPU" }).catch(
      (caught) => caught,
    )) as DetectionError;
    expect(error.code).toBe("model-load");
    expect(error.message).toContain("/models/face_landmarker.task (missing HTTP 404)");
    expect(error.message).toContain("storage.googleapis.com");
    expect(runtime.create).not.toHaveBeenCalled();
  });

  it("skips a 200 HTML SPA fallback on the local model and falls through to the CDN", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/models/")
          ? { ok: true, status: 200, headers: { get: () => "text/html; charset=utf-8" } }
          : { ok: true, status: 200, headers: { get: () => "application/octet-stream" } },
      ),
    );
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    const result = await detectLandmarks(source, "front", { delegate: "CPU" });
    expect(result.modelUrl).toContain("storage.googleapis.com");
    expect(runtime.create).toHaveBeenCalledTimes(1);
    const baseOpts = (runtime.create.mock.calls[0]?.[1] as { baseOptions: { modelAssetPath?: string } }).baseOptions;
    expect(baseOpts.modelAssetPath).toContain("storage.googleapis.com");
  });

  it("passes a copied modelAssetBuffer when fetch returns a validated ZIP archive", async () => {
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: { get: () => "application/octet-stream" },
        arrayBuffer: async () => zipBytes.buffer.slice(0),
      })),
    );
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    await detectLandmarks(source, "front", { delegate: "CPU" });
    const baseOpts = (runtime.create.mock.calls[0]?.[1] as { baseOptions: { modelAssetBuffer?: Uint8Array } })
      .baseOptions;
    expect(baseOpts.modelAssetBuffer).toBeInstanceOf(Uint8Array);
    expect(Array.from(baseOpts.modelAssetBuffer!.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });

  it("uses only the CPU when the user asked for it", async () => {
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    await detectLandmarks(source, "front", { delegate: "CPU" });
    expect(requestedDelegates()).toEqual(["CPU"]);
  });
});

describe("delegate policy", () => {
  const gpuFails = async (_fileset: unknown, options: { baseOptions: { delegate: string } }) =>
    options.baseOptions.delegate === "GPU"
      ? wasmInstance(() => {
          throw new Error("WebGL context lost while uploading texture");
        })
      : wasmInstance(detected);

  it("defaults to the CPU", () => {
    expect(DEFAULT_DELEGATE).toBe("CPU");
  });

  it("uses the CPU, and never creates a GPU instance, when no delegate is named", async () => {
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    const result = await detectLandmarks(source, "front");
    expect(requestedDelegates()).toEqual(["CPU"]);
    expect(result.delegate).toBe("CPU");
    expect(result.requestedDelegate).toBe("CPU");
    expect(result.diagnostics.delegate).toBe("CPU");
    // The second image reuses the instance.
    await detectLandmarks(source, "front", {});
    expect(requestedDelegates()).toEqual(["CPU"]);
  });

  it("does not try the GPU when the default CPU fails: an error is an error, not a reason to change delegate", async () => {
    runtime.create.mockImplementation(async () =>
      wasmInstance(() => {
        throw new Error("RuntimeError: abort(OOM)");
      }),
    );
    await expect(detectLandmarks(source, "front")).rejects.toMatchObject({ code: "inference" });
    expect(requestedDelegates()).toEqual(["CPU"]);
  });

  it("uses the GPU when it is asked for and works", async () => {
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    const result = await detectLandmarks(source, "front", GPU);
    expect(requestedDelegates()).toEqual(["GPU"]);
    expect(result.delegate).toBe("GPU");
    expect(result.requestedDelegate).toBe("GPU");
  });

  it("falls back to the CPU when the requested GPU fails, and says which one answered", async () => {
    runtime.create.mockImplementation(gpuFails);
    const result = await detectLandmarks(source, "front", GPU);
    expect(requestedDelegates()).toEqual(["GPU", "CPU"]);
    expect(result.delegate).toBe("CPU");
    expect(result.requestedDelegate).toBe("GPU");
    expect(result.warnings.join(" ")).toContain("GPU delegate failed");
  });

  it("keeps separate instances for the two delegates, so switching the setting takes effect at once", async () => {
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    expect((await detectLandmarks(source, "front", GPU)).delegate).toBe("GPU");
    expect((await detectLandmarks(source, "front", { delegate: "CPU" })).delegate).toBe("CPU");
    expect((await detectLandmarks(source, "front")).delegate).toBe("CPU");
    expect((await detectLandmarks(source, "front", GPU)).delegate).toBe("GPU");
  });

  it("stores the delegate that produced the points with the landmark set", async () => {
    runtime.create.mockImplementation(gpuFails);
    const fallback = mergeDetection("front", await detectLandmarks(source, "front", GPU)).set;
    expect(fallback.detection).toMatchObject({
      provider: "mediapipe",
      model: "face_landmarker.task",
      delegate: "CPU",
      requestedDelegate: "GPU",
    });
    expect(describeDetection(fallback.detection)).toContain("CPU delegate (GPU was requested and failed)");

    await resetLandmarker();
    runtime.create.mockImplementation(async () => wasmInstance(detected));
    const plain = toLandmarkSet("front", await detectLandmarks(source, "front"));
    expect(plain.detection).toMatchObject({ delegate: "CPU", requestedDelegate: "CPU" });
    expect(describeDetection(plain.detection)).toMatch(/^model: face_landmarker\.task · CPU delegate · \d+ ms$/);
  });

  it("describes a record written before the delegate was stored without guessing", () => {
    expect(describeDetection({ provider: "mediapipe", model: "face_landmarker.task", at: 1, runtimeMs: 300 })).toBe(
      "model: face_landmarker.task · delegate not recorded · 300 ms",
    );
    expect(describeDetection({ provider: "manual", at: 1 })).toBe("source: manual");
    expect(describeDetection(undefined)).toBeNull();
    expect(describeDetection(null)).toBeNull();
  });
});
