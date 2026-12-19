import { describe, expect, it } from "vitest";
import { computeVisualCues, type RoiLabSamples } from "../src/analysis/visualCues";

const samples: RoiLabSamples = {
  cheek: Array.from({ length: 16 }, (_, i) => ({ L: 62 + i * 0.02, a: 12, b: 18 })),
  forehead: Array.from({ length: 16 }, (_, i) => ({ L: 64 + i * 0.02, a: 12, b: 18 })),
  underEye: Array.from({ length: 12 }, () => ({ L: 56, a: 12, b: 18 })),
  lips: Array.from({ length: 12 }, () => ({ L: 48, a: 24, b: 12 })),
  eyes: Array.from({ length: 12 }, () => ({ L: 30, a: 2, b: 4 })),
  hair: Array.from({ length: 12 }, () => ({ L: 20, a: 8, b: 10 })),
  skinTexture: Array.from({ length: 16 }, (_, i) => (i % 2 ? 1 : -1)),
};

describe("computeVisualCues", () => {
  it("returns deterministic bounded cues with enough regional samples", () => {
    const report = computeVisualCues(samples);
    expect(report.skinUniformity.value).toBeGreaterThan(90);
    expect(report.skinClarity.value).toBe(96);
    expect(report.underEyeContrast.value).toBeGreaterThan(20);
    expect(report.facialContrast.value).toBeGreaterThan(0);
    for (const cue of [report.skinUniformity, report.skinClarity, report.underEyeContrast, report.facialContrast]) {
      expect(cue.value).toBeGreaterThanOrEqual(0);
      expect(cue.value).toBeLessThanOrEqual(100);
      expect(cue.confidence).toBeGreaterThan(0);
    }
    expect(computeVisualCues(samples)).toEqual(report);
  });

  it("does not alter measured pixel cues for the optional sex argument", () => {
    expect(computeVisualCues(samples, "male")).toEqual(computeVisualCues(samples, "female"));
  });

  it("reports unavailable cues when their ROI samples are missing or invalid", () => {
    const report = computeVisualCues({ cheek: [{ L: Number.NaN, a: 0, b: 0 }], skinTexture: [Number.NaN] });
    expect(report.skinUniformity).toMatchObject({ value: null, confidence: 0, sampleCount: 0 });
    expect(report.skinClarity).toMatchObject({ value: null, confidence: 0, sampleCount: 0 });
    expect(report.underEyeContrast.value).toBeNull();
    expect(report.facialContrast.value).toBeNull();
    expect(report.undertone).toMatchObject({ label: "unknown", confidence: 0 });
  });
});
