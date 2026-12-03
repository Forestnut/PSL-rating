import { describe, expect, it } from "vitest";
import { CORRECTED_CONFIDENCE_FLOOR, afterCorrection } from "../src/landmarks/correction";

describe("D5: what correcting a landmark does to its confidence", () => {
  it("a detected point becomes adjusted and weighs at least 0.92", () => {
    expect(afterCorrection({ source: "detected", confidence: 0.45 })).toEqual({ source: "adjusted", confidence: 0.92 });
    expect(afterCorrection({ source: "detected", confidence: 0.7 })).toEqual({ source: "adjusted", confidence: 0.92 });
    expect(CORRECTED_CONFIDENCE_FLOOR).toBe(0.92);
  });

  it("never lowers a confidence", () => {
    expect(afterCorrection({ source: "detected", confidence: 0.97 })).toEqual({ source: "adjusted", confidence: 0.97 });
  });

  it("leaves a point that was not detected as it was", () => {
    for (const source of ["manual", "custom", "adjusted"] as const) {
      expect(afterCorrection({ source, confidence: 0.6 })).toEqual({ source, confidence: 0.6 });
    }
  });
});
