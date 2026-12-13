import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import type { LandmarkPoint } from "@facelab/domain/landmarks/types";

const runtime = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: async () => ({}) },
  FaceLandmarker: { createFromOptions: (...args: unknown[]) => runtime.create(...args) },
}));

import {
  CROP_REFINE_MAX_AREA,
  CROP_REFINE_PADDING,
  MIRROR_LANDMARK_SWAP,
  computeFaceCropBox,
  fuseMirroredPoints,
  shouldCropRefine,
  unprojectCropMesh,
} from "../src/lib/detectionRefine";
import {
  DEFAULT_DELEGATE,
  clearDetectionCaches,
  detectLandmarks,
  mapMeshToLandmarks,
  resetLandmarker,
  retargetDetectionRole,
  type DetectionResult,
} from "../src/lib/detection";

const boxMesh = (minX: number, minY: number, maxX: number, maxY: number) => [
  { x: minX, y: minY },
  { x: maxX, y: minY },
  { x: maxX, y: maxY },
  { x: minX, y: maxY },
];

const pt = (x: number, y: number, z?: number, confidence = 0.92): LandmarkPoint => ({
  x,
  y,
  ...(z !== undefined ? { z } : {}),
  confidence,
  source: "detected",
});

const buildSymmetricMesh = (minX: number, minY: number, maxX: number, maxY: number, zScale = -0.02) => {
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const w = maxX - minX;
  const h = maxY - minY;
  const mesh = Array.from({ length: 478 }, (_, idx) => {
    const col = idx % 22;
    const row = Math.floor(idx / 22);
    return {
      x: minX + (col / 21) * w,
      y: minY + (row / 21) * h,
      z: zScale * (1 - Math.abs(col - 10.5) / 11),
    };
  });
  // Place key bilateral & midline vertices deterministically.
  mesh[9] = { x: cx, y: minY + h * 0.25, z: zScale }; // glabella
  mesh[168] = { x: cx, y: minY + h * 0.35, z: zScale }; // nasion
  mesh[4] = { x: cx, y: minY + h * 0.55, z: zScale * 1.5 }; // pronasale
  mesh[2] = { x: cx, y: minY + h * 0.65, z: zScale }; // subnasale
  mesh[152] = { x: cx, y: maxY, z: zScale * 0.5 }; // menton
  mesh[468] = { x: cx - w * 0.2, y: cy - h * 0.1, z: zScale }; // pupil.r (subject right -> viewer left)
  mesh[473] = { x: cx + w * 0.2, y: cy - h * 0.1, z: zScale }; // pupil.l (subject left -> viewer right)
  mesh[234] = { x: minX, y: cy, z: 0 }; // zygion.r
  mesh[454] = { x: maxX, y: cy, z: 0 }; // zygion.l
  return mesh;
};

