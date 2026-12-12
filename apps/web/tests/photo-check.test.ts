import { describe, expect, it } from "vitest";
import { classifyFaceCheck, classifyFaceCheckError, faceCheckBlocksConfirm } from "../src/lib/photoCheck";

describe("photoCheck", () => {
  it("treats empty points as no face", () => {
    expect(classifyFaceCheck({ points: {}, faceCount: 0, warnings: ["ignored"] })).toEqual({
      status: "none",
      warnings: [],
    });
  });

  it("reports multiple faces and keeps detection warnings", () => {
    expect(
      classifyFaceCheck({
        points: { "pupil.l": { x: 10, y: 10 } },
        faceCount: 2,
        warnings: ["There are 2 faces in this photo."],
      }),
    ).toEqual({
      status: "multiple",
      warnings: ["There are 2 faces in this photo."],
    });
  });

  it("reports found for a single face and preserves pose/framing warnings", () => {
    expect(
      classifyFaceCheck({
        points: { "pupil.l": { x: 10, y: 10 } },
        faceCount: 1,
        warnings: ["The face is small in this photo."],
      }),
    ).toEqual({
      status: "found",
      warnings: ["The face is small in this photo."],
    });
    expect(classifyFaceCheck({ points: { "pupil.l": { x: 10, y: 10 } } })).toEqual({
      status: "found",
      warnings: [],
    });
  });

  it("classifies no-face errors separately from unavailable detector errors", () => {
    expect(classifyFaceCheckError({ code: "no-face" })).toBe("none");
    expect(classifyFaceCheckError({ code: "wasm-load" })).toBe("unavailable");
    expect(classifyFaceCheckError(new Error("boom"))).toBe("unavailable");
  });

  it("blocks confirmation only when a face is required and missing or multiple", () => {
    expect(faceCheckBlocksConfirm("found", true)).toBe(false);
    expect(faceCheckBlocksConfirm("checking", true)).toBe(false);
    expect(faceCheckBlocksConfirm("unavailable", true)).toBe(false);
    expect(faceCheckBlocksConfirm("none", true)).toBe(true);
    expect(faceCheckBlocksConfirm("multiple", true)).toBe(true);
    expect(faceCheckBlocksConfirm("none", false)).toBe(false);
    expect(faceCheckBlocksConfirm("multiple", false)).toBe(false);
  });
});
