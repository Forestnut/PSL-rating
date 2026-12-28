import { describe, expect, it } from "vitest";
import {
  clampMonotonicTimestamp,
  classifyHeadPoseAngle,
  createVideoLandmarkerSession,
  extractVideoFrameResult,
} from "../src/lib/videoDetection";

const makeSyntheticMesh = (count = 478) =>
  Array.from({ length: count }, (_, i) => ({
    x: 0.35 + (i % 20) * 0.015,
    y: 0.2 + Math.floor(i / 20) * 0.025,
    z: -0.02,
  }));

describe("videoDetection", () => {
  it("classifies head poses into front, 3/4, side, and offAxis buckets", () => {
    expect(classifyHeadPoseAngle({ yaw: 2, pitch: -3, roll: 1 }).bucket).toBe("front");
    expect(classifyHeadPoseAngle({ yaw: 34, pitch: 2, roll: 0 }).bucket).toBe("threeQuarterRight");
    expect(classifyHeadPoseAngle({ yaw: -32, pitch: 0, roll: 0 }).bucket).toBe("threeQuarterLeft");
    expect(classifyHeadPoseAngle({ yaw: 72, pitch: 0, roll: 0 }).bucket).toBe("sideRight");
    expect(classifyHeadPoseAngle({ yaw: -70, pitch: 0, roll: 0 }).bucket).toBe("sideLeft");
    expect(classifyHeadPoseAngle({ yaw: 18, pitch: 25, roll: 0 }).bucket).toBe("offAxis");
  });

  it("flags non-neutral blink, open-mouth, and smile blendshapes", () => {
    const assessment = classifyHeadPoseAngle(
      { yaw: 0, pitch: 0, roll: 0 },
      { eyeBlinkLeft: 0.8, jawOpen: 0.4, mouthSmileRight: 0.6 },
    );
    expect(assessment.neutralExpression).toBe(false);
    expect(assessment.expressionIssues).toEqual(["blink", "mouth-open", "smiling"]);
  });

  it("enforces strictly monotonic integer timestamps for detectForVideo", () => {
    expect(clampMonotonicTimestamp(100.7, -1)).toBe(100);
    expect(clampMonotonicTimestamp(100, 100)).toBe(101);
    expect(clampMonotonicTimestamp(50, 250)).toBe(251);
    expect(clampMonotonicTimestamp(Number.NaN, 12)).toBe(13);
  });

  it("extracts mapped landmarks, quantized 3D mesh, blendshapes, and face box from raw output", () => {
    const result = extractVideoFrameResult(
      {
        faceLandmarks: [makeSyntheticMesh(478)],
        faceBlendshapes: [{ categories: [{ categoryName: "eyeBlinkLeft", score: 0.04 }] }],
      },
      640,
      480,
      "front",
      123,
    );
    expect(result).not.toBeNull();
    expect(result!.hasIris).toBe(true);
    expect(result!.mesh3d?.length).toBe(468);
    expect(result!.blendshapes?.eyeBlinkLeft).toBeCloseTo(0.04, 5);
    expect(result!.faceBox.area).toBeGreaterThan(0);
    expect(extractVideoFrameResult({ faceLandmarks: [] }, 640, 480, "front", 124)).toBeNull();
  });

  it("selects the larger central face when a smaller bystander appears in frame", () => {
    const bystanderMesh = Array.from({ length: 478 }, (_, i) => ({
      x: 0.04 + (i % 20) * 0.004,
      y: 0.05 + Math.floor(i / 20) * 0.004,
      z: 0.1,
    }));
    const subjectMesh = makeSyntheticMesh(478);
    const result = extractVideoFrameResult(
      {
        faceLandmarks: [bystanderMesh, subjectMesh],
        faceBlendshapes: [
          { categories: [{ categoryName: "eyeBlinkLeft", score: 0.99 }] },
          { categories: [{ categoryName: "eyeBlinkLeft", score: 0.02 }] },
        ],
      },
      640,
      480,
      "front",
      200,
    );
    expect(result).not.toBeNull();
    expect(result!.faceCount).toBe(2);
    expect(result!.blendshapes?.eyeBlinkLeft).toBeCloseTo(0.02, 5);
  });

  it("rejects browser-only video session creation cleanly outside a DOM environment", async () => {
    await expect(createVideoLandmarkerSession()).rejects.toThrow(/browser environment/i);
  });
});