describe("detectionRefine pure helpers", () => {
  describe("shouldCropRefine", () => {
    it("exports expected constants", () => {
      expect(CROP_REFINE_MAX_AREA).toBe(0.35);
      expect(CROP_REFINE_PADDING).toBe(0.35);
    });

    it("returns true for a small face inside a standard image", () => {
      const smallFace = boxMesh(0.4, 0.3, 0.6, 0.55); // area = 0.05 < 0.35, 200x250 px
      expect(shouldCropRefine(smallFace, 1000, 1000)).toBe(true);
    });

    it("returns true for a small face on a high-resolution image shrunk below 520 px during preparation", () => {
      const smallHighResFace = boxMesh(0.35, 0.3, 0.6, 0.5); // 0.25 x 0.20 -> area = 0.05; prepared 256 x 205 < 520
      expect(shouldCropRefine(smallHighResFace, 4000, 3000)).toBe(true);
    });

    it("returns false for close-up faces exceeding max area or already >= 520 px in prepared frame", () => {
      const largeAreaFace = boxMesh(0.15, 0.1, 0.8, 0.8); // 0.65 x 0.70 -> area = 0.455 >= 0.35
      expect(shouldCropRefine(largeAreaFace, 1000, 1000)).toBe(false);

      const detailedMediumFace = boxMesh(0.22, 0.22, 0.78, 0.78); // 0.56 x 0.56 -> area = 0.3136, 560x560 >= 520
      expect(shouldCropRefine(detailedMediumFace, 1000, 1000)).toBe(false);
      expect(shouldCropRefine(detailedMediumFace, 4000, 4000)).toBe(false);
    });

    it("returns false on empty meshes or invalid dimensions", () => {
      expect(shouldCropRefine([], 1000, 1000)).toBe(false);
      expect(shouldCropRefine(boxMesh(0.4, 0.4, 0.4, 0.4), 1000, 1000)).toBe(false);
      expect(shouldCropRefine(boxMesh(0.2, 0.2, 0.4, 0.4), 0, 1000)).toBe(false);
      expect(shouldCropRefine(boxMesh(0.2, 0.2, 0.4, 0.4), 1000, Number.NaN)).toBe(false);
    });
  });

  describe("computeFaceCropBox", () => {
    it("centers and pads symmetrically inside image bounds", () => {
      const crop = computeFaceCropBox(boxMesh(0.4, 0.4, 0.6, 0.6), 1000, 1000);
      expect(crop).toEqual({
        sx: 330,
        sy: 330,
        sw: 340,
        sh: 340,
        normX: 0.33,
        normY: 0.33,
        normW: 0.34,
        normH: 0.34,
      });
    });

    it("clamps strictly inside [0, width] x [0, height] near image edges", () => {
      const topLeft = computeFaceCropBox(boxMesh(0.01, 0.02, 0.21, 0.22), 1000, 800);
      expect(topLeft).not.toBeNull();
      expect(topLeft!.sx).toBe(0);
      expect(topLeft!.sy).toBe(0);
      expect(topLeft!.sx + topLeft!.sw).toBeLessThanOrEqual(1000);
      expect(topLeft!.sy + topLeft!.sh).toBeLessThanOrEqual(800);
      expect(topLeft!.normX).toBe(0);
      expect(topLeft!.normY).toBe(0);

      const bottomRight = computeFaceCropBox(boxMesh(0.85, 0.82, 0.99, 0.98), 1000, 800);
      expect(bottomRight).not.toBeNull();
      expect(bottomRight!.sx).toBeGreaterThan(0);
      expect(bottomRight!.sy).toBeGreaterThan(0);
      expect(bottomRight!.sx + bottomRight!.sw).toBe(1000);
      expect(bottomRight!.sy + bottomRight!.sh).toBe(800);
      expect(bottomRight!.normX + bottomRight!.normW).toBeCloseTo(1, 10);
      expect(bottomRight!.normY + bottomRight!.normH).toBeCloseTo(1, 10);
    });

    it("enforces minimum integer crop edge >= 16 and returns null for degenerate inputs", () => {
      const tiny = computeFaceCropBox(boxMesh(0.5, 0.5, 0.502, 0.502), 1000, 1000);
      expect(tiny).not.toBeNull();
      expect(Number.isInteger(tiny!.sx)).toBe(true);
      expect(Number.isInteger(tiny!.sy)).toBe(true);
      expect(tiny!.sw).toBeGreaterThanOrEqual(16);
      expect(tiny!.sh).toBeGreaterThanOrEqual(16);

      expect(computeFaceCropBox([], 1000, 1000)).toBeNull();
      expect(computeFaceCropBox(boxMesh(0.2, 0.2, 0.5, 0.5), 12, 100)).toBeNull();
    });
  });

  describe("unprojectCropMesh", () => {
    it("restores full-image [0, 1] coordinates and z-scale in an exact round-trip", () => {
      const cropBox = computeFaceCropBox(boxMesh(0.25, 0.3, 0.45, 0.55), 1200, 900);
      expect(cropBox).not.toBeNull();

      const fullOriginals = [
        { x: 0.28, y: 0.33, z: -0.025 },
        { x: 0.35, y: 0.42, z: -0.05 },
        { x: 0.44, y: 0.52, z: 0.012 },
      ];
      const cropNormalized = fullOriginals.map((v) => ({
        x: (v.x - cropBox!.normX) / cropBox!.normW,
        y: (v.y - cropBox!.normY) / cropBox!.normH,
        z: v.z / cropBox!.normW,
      }));

      const restored = unprojectCropMesh(cropNormalized, cropBox!);
      expect(restored).toHaveLength(fullOriginals.length);
      for (let i = 0; i < fullOriginals.length; i += 1) {
        expect(restored[i].x).toBeCloseTo(fullOriginals[i].x, 12);
        expect(restored[i].y).toBeCloseTo(fullOriginals[i].y, 12);
        expect(restored[i].z).toBeCloseTo(fullOriginals[i].z, 12);
      }
    });
  });

  describe("MIRROR_LANDMARK_SWAP and fuseMirroredPoints", () => {
    it("pairs every bilateral landmark symmetrically and keeps midline landmarks invariant", () => {
      const bilateralDefs = LANDMARK_CATALOG.filter((def) => def.mirrorOf);
      const midlineDefs = LANDMARK_CATALOG.filter((def) => def.side === "midline");

      expect(bilateralDefs.length).toBeGreaterThanOrEqual(20);
      for (const def of bilateralDefs) {
        expect(MIRROR_LANDMARK_SWAP[def.id]).toBe(def.mirrorOf);
        expect(MIRROR_LANDMARK_SWAP[def.mirrorOf!]).toBe(def.id);
      }
      for (const def of midlineDefs) {
        expect(MIRROR_LANDMARK_SWAP[def.id]).toBeUndefined();
        expect(MIRROR_LANDMARK_SWAP[def.id] ?? def.id).toBe(def.id);
      }
    });

    it("unmirrors, swaps left/right IDs, averages symmetric points, and guards outliers", () => {
      const width = 1000;
      const primary: Record<string, LandmarkPoint> = {
        "pupil.l": pt(610, 400, -0.02),
        "pupil.r": pt(390, 400, -0.02),
        pronasale: pt(502, 550, -0.06),
        "gonion.l": pt(680, 720, 0.03),
      };
      // Mirrored image flips x -> 1000 - x and swaps .l <-> .r; inject small jitter on pupils/nose and a huge outlier on gonion.r->l.
      const mirrored: Record<string, LandmarkPoint> = {
        "pupil.r": pt(394, 402, -0.024), // unmirrored x = 606 -> avg(610, 606) = 608, y = 401, z = -0.022
        "pupil.l": pt(606, 398, -0.016), // unmirrored x = 394 -> avg(390, 394) = 392, y = 399, z = -0.018
        pronasale: pt(502, 552, -0.056), // unmirrored x = 498 -> avg(502, 498) = 500, y = 551, z = -0.058
        "gonion.r": pt(100, 720, 0.09), // unmirrored x = 900 -> shift 220 > 80 (0.08 * 1000) -> fallback to primary
      };

      const fused = fuseMirroredPoints(primary, mirrored, width);
      expect(fused["pupil.l"]).toMatchObject({ x: 608, y: 401, source: "detected" });
      expect(fused["pupil.l"].z!).toBeCloseTo(-0.022, 10);
      expect(fused["pupil.r"]).toMatchObject({ x: 392, y: 399, source: "detected" });
      expect(fused["pupil.r"].z!).toBeCloseTo(-0.018, 10);
      expect(fused.pronasale).toMatchObject({ x: 500, y: 551, source: "detected" });
      expect(fused.pronasale.z!).toBeCloseTo(-0.058, 10);
      expect(fused["gonion.l"]).toEqual(primary["gonion.l"]);
      // Must not mutate primary inputs.
      expect(primary["pupil.l"].x).toBe(610);
    });
  });

  describe("retargetDetectionRole", () => {
    const makeDetection = (
      points: DetectionResult["points"],
      warnings: string[] = ["Initial warning"],
      hasIris?: boolean,
    ): DetectionResult => ({
      points,
      pose: { yaw: 2, pitch: 0, roll: 0 },
      runtimeMs: 42,
      modelUrl: "/models/face_landmarker.task",
      delegate: "CPU",
      requestedDelegate: "CPU",
      warnings,
      ...(hasIris !== undefined ? { hasIris } : {}),
      diagnostics: {
        stage: "infer",
        modelUrl: "/models/face_landmarker.task",
        delegate: "CPU",
        wasmBase: "/mediapipe/wasm",
        input: { width: 1000, height: 1000 },
        environment: {
          userAgent: "test",
          secureContext: true,
          crossOriginIsolated: false,
          webAssembly: true,
          simd: true,
          webgl2: false,
          hardwareConcurrency: 4,
          deviceMemory: 8,
        },
      },
    });

    it("adjusts confidences for side, threeQuarter, and front views without mutating inputs", () => {
      const original = makeDetection({
        trichion: pt(500, 120, -0.01, 0.7),
        nasion: pt(500, 350, -0.02, 0.92),
        "pupil.l": pt(610, 400, -0.02, 0.92),
        "endocanthion.l": pt(560, 400, -0.02, 0.92),
        "brow.medial.l": pt(555, 340, -0.02, 0.92),
        "tragion.l": pt(820, 460, 0.08, 0.92),
        "gonion.l": pt(740, 720, 0.04, 0.92),
        cervicale: { x: 690, y: 840, confidence: 1, source: "manual" },
      });
      const snapshot = structuredClone(original);

      const side = retargetDetectionRole(original, "side");
      expect(side.points["pupil.l"].confidence).toBe(0.45);
      expect(side.points["endocanthion.l"].confidence).toBe(0.45);
      expect(side.points["brow.medial.l"].confidence).toBe(0.45);
      expect(side.points["tragion.l"].confidence).toBe(0.6);
      expect(side.points.trichion.confidence).toBe(0.7);
      expect(side.points.nasion.confidence).toBe(0.92);
      expect(side.points["gonion.l"].confidence).toBe(0.92);
      expect(side.points.cervicale.confidence).toBe(1);

      const threeQuarter = retargetDetectionRole(side, "threeQuarter");
      expect(threeQuarter.points["pupil.l"].confidence).toBeCloseTo(0.92 * 0.95, 12);
      expect(threeQuarter.points["brow.medial.l"].confidence).toBeCloseTo(0.92 * 0.95, 12);
      expect(threeQuarter.points["tragion.l"].confidence).toBeCloseTo(0.92 * 0.95, 12);
      expect(threeQuarter.points.nasion.confidence).toBeCloseTo(0.92 * 0.95, 12);
      expect(threeQuarter.points.trichion.confidence).toBe(0.7);

      const frontFromSide = retargetDetectionRole(side, "front");
      expect(frontFromSide.points["pupil.l"].confidence).toBe(0.92);
      expect(frontFromSide.points["brow.medial.l"].confidence).toBe(0.92);
      expect(frontFromSide.points["tragion.l"].confidence).toBe(0.92);
      expect(frontFromSide.points.trichion.confidence).toBe(0.7);

      // Must not mutate input points or warnings arrays.
      expect(original).toEqual(snapshot);
      expect(side.points).not.toBe(original.points);
      expect(side.warnings).not.toBe(original.warnings);
      expect(threeQuarter.points).not.toBe(side.points);
    });

    it("preserves estimated iris-less pupils (0.55) across non-side role retargets and matches mapMeshToLandmarks", () => {
      const noIrisSynthetic = makeDetection(
        {
          "pupil.l": { x: 610, y: 400, confidence: 0.55, source: "detected" },
          nasion: pt(500, 350, -0.02, 0.92),
        },
        [],
      );
      const tq = retargetDetectionRole(noIrisSynthetic, "threeQuarter");
      expect(tq.points["pupil.l"].confidence).toBe(0.55);
      expect(tq.points.nasion.confidence).toBeCloseTo(0.92 * 0.95, 12);

      // Iris-less detection cycled front -> side -> front restores 0.55 rather than inflating to 0.92.
      const noIrisTracked = makeDetection(
        {
          "pupil.l": { x: 610, y: 400, confidence: 0.55, source: "detected" },
        },
        ["Iris landmarks unavailable — pupil centres were estimated from the canthal midpoint."],
        false,
      );
      const side = retargetDetectionRole(noIrisTracked, "side");
      expect(side.points["pupil.l"].confidence).toBe(0.45);
      const backToFront = retargetDetectionRole(side, "front");
      expect(backToFront.points["pupil.l"].confidence).toBe(0.55);

      // Full parity with mapMeshToLandmarks across all three views on a 478-vertex mesh.
      const mesh = buildSymmetricMesh(0.2, 0.2, 0.8, 0.8);
      const baseFront = makeDetection(mapMeshToLandmarks(mesh, 1000, 1000, "front").points, [], true);
      for (const view of ["front", "threeQuarter", "side"] as const) {
        const expected = mapMeshToLandmarks(mesh, 1000, 1000, view).points;
        const retargeted = retargetDetectionRole(baseFront, view).points;
        for (const [id, point] of Object.entries(expected)) {
          expect(retargeted[id].confidence).toBeCloseTo(point.confidence, 12);
        }
      }
    });
  });
});

