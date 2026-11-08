import { describe, expect, it } from "vitest";
import { METRIC_BY_ID, ALL_METRICS, validateRegistry } from "../src/domain/metrics/registry";
import { evaluateMetric, evaluateMetrics } from "../src/domain/metrics/evaluate";
import { frontResolver, sideResolver } from "./fixtures";

const value = (id: string, resolver = frontResolver(), view: "front" | "side" = "front") => {
  const def = METRIC_BY_ID[id];
  expect(def, `metric ${id} should exist`).toBeDefined();
  return evaluateMetric(def, resolver, { view }).value;
};

describe("registry", () => {
  it("has no structural errors", () => {
    const errors = validateRegistry().filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
  });

  it("contains a substantial catalogue", () => {
    expect(ALL_METRICS.length).toBeGreaterThanOrEqual(40);
  });

  it("uses unique ids", () => {
    const ids = ALL_METRICS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("declares a reference range for scoring-relevant metrics", () => {
    const withoutReference = ALL_METRICS.filter((m) => !m.reference);
    expect(withoutReference.map((m) => m.id)).toEqual([]);
  });
});

describe("front-view metrics on the synthetic face", () => {
  it("puts the eyes at the canonical one-eye-width spacing", () => {
    expect(value("harmony.intercanthalEyeWidth")).toBeCloseTo(1, 6);
  });

  it("produces equal facial thirds for a thirds-balanced face", () => {
    expect(value("harmony.thirds.upper")).toBeCloseTo(1 / 3, 6);
    expect(value("harmony.thirds.middle")).toBeCloseTo(1 / 3, 6);
    expect(value("harmony.thirds.lower")).toBeCloseTo(1 / 3, 6);
    expect(value("harmony.thirds.balance")).toBeCloseTo(0, 6);
  });

  it("reports zero canthal tilt for level canthi", () => {
    expect(value("harmony.canthalTilt")).toBeCloseTo(0, 6);
  });

  it("measures interpupillary distance against face width", () => {
    // IPD 220 / bizygomatic 480
    expect(value("harmony.eyeSeparation")).toBeCloseTo(220 / 480, 6);
  });

  it("measures mouth-to-nose width", () => {
    // mouth 180 / alar 120
    expect(value("harmony.mouthNoseWidth")).toBeCloseTo(1.5, 6);
  });

  it("measures the lower-third lip/chin split", () => {
    expect(value("harmony.lowerThirdProportion")).toBeCloseTo(78 / 155, 6);
  });

  it("finds a perfectly symmetric face symmetric", () => {
    const symmetry = value("symmetry.overall");
    expect(symmetry).not.toBeNull();
    expect(symmetry!).toBeLessThan(1e-6);
  });

  it("computes a jaw width ratio", () => {
    // bigonial 340 / bizygomatic 480
    expect(value("harmony.bigonialWidth")).toBeCloseTo(340 / 480, 6);
  });

  it("computes fWHR from brow-to-lip height", () => {
    // width 480 / (brow midpoint y 458 → lip y 730 = 272)
    expect(value("harmony.fwhr")).toBeCloseTo(480 / 272, 6);
  });

  it("computes the midface ratio from IPD and pupillary-to-subnasale height", () => {
    expect(value("harmony.midfaceRatio")).toBeCloseTo(220 / 166, 6);
  });

  it("computes the jaw contour angle", () => {
    const angle = value("angularity.jawContourAngle");
    expect(angle).not.toBeNull();
    expect(angle!).toBeGreaterThan(100);
    expect(angle!).toBeLessThan(160);
  });
});

describe("side-view metrics on the synthetic profile", () => {
  it("computes the total facial convexity angle", () => {
    const angle = value("profile.facialConvexity", sideResolver(), "side");
    expect(angle).not.toBeNull();
    expect(angle!).toBeGreaterThan(120);
    expect(angle!).toBeLessThan(180);
  });

  it("computes a gonial angle in an anatomically plausible range", () => {
    const angle = value("profile.gonialAngle", sideResolver(), "side");
    expect(angle).not.toBeNull();
    expect(angle!).toBeGreaterThan(90);
    expect(angle!).toBeLessThan(150);
  });

  it("computes the mandibular plane angle from the Frankfurt horizontal", () => {
    const angle = value("profile.mandibularPlaneAngle", sideResolver(), "side");
    expect(angle).not.toBeNull();
    expect(angle!).toBeGreaterThan(0);
    expect(angle!).toBeLessThan(60);
  });

  it("scores the nasolabial angle", () => {
    const angle = value("profile.nasolabial", sideResolver(), "side");
    expect(angle).not.toBeNull();
    expect(angle!).toBeGreaterThan(50);
    expect(angle!).toBeLessThan(160);
  });
});

describe("degenerate inputs", () => {
  it("returns null rather than guessing when the core landmarks are absent", () => {
    const resolver = frontResolver(["zygion.l", "zygion.r"]);
    const result = evaluateMetric(METRIC_BY_ID["harmony.thirds.upper"], resolver, { view: "front" });
    expect(result.value).toBeNull();
    expect(result.score).toBeNull();
    expect(result.reliability).toBeLessThan(0.5);
  });

  it("only evaluates metrics valid for the view", () => {
    const results = evaluateMetrics(frontResolver(), ALL_METRICS.map((m) => m.id), { view: "front" });
    expect(results.every((r) => r.view === "front")).toBe(true);
    expect(results.find((r) => r.metricId === "profile.gonialAngle")).toBeUndefined();
  });

  it("reduces reliability for low-confidence landmarks", () => {
    const resolver = frontResolver();
    const confident = evaluateMetric(METRIC_BY_ID["harmony.intercanthalEyeWidth"], resolver, { view: "front" });
    const set = resolver.set;
    for (const p of Object.values(set.points)) p.confidence = 0.2;
    const shaky = evaluateMetric(METRIC_BY_ID["harmony.intercanthalEyeWidth"], new (resolver.constructor as any)(set), {
      view: "front",
    });
    expect(shaky.reliability).toBeLessThan(confident.reliability);
  });

  it("applies a manual override while keeping the base score", () => {
    const result = evaluateMetric(METRIC_BY_ID["harmony.intercanthalEyeWidth"], frontResolver(), {
      view: "front",
      overrides: { "harmony.intercanthalEyeWidth": { score: 42, note: "clinician", at: 1 } },
    });
    expect(result.score).toBe(42);
    expect(result.baseScore).not.toBe(42);
    expect(result.provenance).toBe("manual");
    expect(result.override?.note).toBe("clinician");
  });
});

describe("scoring curve integration", () => {
  it("gives a full score when the value sits inside its band", () => {
    const result = evaluateMetric(METRIC_BY_ID["harmony.intercanthalEyeWidth"], frontResolver(), { view: "front" });
    expect(result.score).toBe(100);
  });

  it("scores outside-band values below 100 but above 0", () => {
    const result = evaluateMetric(METRIC_BY_ID["harmony.lipRatio"], frontResolver(), { view: "front" });
    expect(result.value).toBeCloseTo(14 / 16, 5);
    expect(result.score).not.toBeNull();
    expect(result.score!).toBeLessThan(100);
    expect(result.score!).toBeGreaterThan(0);
  });
});
