import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DetectionError,
  clearDetectionCaches,
  collectEnvironment,
  formatDetectionReport,
  hintForFailure,
  poseFromMatrix,
  prepareDetectionInput,
  probeModelUrl,
  runDetectionSelfTest,
} from "../src/lib/detection";

/**
 * Detection cannot be exercised end to end without a browser, a WASM runtime and the .task model.
 * What *can* be pinned here is the failure contract: typed errors, no silent swallowing, model URL
 * probing and the diagnostic report that the user can paste into a bug report.
 */
describe("detection failure contract", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rejects an undecodable bitmap with a typed, actionable error", () => {
    const bitmap = { width: 0, height: 0 } as ImageBitmap;
    try {
      prepareDetectionInput(bitmap);
      throw new Error("expected prepareDetectionInput to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(DetectionError);
      const typed = error as DetectionError;
      expect(typed.code).toBe("invalid-input");
      expect(typed.diagnostics.input).toEqual({ width: 0, height: 0 });
      expect(typed.hint).toContain("JPEG");
    }
  });

  it("reports a missing DOM rather than crashing", () => {
    const bitmap = { width: 640, height: 480 } as ImageBitmap;
    expect(() => prepareDetectionInput(bitmap)).toThrowError(DetectionError);
    try {
      prepareDetectionInput(bitmap);
    } catch (error) {
      expect((error as DetectionError).code).toBe("unsupported-environment");
    }
  });

  it("maps raw runtime failures to actionable hints", () => {
    expect(hintForFailure(new Error("WebGL context lost while uploading texture"))).toContain("CPU");
    expect(hintForFailure(new Error("RuntimeError: abort(CompileError)"))).toContain("WASM");
    expect(hintForFailure(new Error("fetch failed: 404"))).toContain("face_landmarker.task");
    expect(hintForFailure(new Error("something else"))).toContain("diagnostics");
  });

  it("produces a copyable report with environment details but no image data", () => {
    const report = formatDetectionReport({
      stage: "infer",
      modelUrl: "/models/face_landmarker.task",
      delegate: "CPU",
      wasmBase: "/mediapipe/wasm",
      input: { width: 1200, height: 1600, preparedWidth: 768, preparedHeight: 1024 },
      environment: {
        userAgent: "test-agent",
        secureContext: true,
        crossOriginIsolated: false,
        webAssembly: true,
        simd: true,
        webgl2: false,
        hardwareConcurrency: 8,
        deviceMemory: 8,
      },
      cause: { name: "RuntimeError", message: "abort" },
    });
    expect(report).toContain("stage: infer");
    expect(report).toContain("1200×1600");
    expect(report).toContain("prepared 768×1024");
    expect(report).toContain("webgl2=false");
    expect(report).toContain("RuntimeError: abort");
    expect(report).not.toMatch(/data:image/);
  });

  it("collects a usable environment snapshot in any runtime", () => {
    const environment = collectEnvironment();
    expect(environment.webAssembly).toBe(true);
    expect(typeof environment.userAgent).toBe("string");
    expect(typeof environment.webgl2).toBe("boolean");
  });

  it("probes model URLs and skips definitely missing assets", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      // HEAD fails, then the no-cors retry fails too: nothing conclusive.
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    await clearDetectionCaches();
    expect(await probeModelUrl("/probe/missing.task")).toBe("missing");
    expect(await probeModelUrl("/probe/present.task")).toBe("available");
    expect(await probeModelUrl("https://example.test/model.task")).toBe("unknown");
  });

  it("distinguishes a reachable but unreadable asset from a missing one", async () => {
    const fetchMock = vi
      .fn()
      // A server that answers but forbids the method.
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      // HEAD blocked by CORS, but an opaque no-cors GET succeeds: the file exists.
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: true, status: 0, type: "opaque" } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await clearDetectionCaches();
    expect(await probeModelUrl("/probe/forbidden.task")).toBe("blocked");
    expect(await probeModelUrl("https://cdn.test/model.task")).toBe("blocked");
  });

  it("self-test reports the missing DOM instead of claiming success", async () => {
    const result = await runDetectionSelfTest();
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe("input-failed");
    expect(result.report).toContain("environment: wasm=true");
    expect(result.report).not.toMatch(/data:image/);
  });

  it("derives bounded head pose from the transformation matrix", () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(poseFromMatrix(identity)).toEqual({ yaw: 0, pitch: -0, roll: 0 });
    expect(poseFromMatrix([1, 2, 3])).toBeNull();
  });
});
