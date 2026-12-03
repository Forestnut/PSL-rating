import { describe, expect, it } from "vitest";
import {
  ROLE_ORDER,
  analysePixels,
  assignRole,
  composeQuality,
  contrastScore,
  exposureScore,
  faceCoverage,
  resolutionScore,
  rollFromLandmarks,
  sharpnessScore,
  suggestView,
  yawFromLandmarks,
} from "../src/analysis/quality";
import { frontSet } from "../testing/fixtures";

const solid = (value: number, width = 200, height = 200): Uint8ClampedArray => {
  const buffer = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buffer[i * 4] = value;
    buffer[i * 4 + 1] = value;
    buffer[i * 4 + 2] = value;
    buffer[i * 4 + 3] = 255;
  }
  return buffer;
};

const checker = (width = 200, height = 200): Uint8ClampedArray => {
  const buffer = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = (x + y) % 2 === 0 ? 0 : 255;
      buffer[i] = v;
      buffer[i + 1] = v;
      buffer[i + 2] = v;
      buffer[i + 3] = 255;
    }
  }
  return buffer;
};

describe("pixel statistics", () => {
  it("measures a flat image as having no detail", () => {
    const stats = analysePixels(solid(128), 200, 200);
    expect(stats.laplacianVariance).toBeLessThan(0.01);
    expect(stats.meanLuma).toBeCloseTo(128, 1);
    expect(sharpnessScore(stats.laplacianVariance)).toBeLessThan(20);
  });

  it("measures a detailed image as sharp", () => {
    const stats = analysePixels(checker(), 200, 200);
    expect(stats.laplacianVariance).toBeGreaterThan(1000);
    expect(sharpnessScore(stats.laplacianVariance)).toBeGreaterThan(80);
  });

  it("detects clipping", () => {
    const stats = analysePixels(solid(255), 50, 50);
    expect(stats.clippedHighlights).toBeCloseTo(1, 2);
  });

  it("scores exposure around a mid-tone", () => {
    expect(exposureScore(128, 0, 0)).toBe(100);
    expect(exposureScore(20, 0, 0)).toBeLessThan(60);
    expect(exposureScore(128, 0.1, 0)).toBeLessThan(100);
  });

  it("scores contrast", () => {
    expect(contrastScore(55)).toBe(100);
    expect(contrastScore(5)).toBeLessThan(40);
  });

  it("scores resolution", () => {
    expect(resolutionScore(2000, 3000)).toBe(100);
    expect(resolutionScore(400, 500)).toBeLessThan(40);
  });
});

describe("geometric quality checks", () => {
  it("computes face coverage", () => {
    const set = frontSet();
    const coverage = faceCoverage(set.points, 1000, 1200);
    expect(coverage).not.toBeNull();
    expect(coverage!).toBeGreaterThan(0.1);
    expect(coverage!).toBeLessThan(0.9);
  });

  it("reads a level interpupillary line as zero roll", () => {
    expect(rollFromLandmarks(frontSet())).toBeCloseTo(0, 6);
  });

  it("detects roll after rotating a pupil", () => {
    const set = frontSet();
    set.points["pupil.l"] = { ...set.points["pupil.l"], y: set.points["pupil.l"].y - 20 };
    expect(Math.abs(rollFromLandmarks(set)!)).toBeGreaterThan(5);
  });

  it("estimates zero yaw for a symmetric frontal face", () => {
    expect(Math.abs(yawFromLandmarks(frontSet())!)).toBeLessThan(1);
  });

  it("estimates yaw when one eye is foreshortened", () => {
    const set = frontSet();
    set.points["exocanthion.r"] = { ...set.points["exocanthion.r"], x: 400 };
    expect(Math.abs(yawFromLandmarks(set)!)).toBeGreaterThan(5);
  });
});

describe("quality report", () => {
  it("flags roll and low resolution", () => {
    const set = frontSet();
    set.points["pupil.l"] = { ...set.points["pupil.l"], y: set.points["pupil.l"].y - 40 };
    const report = composeQuality({
      stats: analysePixels(solid(128, 400, 400), 400, 400),
      set,
      imageWidth: 400,
      imageHeight: 400,
    });
    const ids = report.issues.map((i) => i.id);
    expect(ids).toContain("roll");
    expect(ids).toContain("resolution");
    expect(ids).toContain("soft");
    expect(report.overall).toBeLessThan(70);
  });

  it("stays informative without pixel statistics", () => {
    const report = composeQuality({ stats: null, set: null, imageWidth: 1200, imageHeight: 1600 });
    expect(report.issues.some((i) => i.id === "no-landmarks")).toBe(true);
    expect(report.faceCoverage).toBeNull();
    expect(report.overall).toBeGreaterThanOrEqual(0);
  });

  it("recommends the view that matches the head rotation", () => {
    const set = frontSet();
    set.points["exocanthion.r"] = { ...set.points["exocanthion.r"], x: 430 };
    const report = composeQuality({
      stats: analysePixels(checker(600, 800), 600, 800),
      set,
      imageWidth: 600,
      imageHeight: 800,
    });
    expect(report.suitability.front).toBeLessThan(100);
  });
});

/**
 * Regression tests for the import page. Without a measured yaw the suitability figures are neutral
 * placeholders (front 55, side 45, three-quarter 60), and ranking them filed every first photograph
 * under "three-quarter": a single frontal image arrived with no front view at all.
 */
describe("view role for an imported image", () => {
  const unmeasured = () => composeQuality({ stats: null, set: null, imageWidth: 1024, imageHeight: 1024 });
  const measured = (yaw: number) =>
    composeQuality({
      stats: null,
      set: null,
      imageWidth: 1024,
      imageHeight: 1024,
      pose: { yaw, pitch: 0, roll: 0 },
      poseSource: "mediapipe",
    });

  it("makes no recommendation when no yaw was measured", () => {
    const report = unmeasured();
    expect(report.raw.yaw).toBeNull();
    // The placeholders still rank three-quarter first; the recommendation must not be read from them.
    expect(report.suitability.threeQuarter).toBeGreaterThan(report.suitability.front);
    expect(suggestView(report)).toBeNull();
    expect(suggestView(undefined)).toBeNull();
  });

  it("recommends from a measured yaw", () => {
    expect(suggestView(measured(0))).toBe("front");
    expect(suggestView(measured(35))).toBe("threeQuarter");
    expect(suggestView(measured(-35))).toBe("threeQuarter");
    expect(suggestView(measured(85))).toBe("side");
  });

  it("files the first unmeasured photograph as the front view", () => {
    expect(assignRole([], suggestView(unmeasured()))).toBe("front");
  });

  it("hands out distinct roles to a multi-file selection", () => {
    const taken: ("front" | "side" | "threeQuarter")[] = [];
    for (let i = 0; i < 3; i++) taken.push(assignRole(taken, null));
    expect(taken).toEqual([...ROLE_ORDER]);
    expect(new Set(taken).size).toBe(3);
  });

  it("uses a measured suggestion only while that role is free", () => {
    expect(assignRole([], "side")).toBe("side");
    expect(assignRole(["side"], "side")).toBe("front");
    expect(assignRole(["front", "side"], "front")).toBe("threeQuarter");
  });

  it("answers front when every role is taken, leaving the conflict visible", () => {
    expect(assignRole(["front", "side", "threeQuarter"], null)).toBe("front");
  });
});