describe("detectLandmarks Pass 2 crop-refine and Pass 3 mirror TTA", () => {
  const createCanvasMock = (options: { supportTransform?: boolean } = {}) => {
    const drawCalls: unknown[][] = [];
    const transformCalls: string[] = [];
    const created: { width: number; height: number }[] = [];
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            imageSmoothingQuality: "low",
            drawImage: (...args: unknown[]) => {
              drawCalls.push(args);
            },
            ...(options.supportTransform
              ? {
                  translate: (x: number, y: number) => {
                    transformCalls.push(`translate(${x},${y})`);
                  },
                  scale: (x: number, y: number) => {
                    transformCalls.push(`scale(${x},${y})`);
                  },
                }
              : {}),
          }),
        };
        created.push(canvas);
        return canvas;
      },
    });
    return { drawCalls, transformCalls, created };
  };

  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => "application/octet-stream" } })),
    );
  });

  afterEach(async () => {
    await resetLandmarker();
    clearDetectionCaches();
    runtime.create.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("runs crop-refine + mirror TTA for a small frontal face and preserves DEFAULT_DELEGATE", async () => {
    expect(DEFAULT_DELEGATE).toBe("CPU");
    const { drawCalls, transformCalls } = createCanvasMock({ supportTransform: true });

    // Full 2000x2000 photo with a small face at [0.4, 0.6] x [0.4, 0.6] (prepared 205x205 < 520, area 0.04 < 0.35).
    const pass1Mesh = buildSymmetricMesh(0.4, 0.4, 0.6, 0.6);
    // Inside crop [0.33, 0.67] x [0.33, 0.67], face spans [0.2059..0.7941], nudge pupil.l slightly right in primary and left in mirror.
    const cropMin = (0.4 - 0.33) / 0.34;
    const cropMax = (0.6 - 0.33) / 0.34;
    const pass2CropMesh = buildSymmetricMesh(cropMin, cropMin, cropMax, cropMax);
    pass2CropMesh[473] = { ...pass2CropMesh[473], x: pass2CropMesh[473].x + 0.01 }; // +0.0034 full-image shift (+6.8 px)

    const pass3MirrorMesh = buildSymmetricMesh(cropMin, cropMin, cropMax, cropMax);
    // On flipped crop, subject's actual left pupil is at vertex 468 (viewer's left); bias it symmetrically so mirror average cancels!
    pass3MirrorMesh[468] = { ...pass3MirrorMesh[468], x: pass3MirrorMesh[468].x + 0.01 };

    let call = 0;
    runtime.create.mockImplementation(async () => ({
      detect: () => {
        call += 1;
        if (call === 1)
          return {
            faceLandmarks: [pass1Mesh],
            facialTransformationMatrixes: [{ data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }],
          };
        if (call === 2) return { faceLandmarks: [pass2CropMesh] };
        return { faceLandmarks: [pass3MirrorMesh] };
      },
      close: vi.fn(),
    }));

    const result = await detectLandmarks({ width: 2000, height: 2000 } as ImageBitmap, "front");
    expect(call).toBe(3);
    expect(drawCalls.some((args) => args.length === 9)).toBe(true);
    expect(transformCalls).toContain("scale(-1,1)");
    expect(result.mesh3d).toHaveLength(468);
    // Pass 2 shifted pupil.l by +0.0034*2000 = +6.8 px, Pass 3 flipped shifted opposite by -6.8 px -> fused cancels back!
    const expectedSymmetricPupilLX = 2000 * (0.5 + 0.2 * 0.2);
    expect(result.points["pupil.l"].x).toBeCloseTo(expectedSymmetricPupilLX, 1);
  });

  it("skips mirror TTA on non-frontal views or large yaw and falls back safely if Pass 2/3 throw", async () => {
    createCanvasMock({ supportTransform: true });
    const pass1Mesh = buildSymmetricMesh(0.4, 0.4, 0.6, 0.6);

    let call = 0;
    runtime.create.mockImplementation(async () => ({
      detect: () => {
        call += 1;
        if (call === 1)
          return {
            faceLandmarks: [pass1Mesh],
            facialTransformationMatrixes: [{ data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }],
          };
        throw new Error("simulated refine failure");
      },
      close: vi.fn(),
    }));

    const result = await detectLandmarks({ width: 1000, height: 1000 } as ImageBitmap, "front");
    expect(call).toBe(3); // Pass 2 threw, Pass 3 threw, Pass 1 result still returned cleanly
    expect(result.points.nasion.x).toBeCloseTo(500, 6);
    expect(result.mesh3d).toHaveLength(468);

    // Side view skips Pass 3 even when Pass 2 runs.
    call = 0;
    await detectLandmarks({ width: 1000, height: 1000 } as ImageBitmap, "side");
    expect(call).toBe(2);

    // Frontal view with |yaw| > 18 deg skips Pass 3.
    const rad = (25 * Math.PI) / 180;
    const yaw25Matrix = [
      Math.cos(rad),
      0,
      -Math.sin(rad),
      0,
      0,
      1,
      0,
      0,
      Math.sin(rad),
      0,
      Math.cos(rad),
      0,
      0,
      0,
      0,
      1,
    ];
    call = 0;
    runtime.create.mockImplementation(async () => ({
      detect: () => {
        call += 1;
        return {
          faceLandmarks: [buildSymmetricMesh(0.15, 0.15, 0.85, 0.85)], // close-up -> skips Pass 2
          facialTransformationMatrixes: [{ data: yaw25Matrix }],
        };
      },
      close: vi.fn(),
    }));
    await resetLandmarker();
    const turned = await detectLandmarks({ width: 1000, height: 1000 } as ImageBitmap, "front");
    expect(call).toBe(1);
    expect(turned.pose?.yaw).toBeCloseTo(25, 4);
  });

  it("skips mirror TTA when facialTransformationMatrixes is absent even when pupil landmarks exist", async () => {
    const { transformCalls } = createCanvasMock({ supportTransform: true });

    // Close-up frontal mesh without transformation matrix: pupil landmarks produce pose.yaw === 0 via roll fallback,
    // which must NOT trigger Pass 3 TTA without a real measured matrix yaw.
    let call = 0;
    runtime.create.mockImplementation(async () => ({
      detect: () => {
        call += 1;
        return { faceLandmarks: [buildSymmetricMesh(0.15, 0.15, 0.85, 0.85)] };
      },
      close: vi.fn(),
    }));

    const closeUp = await detectLandmarks({ width: 1000, height: 1000 } as ImageBitmap, "front");
    expect(call).toBe(1);
    expect(transformCalls).toEqual([]);
    expect(closeUp.points["pupil.l"]).toBeDefined();
    expect(closeUp.points["pupil.r"]).toBeDefined();
    expect(closeUp.pose?.yaw).toBe(0);

    // Small face (Pass 2 crop-refine runs) with no transformation matrix in either Pass 1 or Pass 2 also skips Pass 3.
    const pass1Small = buildSymmetricMesh(0.4, 0.4, 0.6, 0.6);
    const cropMin = (0.4 - 0.33) / 0.34;
    const cropMax = (0.6 - 0.33) / 0.34;
    const pass2Crop = buildSymmetricMesh(cropMin, cropMin, cropMax, cropMax);
    call = 0;
    runtime.create.mockImplementation(async () => ({
      detect: () => {
        call += 1;
        return { faceLandmarks: [call === 1 ? pass1Small : pass2Crop] };
      },
      close: vi.fn(),
    }));
    await resetLandmarker();
    const cropped = await detectLandmarks({ width: 1000, height: 1000 } as ImageBitmap, "front");
    expect(call).toBe(2);
    expect(transformCalls).not.toContain("scale(-1,1)");
    expect(cropped.points["pupil.l"]).toBeDefined();
    expect(cropped.pose?.yaw).toBe(0);
  });
});
