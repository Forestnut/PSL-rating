import { describe, expect, it } from "vitest";
import { computeVisualCues, VISUAL_CUES_DISCLAIMER, type RoiLabSamples } from "../src/analysis/visualCues";

const baseSamples: RoiLabSamples = {
  cheekLeft: Array.from({ length: 16 }, (_, i) => ({ L: 62 + i * 0.02, a: 12, b: 18 })),
  cheekRight: Array.from({ length: 16 }, (_, i) => ({ L: 62 + i * 0.02, a: 12, b: 18 })),
  forehead: Array.from({ length: 16 }, (_, i) => ({ L: 64 + i * 0.02, a: 12, b: 18 })),
  underEye: Array.from({ length: 12 }, () => ({ L: 56, a: 12, b: 18 })),
  lips: Array.from({ length: 12 }, () => ({ L: 48, a: 24, b: 12 })),
  eyes: Array.from({ length: 12 }, () => ({ L: 30, a: 2, b: 4 })),
  hair: Array.from({ length: 12 }, () => ({ L: 20, a: 8, b: 10 })),
  skinTexture: Array.from({ length: 24 }, (_, i) => (i % 2 ? 0.5 : -0.5)),
};

describe("computeVisualCues", () => {
  it("returns deterministic bounded cues with raw physical values and heuristic metadata", () => {
    const report = computeVisualCues(baseSamples);
    expect(report.disclaimer).toBe(VISUAL_CUES_DISCLAIMER);
    expect(report.lighting).toMatchObject({
      cheekAsymmetryDeltaE: 0,
      cheekAsymmetryDeltaL: 0,
      reliabilityFactor: 1,
      warning: "none",
    });

    expect(report.skinUniformity.rawUnit).toBe("deltaE76");
    expect(report.skinUniformity.value).toBeGreaterThan(90);
    expect(report.skinClarity).toMatchObject({ rawUnit: "labLaplacian", rawValue: 0.5, value: 96 });
    expect(report.underEyeContrast.rawUnit).toBe("deltaL");
    expect(report.underEyeContrast.rawValue).toBeCloseTo(6.15, 2);
    expect(report.facialContrast.rawUnit).toBe("deltaE76");
    expect(report.hairContrast.rawUnit).toBe("deltaE76");
    expect(report.hairContrast.confidence).toBeLessThanOrEqual(0.7);

    for (const cue of [
      report.skinUniformity,
      report.skinClarity,
      report.underEyeContrast,
      report.facialContrast,
      report.hairContrast,
    ]) {
      expect(cue.value).toBeGreaterThanOrEqual(0);
      expect(cue.value).toBeLessThanOrEqual(100);
      expect(cue.confidence).toBeGreaterThan(0);
      expect(cue.confidence).toBeLessThanOrEqual(1);
      expect(cue.rawValue).not.toBeNull();
      expect(cue.evidence).toBe("heuristic");
      expect(cue.lightingSensitive).toBe(true);
    }

    expect(computeVisualCues(baseSamples)).toEqual(report);
  });

  it("lowers skin uniformity for within-region blotchiness even when region means match", () => {
    const smooth = computeVisualCues({
      cheek: Array.from({ length: 16 }, () => ({ L: 62, a: 12, b: 18 })),
      forehead: Array.from({ length: 16 }, () => ({ L: 62, a: 12, b: 18 })),
    });
    const blotchy = computeVisualCues({
      cheek: Array.from({ length: 16 }, (_, i) => ({
        L: i % 2 === 0 ? 52 : 72,
        a: i % 2 === 0 ? 18 : 6,
        b: 18,
      })),
      forehead: Array.from({ length: 16 }, () => ({ L: 62, a: 12, b: 18 })),
    });
    expect(smooth.skinUniformity.value).toBe(100);
    expect(blotchy.skinUniformity.rawValue!).toBeCloseTo(0.65 * (Math.hypot(10, 6) / 2), 5);
    expect(blotchy.skinUniformity.value!).toBeLessThan(smooth.skinUniformity.value! - 15);
  });

  it("flags strong left-right cheek lighting asymmetry and discounts confidence without inflating within-cheek variance", () => {
    const asymmetric = computeVisualCues({
      ...baseSamples,
      cheekLeft: Array.from({ length: 16 }, () => ({ L: 72, a: 12, b: 18 })),
      cheekRight: Array.from({ length: 16 }, () => ({ L: 54, a: 12, b: 18 })),
    });
    const symmetric = computeVisualCues({
      ...baseSamples,
      cheekLeft: Array.from({ length: 16 }, () => ({ L: 63, a: 12, b: 18 })),
      cheekRight: Array.from({ length: 16 }, () => ({ L: 63, a: 12, b: 18 })),
    });
    expect(asymmetric.lighting.cheekAsymmetryDeltaE).toBeCloseTo(18, 5);
    expect(asymmetric.lighting.cheekAsymmetryDeltaL).toBeCloseTo(18, 5);
    expect(asymmetric.lighting.warning).toBe("strong-asymmetry");
    expect(asymmetric.lighting.reliabilityFactor).toBeLessThan(1);
    expect(asymmetric.skinUniformity.value).toBeCloseTo(symmetric.skinUniformity.value!, 5);
    expect(asymmetric.skinUniformity.confidence).toBeLessThan(symmetric.skinUniformity.confidence);
    expect(asymmetric.undertone.confidence).toBeLessThan(symmetric.undertone.confidence);
  });

  it("keeps signed luminance drop for under-eye contrast so brighter glare/concealer stays near zero", () => {
    const darkCircle = computeVisualCues({
      cheek: Array.from({ length: 12 }, () => ({ L: 64, a: 12, b: 18 })),
      underEye: Array.from({ length: 12 }, () => ({ L: 54, a: 14, b: 12 })),
    });
    const brightGlare = computeVisualCues({
      cheek: Array.from({ length: 12 }, () => ({ L: 64, a: 12, b: 18 })),
      underEye: Array.from({ length: 12 }, () => ({ L: 74, a: 12, b: 18 })),
    });
    expect(darkCircle.underEyeContrast.rawValue).toBeCloseTo(10, 5);
    expect(darkCircle.underEyeContrast.value).toBeGreaterThan(50);
    expect(brightGlare.underEyeContrast.rawValue).toBeCloseTo(-10, 5);
    expect(brightGlare.underEyeContrast.value).toBe(0);
  });

  it("classifies cool, olive, warm, and neutral undertones accurately using L*C*h° angles", () => {
    const toneFor = (L: number, a: number, b: number) =>
      computeVisualCues({
        cheek: Array.from({ length: 16 }, () => ({ L, a, b })),
        forehead: Array.from({ length: 8 }, () => ({ L, a, b })),
      }).undertone;

    // Regression test: rosy/cool skin (high a*, low b*) must NOT be classified as olive.
    const cool = toneFor(65, 14, 10);
    expect(cool.label).toBe("cool");
    expect(cool.evidence).toBe("heuristic");
    expect(cool.lightingSensitive).toBe(true);
    expect(cool.skinLab?.chroma).toBeCloseTo(Math.hypot(14, 10), 4);
    expect(cool.skinLab?.hueDeg).toBeCloseTo((Math.atan2(10, 14) * 180) / Math.PI, 4);
    expect(Number.isFinite(cool.skinLab?.itaDeg)).toBe(true);

    expect(toneFor(58, 6.5, 17).label).toBe("olive");
    expect(toneFor(64, 12, 22).label).toBe("warm");
    expect(toneFor(64, 12, 14.5).label).toBe("neutral");
    expect(toneFor(60, 2, 3).label).toBe("neutral");
  });

  it("isolates hairContrast from facialContrast and caps hairContrast confidence", () => {
    const withoutHair = computeVisualCues({ ...baseSamples, hair: [] });
    const extremeHair = computeVisualCues({
      ...baseSamples,
      hair: Array.from({ length: 24 }, () => ({ L: 5, a: 0, b: 0 })),
    });
    expect(extremeHair.facialContrast).toEqual(withoutHair.facialContrast);
    expect(withoutHair.hairContrast.value).toBeNull();
    expect(withoutHair.hairContrast.confidence).toBe(0);
    expect(extremeHair.hairContrast.value).toBeGreaterThan(50);
    expect(extremeHair.hairContrast.confidence).toBeLessThanOrEqual(0.7);
  });

  it("does not alter measured pixel cues for the optional sex argument", () => {
    expect(computeVisualCues(baseSamples, "male")).toEqual(computeVisualCues(baseSamples, "female"));
  });

  it("reports unavailable cues when ROI samples are missing, NaN, or out of Lab bounds", () => {
    const report = computeVisualCues({
      cheek: [
        { L: Number.NaN, a: 0, b: 0 },
        { L: 120, a: 0, b: 0 },
        { L: 50, a: -150, b: 0 },
      ],
      skinTexture: [Number.NaN, Number.POSITIVE_INFINITY],
    });
    expect(report.skinUniformity).toMatchObject({ value: null, rawValue: null, confidence: 0, sampleCount: 0 });
    expect(report.skinClarity).toMatchObject({ value: null, rawValue: null, confidence: 0, sampleCount: 0 });
    expect(report.underEyeContrast).toMatchObject({ value: null, rawValue: null, confidence: 0 });
    expect(report.facialContrast).toMatchObject({ value: null, rawValue: null, confidence: 0 });
    expect(report.hairContrast).toMatchObject({ value: null, rawValue: null, confidence: 0 });
    expect(report.undertone).toMatchObject({ label: "unknown", confidence: 0, skinLab: null });
  });
});
