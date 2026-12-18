import { describe, expect, it } from "vitest";
import { METRIC_BY_ID, ALL_METRICS, METRIC_COLLECTIONS, validateRegistry } from "../src/metrics/registry";
import { evaluateMetric, evaluateMetrics } from "../src/metrics/evaluate";
import { frontResolver, frontSet, sideResolver } from "../testing/fixtures";
import { LandmarkResolver } from "../src/landmarks/resolver";

const value = (id: string, resolver = frontResolver(), view: "front" | "side" = "front") => {
  const def = METRIC_BY_ID[id];
  expect(def, `metric ${id} should exist`).toBeDefined();
  return evaluateMetric(def, resolver, { view }).value;
};

const resolverWithLipRatio = (ratio: number): LandmarkResolver => {
  const set = frontSet();
  const zyWidth = Math.hypot(
    set.points["zygion.l"].x - set.points["zygion.r"].x,
    set.points["zygion.l"].y - set.points["zygion.r"].y,
  );
  const ls = set.points["labrale.superius"];
  set.points["labrale.inferius"] = { ...set.points["labrale.inferius"], x: ls.x, y: ls.y + zyWidth * ratio };
  return new LandmarkResolver(set, { width: 1000, height: 1200 });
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

  it("computes the morphological facial index from nasion-to-menton height", () => {
    const resolver = frontResolver();
    expect(value("harmony.morphologicalFaceIndex", resolver)).toBeCloseTo(
      (resolver.dist("nasion", "menton")! / resolver.bizygomaticWidth()!) * 100,
      6,
    );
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

  it("includes vertical mismatch when comparing mirrored landmark pairs", () => {
    const set = frontSet();
    const symmetric = value("symmetry.overall", new LandmarkResolver(set, { width: 1000, height: 1200 }));
    set.points["exocanthion.l"] = { ...set.points["exocanthion.l"], y: set.points["exocanthion.l"].y + 10 };
    const asymmetric = value("symmetry.overall", new LandmarkResolver(set, { width: 1000, height: 1200 }));

    expect(symmetric).toBeLessThan(1e-6);
    expect(asymmetric).toBeGreaterThan(symmetric!);
  });

  it("computes a jaw width ratio", () => {
    // bigonial 340 / bizygomatic 480
    expect(value("harmony.bigonialWidth")).toBeCloseTo(340 / 480, 6);
  });

  it("computes fWHR from brow-to-lip height", () => {
    // width 480 / (brow midpoint y 458 → lip y 730 = 272)
    expect(value("harmony.fwhr")).toBeCloseTo(480 / 272, 6);
  });

  it("computes the midface ratio from IPD and pupillary-to-upper-lip height", () => {
    expect(value("harmony.midfaceRatio")).toBeCloseTo(220 / 230, 6);
  });

  it("computes the jaw contour angle", () => {
    const angle = value("angularity.jawContourAngle");
    expect(angle).not.toBeNull();
    expect(angle!).toBeGreaterThan(100);
    expect(angle!).toBeLessThan(160);
  });
});

describe("Farkas adult reference bands", () => {
  it("selects male and female frontal and jaw-taper indices", () => {
    const mouth = METRIC_BY_ID["harmony.mouthFaceWidth"];
    const taper = METRIC_BY_ID["angularity.jawTaper"];
    const facialIndex = METRIC_BY_ID["harmony.morphologicalFaceIndex"];
    const resolver = frontResolver();
    const maleMouth = evaluateMetric(mouth, resolver, { view: "front", sex: "male" }).reference;
    const femaleMouth = evaluateMetric(mouth, resolver, { view: "front", sex: "female" }).reference;
    const maleTaper = evaluateMetric(taper, resolver, { view: "front", sex: "male" }).reference;
    const femaleTaper = evaluateMetric(taper, resolver, { view: "front", sex: "female" }).reference;
    const maleFacialIndex = evaluateMetric(facialIndex, resolver, { view: "front", sex: "male" }).reference;
    const femaleFacialIndex = evaluateMetric(facialIndex, resolver, { view: "front", sex: "female" }).reference;
    const unspecifiedMouth = evaluateMetric(mouth, resolver, { view: "front" }).reference;

    expect(maleMouth).toMatchObject({ min: 0.339, max: 0.439, evidence: "established" });
    expect(femaleMouth).toMatchObject({ min: 0.334, max: 0.434, evidence: "established" });
    expect(maleTaper).toMatchObject({ min: 0.216, max: 0.368, evidence: "established" });
    expect(femaleTaper).toMatchObject({ min: 0.215, max: 0.383, evidence: "established" });
    expect(maleFacialIndex).toMatchObject({ min: 78.3, max: 98.7, evidence: "established" });
    expect(femaleFacialIndex).toMatchObject({ min: 77, max: 95.4, evidence: "established" });
    expect(unspecifiedMouth).toMatchObject({ min: 0.34, max: 0.42, evidence: "heuristic" });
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

describe("extended harmony, profile and symmetry registry", () => {
  it("covers the harmony and proportion catalogue the product promises", () => {
    expect(ALL_METRICS.length).toBeGreaterThanOrEqual(90);
    expect(METRIC_COLLECTIONS["harmony.front"].metricIds.length).toBeGreaterThanOrEqual(40);
    expect(METRIC_COLLECTIONS["harmony.side"].metricIds.length).toBeGreaterThanOrEqual(18);
    expect(METRIC_COLLECTIONS.symmetry.metricIds.length).toBeGreaterThanOrEqual(6);
    const harmonyTotal =
      METRIC_COLLECTIONS["harmony.front"].metricIds.length + METRIC_COLLECTIONS["harmony.side"].metricIds.length;
    expect(harmonyTotal).toBeGreaterThanOrEqual(60);
  });

  it("validates cleanly", () => {
    const errors = validateRegistry().filter((i) => i.severity === "error");
    expect(errors).toEqual([]);
  });

  it("computes every definition without throwing on the synthetic faces", () => {
    const front = evaluateMetrics(
      frontResolver(),
      ALL_METRICS.map((m) => m.id),
      { view: "front" },
    );
    const side = evaluateMetrics(
      sideResolver(),
      ALL_METRICS.map((m) => m.id),
      { view: "side" },
    );
    for (const result of [...front, ...side]) {
      expect(
        result.value === null || Number.isFinite(result.value),
        `${result.metricId} produced a non-finite value`,
      ).toBe(true);
    }
    // The synthetic front view is fully populated, so most front metrics must resolve.
    const resolvedFront = front.filter((r) => r.value !== null).length;
    expect(resolvedFront).toBeGreaterThanOrEqual(40);
  });

  it("decomposes symmetry by region", () => {
    for (const id of ["symmetry.eyes", "symmetry.brows", "symmetry.nose", "symmetry.mouth", "symmetry.jaw"]) {
      const v = value(id);
      expect(v, `${id} should resolve on the synthetic face`).not.toBeNull();
      expect(v!).toBeGreaterThanOrEqual(0);
      expect(v!).toBeLessThan(0.05);
    }
  });

  it("keeps new proportions in sane ranges", () => {
    for (const id of [
      "harmony.thirds.upperToMiddle",
      "harmony.philtrumShare",
      "harmony.chinShare",
      "harmony.noseToMouthWidth",
    ]) {
      const v = value(id);
      expect(v).not.toBeNull();
      expect(v!).toBeGreaterThan(0);
      expect(v!).toBeLessThan(3);
    }
    const tip = value("profile.nasalTipAngle", sideResolver(), "side");
    expect(tip).not.toBeNull();
    expect(tip!).toBeGreaterThan(45);
    expect(tip!).toBeLessThan(160);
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
    const results = evaluateMetrics(
      frontResolver(),
      ALL_METRICS.map((m) => m.id),
      { view: "front" },
    );
    expect(results.every((r) => r.view === "front")).toBe(true);
    expect(results.find((r) => r.metricId === "profile.gonialAngle")).toBeUndefined();
  });

  it("reduces reliability for low-confidence landmarks", () => {
    const resolver = frontResolver();
    const confident = evaluateMetric(METRIC_BY_ID["harmony.intercanthalEyeWidth"], resolver, { view: "front" });
    const set = resolver.set;
    for (const p of Object.values(set.points)) p.confidence = 0.2;
    const shaky = evaluateMetric(METRIC_BY_ID["harmony.intercanthalEyeWidth"], new LandmarkResolver(set), {
      view: "front",
    });
    expect(shaky.reliability).toBeLessThan(confident.reliability);
  });

  it("discounts trichion-based metrics because the hairline is a variable boundary", () => {
    const resolver = frontResolver();
    const eyeSeparation = evaluateMetric(METRIC_BY_ID["harmony.eyeSeparation"], resolver, { view: "front" });
    const upperThird = evaluateMetric(METRIC_BY_ID["harmony.thirds.upper"], resolver, { view: "front" });
    expect(upperThird.reliability).toBeCloseTo(eyeSeparation.reliability * 0.8, 8);
    expect(upperThird.value).not.toBeNull();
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

describe("lipFullness calibration (Farkas 1994)", () => {
  it("scores realistic adult human ratios at >= 90 under smooth", () => {
    for (const ratio of [0.11, 0.135, 0.16]) {
      const resolver = resolverWithLipRatio(ratio);
      const harmony = evaluateMetric(METRIC_BY_ID["harmony.lipFullness"], resolver, {
        view: "front",
        curve: { kind: "smooth" },
      });
      expect(harmony.value).toBeCloseTo(ratio, 6);
      expect(harmony.score!).toBeGreaterThanOrEqual(90);

      for (const sex of ["male", "female", null] as const) {
        const dim = evaluateMetric(METRIC_BY_ID["dimorphism.lipFullness"], resolver, {
          view: "front",
          sex,
          curve: { kind: "smooth" },
        });
        expect(dim.value).toBeCloseTo(ratio, 6);
        expect(dim.score!).toBeGreaterThanOrEqual(90);
      }
    }
  });

  it("never collapses to 0 even at a full-lip ratio of 0.19 under smooth", () => {
    const resolver = resolverWithLipRatio(0.19);
    const harmony = evaluateMetric(METRIC_BY_ID["harmony.lipFullness"], resolver, {
      view: "front",
      curve: { kind: "smooth" },
    });
    expect(harmony.score!).toBeGreaterThan(50);

    for (const sex of ["male", "female", null] as const) {
      const dim = evaluateMetric(METRIC_BY_ID["dimorphism.lipFullness"], resolver, {
        view: "front",
        sex,
        curve: { kind: "smooth" },
      });
      expect(dim.score!).toBeGreaterThan(50);
    }
  });

  it("keeps the synthetic plateau fixture inside the band at 100", () => {
    const harmony = evaluateMetric(METRIC_BY_ID["harmony.lipFullness"], frontResolver(), {
      view: "front",
      curve: { kind: "gaussian" },
    });
    expect(harmony.value).toBeCloseTo(0.0625, 6);
    expect(harmony.score).toBe(100);

    for (const sex of ["male", null] as const) {
      const dim = evaluateMetric(METRIC_BY_ID["dimorphism.lipFullness"], frontResolver(), {
        view: "front",
        sex,
        curve: { kind: "gaussian" },
      });
      expect(dim.value).toBeCloseTo(0.0625, 6);
      expect(dim.score).toBe(100);
    }
  });
});
