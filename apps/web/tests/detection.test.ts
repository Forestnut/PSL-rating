import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DetectionError,
  clearDetectionCaches,
  collectEnvironment,
  formatDetectionReport,
  hasZipHeader,
  hintForFailure,
  isInvalidModelContentType,
  poseFromMatrix,
  prepareDetectionInput,
  probeModelAsset,
  probeModelUrl,
  resolveValidatedModelAsset,
  runDetectionSelfTest,
  mapMeshToLandmarks,
} from "../src/lib/detection";
import { LANDMARK_BY_ID, LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";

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

/**
 * The mesh → landmark mapping is the part of detection that can be tested without a browser: it is
 * pure, and it is where fabricated points or wrong confidence would come from.
 */
describe("mesh mapping", () => {
  const uniform = (count: number) => Array.from({ length: count }, () => ({ x: 0.5, y: 0.5, z: 0 }));

  it("scales normalised vertices into image pixels", () => {
    const { points, hasIris } = mapMeshToLandmarks(uniform(478), 800, 600, "front");
    expect(hasIris).toBe(true);
    expect(Object.keys(points).length).toBe(LANDMARK_CATALOG.filter((def) => def.mesh).length);
    for (const point of Object.values(points)) {
      expect(point.x).toBeCloseTo(400, 6);
      expect(point.y).toBeCloseTo(300, 6);
      expect(point.source).toBe("detected");
    }
  });

  it("lowers confidence for profile-only extrapolation and three-quarter views", () => {
    const eyeId = LANDMARK_CATALOG.find((def) => def.group === "eye" && def.mesh)?.id;
    const earId = LANDMARK_CATALOG.find((def) => def.group === "ear" && def.mesh)?.id;
    expect(eyeId).toBeTruthy();
    expect(earId).toBeTruthy();

    const side = mapMeshToLandmarks(uniform(478), 800, 600, "side").points;
    const threeQuarter = mapMeshToLandmarks(uniform(478), 800, 600, "threeQuarter").points;
    const front = mapMeshToLandmarks(uniform(478), 800, 600, "front").points;

    expect(front[eyeId!].confidence).toBeGreaterThan(side[eyeId!].confidence);
    expect(side[earId!].confidence).toBeCloseTo(0.6, 6);
    expect(threeQuarter[eyeId!].confidence).toBeCloseTo(0.92 * 0.95, 6);
  });

  it("estimates pupils from the canthi when the mesh has no iris vertices", () => {
    const mesh = uniform(468);
    const inner = LANDMARK_BY_ID["endocanthion.l"];
    const outer = LANDMARK_BY_ID["exocanthion.l"];
    expect(inner?.mesh && outer?.mesh).toBeTruthy();
    for (const index of inner!.mesh!) mesh[index] = { x: 0.4, y: 0.5, z: 0 };
    for (const index of outer!.mesh!) mesh[index] = { x: 0.6, y: 0.5, z: 0 };

    const { points, hasIris } = mapMeshToLandmarks(mesh, 1000, 1000, "front");
    expect(hasIris).toBe(false);
    expect(points["pupil.l"].x).toBeCloseTo(500, 6);
    expect(points["pupil.l"].y).toBeCloseTo(500, 6);
    expect(points["pupil.l"].confidence).toBe(0.55);
  });

  it("never fabricates points for vertices the mesh does not contain", () => {
    const { points } = mapMeshToLandmarks(uniform(120), 640, 480, "front");
    expect(Object.keys(points).length).toBeGreaterThan(0);
    expect(Object.keys(points).length).toBeLessThan(LANDMARK_CATALOG.filter((def) => def.mesh).length);
    for (const def of LANDMARK_CATALOG) {
      if (!def.mesh) continue;
      if (def.mesh.every((index) => index >= 120)) expect(points[def.id]).toBeUndefined();
    }
  });
});

describe("model asset probing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports the HTTP status and content type of a reachable model", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(null, { status: 200, headers: { "content-type": "application/octet-stream" } }),
        ),
    );
    await clearDetectionCaches();
    const probe = await probeModelAsset("/models/probe-ok.task");
    expect(probe).toMatchObject({ status: "available", httpStatus: 200, contentType: "application/octet-stream" });
  });

  it("rejects an HTML error page served with status 200", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 200, headers: { "content-type": "text/html" } })),
    );
    await clearDetectionCaches();
    const probe = await probeModelAsset("/models/probe-html.task");
    expect(probe.status).toBe("missing");
    expect(probe.contentType).toContain("text/html");
  });

  it("validates content types, ZIP magic headers, and single-fetch model payloads", async () => {
    expect(isInvalidModelContentType("text/html; charset=utf-8")).toBe(true);
    expect(isInvalidModelContentType("application/json")).toBe(true);
    expect(isInvalidModelContentType("application/octet-stream")).toBe(false);
    expect(isInvalidModelContentType(null)).toBe(false);

    expect(hasZipHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(hasZipHeader(new Uint8Array([0x3c, 0x21, 0x44, 0x4f]))).toBe(false); // "<!DO"
    expect(hasZipHeader(new Uint8Array([0x50, 0x4b]))).toBe(false);
    // The official Google-hosted face_landmarker.task has two leading zero bytes before the PK signature.
    expect(hasZipHeader(new Uint8Array([0x00, 0x00, 0x50, 0x4b, 0x03, 0x04]))).toBe(true);

    expect(hintForFailure(new Error("Unable to open zip archive [MediaPipeTasksStatus='104']"))).toContain(".task");

    await clearDetectionCaches();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }))
        .mockResolvedValueOnce(
          new Response(new Uint8Array([0x00, 0x01, 0x02, 0x03]), {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          }),
        ),
    );

    const htmlRes = await resolveValidatedModelAsset("/models/html.task");
    expect(htmlRes.probe.status).toBe("missing");
    expect(htmlRes.buffer).toBeNull();

    const badZipRes = await resolveValidatedModelAsset("/models/bad.task");
    expect(badZipRes.probe.status).toBe("missing");
    expect(badZipRes.buffer).toBeNull();

    const okZipRes = await resolveValidatedModelAsset("/models/ok.task");
    expect(okZipRes.probe.status).toBe("available");
    expect(okZipRes.buffer).toBeInstanceOf(Uint8Array);
  });
});
