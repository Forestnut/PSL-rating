import { describe, expect, it } from "vitest";
import { comparePhotoConsistency } from "../src/analysis/consistency";
import { emptyAnalysis, type Analysis, type AnalysisImage } from "../src/analysis/types";
import { BUILT_IN_PROFILES, cloneProfile } from "../src/scoring/profiles";
import { frontSet, sideSet } from "../testing/fixtures";

const makeImage = (role: AnalysisImage["role"], width = 1000, height = 1200, rotation = 0): AnalysisImage => ({
  id: `img-${role}`,
  blobId: `blob-${role}`,
  role,
  width,
  height,
  mimeType: "image/jpeg",
  sizeBytes: 2048,
  addedAt: 1_700_000_000_000,
  transform: { rotation },
});

const makeAnalysis = (
  id: string,
  opts: {
    images?: AnalysisImage[];
    front?: ReturnType<typeof frontSet> | null;
    side?: ReturnType<typeof sideSet> | null;
  } = {},
): Analysis => {
  const analysis = emptyAnalysis(id, cloneProfile(BUILT_IN_PROFILES[0]));
  analysis.name = id;
  analysis.images = opts.images ?? [makeImage("front")];
  if (opts.front !== null) {
    analysis.landmarkSets.front = opts.front ?? frontSet();
  }
  if (opts.side) {
    analysis.landmarkSets.side = opts.side;
  }
  return analysis;
};

describe("comparePhotoConsistency", () => {
  it("scores identical analyses with high consistency", () => {
    const left = makeAnalysis("left", {
      images: [makeImage("front", 1000, 1200), makeImage("side", 1000, 1200)],
      front: frontSet(),
      side: sideSet(),
    });
    const right = makeAnalysis("right", {
      images: [makeImage("front", 1000, 1200), makeImage("side", 1000, 1200)],
      front: frontSet(),
      side: sideSet(),
    });

    const report = comparePhotoConsistency(left, right);
    expect(report.score).toBeGreaterThanOrEqual(95);
    expect(report.score).toBe(100);
    expect(report.grade).toBe("high");
    expect(report.comparable).toBe(true);
    expect(report.checks.map((c) => c.status)).toEqual(["pass", "pass", "pass", "pass"]);
    expect(report.checks.find((c) => c.id === "scale")?.deltaText).toBe("0.0%");
    expect(report.checks.find((c) => c.id === "roll")?.deltaText).toBe("0.0°");
    expect(report.checks.find((c) => c.id === "aspect")?.deltaText).toBe("0.0%");
    expect(report.checks.find((c) => c.id === "coverage")?.deltaText).toBe("2/2");
  });

  it("flags zoomed face scale and head roll tilt with warn/fail penalties", () => {
    const left = makeAnalysis("baseline");
    const zoomedTiltedFront = frontSet();
    // Zoom face ~25% wider (pupil span 220 -> 275 on 1000px image => 20% relative difference)
    // and tilt head ~8 deg clockwise.
    zoomedTiltedFront.points["pupil.r"] = { ...zoomedTiltedFront.points["pupil.r"], x: 363, y: 481 };
    zoomedTiltedFront.points["pupil.l"] = { ...zoomedTiltedFront.points["pupil.l"], x: 638, y: 519 };

    const right = makeAnalysis("followup", { front: zoomedTiltedFront });
    const report = comparePhotoConsistency(left, right);

    const scale = report.checks.find((c) => c.id === "scale")!;
    const roll = report.checks.find((c) => c.id === "roll")!;
    expect(scale.status).toBe("fail");
    expect(scale.penalty).toBe(36);
    expect(roll.status).toBe("fail");
    expect(roll.penalty).toBe(28);
    expect(report.score).toBe(36);
    expect(report.grade).toBe("low");
    expect(report.comparable).toBe(true);
  });

  it("applies moderate warnings for 12% scale shift and 4 deg roll", () => {
    const left = makeAnalysis("left");
    const moderateFront = frontSet();
    // Pupil span 220 -> 250 (+12% relative difference: 0.03 / 0.25 = 12%), roll ~4 deg.
    moderateFront.points["pupil.r"] = { ...moderateFront.points["pupil.r"], x: 375, y: 491 };
    moderateFront.points["pupil.l"] = { ...moderateFront.points["pupil.l"], x: 625, y: 509 };

    const right = makeAnalysis("right", { front: moderateFront });
    const report = comparePhotoConsistency(left, right);

    const scale = report.checks.find((c) => c.id === "scale")!;
    const roll = report.checks.find((c) => c.id === "roll")!;
    expect(scale.status).toBe("warn");
    expect(scale.penalty).toBe(18);
    expect(roll.status).toBe("warn");
    expect(roll.penalty).toBe(14);
    expect(report.score).toBe(68);
    expect(report.grade).toBe("moderate");
  });

  it("penalizes view mismatch when side view is missing on one analysis", () => {
    const left = makeAnalysis("with-side", {
      images: [makeImage("front"), makeImage("side")],
      front: frontSet(),
      side: sideSet(),
    });
    const right = makeAnalysis("front-only", {
      images: [makeImage("front")],
      front: frontSet(),
    });

    const report = comparePhotoConsistency(left, right);
    const coverage = report.checks.find((c) => c.id === "coverage")!;
    expect(coverage.status).toBe("warn");
    expect(coverage.penalty).toBe(14);
    expect(coverage.deltaText).toBe("1/2");
    expect(report.score).toBe(86);
    expect(report.grade).toBe("high");
    expect(report.comparable).toBe(true);
  });

  it("marks zero-overlap views as fail and non-comparable", () => {
    const left = makeAnalysis("front-only", {
      images: [makeImage("front")],
      front: frontSet(),
    });
    const right = makeAnalysis("side-only", {
      images: [makeImage("side")],
      front: null,
      side: sideSet(),
    });

    const report = comparePhotoConsistency(left, right);
    const coverage = report.checks.find((c) => c.id === "coverage")!;
    expect(coverage.status).toBe("fail");
    expect(coverage.deltaText).toBe("0/2");
    expect(report.comparable).toBe(false);
    expect(report.grade).toBe("low");
  });

  it("marks empty analyses as non-comparable with missing checks", () => {
    const emptyA = emptyAnalysis("empty-a", cloneProfile(BUILT_IN_PROFILES[0]));
    const emptyB = emptyAnalysis("empty-b", cloneProfile(BUILT_IN_PROFILES[0]));

    const report = comparePhotoConsistency(emptyA, emptyB);
    expect(report.comparable).toBe(false);
    expect(report.grade).toBe("low");
    expect(report.score).toBeLessThan(55);
    expect(report.checks.find((c) => c.id === "scale")?.status).toBe("missing");
    expect(report.checks.find((c) => c.id === "roll")?.status).toBe("missing");
    expect(report.checks.find((c) => c.id === "aspect")?.status).toBe("missing");
    expect(report.checks.find((c) => c.id === "coverage")?.status).toBe("fail");
  });

  it("accounts for quarter-turn rotation on display width, aspect ratio, and roll", () => {
    const upright = makeAnalysis("upright", {
      images: [makeImage("front", 1000, 1200, 0)],
      front: frontSet(),
    });

    // Sideways raw photo stored 1200x1000 with +90deg clockwise display transform.
    // Raw coords rotated -90deg around (500, 500) so after +90deg display rotation they match upright.
    const sidewaysFront = frontSet();
    sidewaysFront.points["pupil.r"] = { ...sidewaysFront.points["pupil.r"], x: 500, y: 610 };
    sidewaysFront.points["pupil.l"] = { ...sidewaysFront.points["pupil.l"], x: 500, y: 390 };

    const rotated = makeAnalysis("rotated", {
      images: [makeImage("front", 1200, 1000, 90)],
      front: sidewaysFront,
    });

    const report = comparePhotoConsistency(upright, rotated);
    expect(report.checks.find((c) => c.id === "scale")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "scale")?.deltaText).toBe("0.0%");
    expect(report.checks.find((c) => c.id === "aspect")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "aspect")?.deltaText).toBe("0.0%");
    expect(report.checks.find((c) => c.id === "roll")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "roll")?.deltaText).toBe("0.0°");
    expect(report.score).toBe(100);
  });

  it("falls back cleanly to exocanthion or zygion landmarks when pupils are absent", () => {
    const left = makeAnalysis("left", {
      front: frontSet(["exocanthion.l", "exocanthion.r"]),
    });
    const right = makeAnalysis("right", {
      front: frontSet(["exocanthion.l", "exocanthion.r"]),
    });

    const report = comparePhotoConsistency(left, right);
    expect(report.checks.find((c) => c.id === "scale")?.status).toBe("pass");
    expect(report.checks.find((c) => c.id === "roll")?.status).toBe("pass");
    expect(report.comparable).toBe(true);
    expect(report.score).toBe(100);
  });

  it("normalizes eye-line roll deltas cleanly across the +/-180 deg boundary", () => {
    const leftSet = frontSet();
    leftSet.points["pupil.r"] = { ...leftSet.points["pupil.r"], x: 390, y: 504 };
    leftSet.points["pupil.l"] = { ...leftSet.points["pupil.l"], x: 610, y: 500 };

    const rightSet = frontSet();
    rightSet.points["pupil.r"] = { ...rightSet.points["pupil.r"], x: 390, y: 496 };
    rightSet.points["pupil.l"] = { ...rightSet.points["pupil.l"], x: 610, y: 500 };

    const left = makeAnalysis("left-boundary", { front: leftSet });
    const right = makeAnalysis("right-boundary", { front: rightSet });

    const report = comparePhotoConsistency(left, right);
    const roll = report.checks.find((c) => c.id === "roll")!;
    // ~ +1.04 deg vs -1.04 deg => ~2.1 deg total delta (must NOT wrap to 357.9 deg!)
    expect(roll.status).toBe("pass");
    expect(parseFloat(roll.deltaText)).toBeLessThan(2.5);
  });

  it("penalizes framing aspect ratio mismatch", () => {
    const portrait = makeAnalysis("portrait", {
      images: [makeImage("front", 900, 1200)],
      front: frontSet(),
    });
    const landscape = makeAnalysis("landscape", {
      images: [makeImage("front", 1600, 900)],
      front: frontSet(),
    });

    const report = comparePhotoConsistency(portrait, landscape);
    const aspect = report.checks.find((c) => c.id === "aspect")!;
    expect(aspect.status).toBe("fail");
    expect(aspect.penalty).toBe(22);
  });
});
