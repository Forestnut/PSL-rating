import { describe, expect, it } from "vitest";
import { aggregateScores, coverageOf, normalizeMix, scaleScore, tierFor } from "../src/scoring/aggregate";
import { computeScores } from "../src/scoring/engine";
import { BUILT_IN_PROFILES, cloneProfile } from "../src/scoring/profiles";
import { DEFAULT_TRUST, type ScoringProfile } from "../src/scoring/types";
import type { MetricResult } from "../src/metrics/types";
import { scoreValue, deviationFromReference, positionOnRange, type ReferenceRange } from "../src/metrics/reference";

const band: ReferenceRange = { kind: "band", min: 0.9, max: 1.1, tolerance: 0.1, evidence: "established" };

describe("aggregation", () => {
  it("computes a weighted mean", () => {
    expect(
      aggregateScores(
        [
          { score: 100, weight: 1 },
          { score: 50, weight: 1 },
        ],
        "weighted-mean",
      ),
    ).toBeCloseTo(75);
    expect(
      aggregateScores(
        [
          { score: 100, weight: 3 },
          { score: 50, weight: 1 },
        ],
        "weighted-mean",
      ),
    ).toBeCloseTo(87.5);
  });

  it("computes a plain mean", () => {
    expect(
      aggregateScores(
        [
          { score: 100, weight: 3 },
          { score: 50, weight: 1 },
        ],
        "mean",
      ),
    ).toBeCloseTo(75);
  });

  it("computes a geometric mean that punishes weak inputs", () => {
    const value = aggregateScores(
      [
        { score: 100, weight: 1 },
        { score: 25, weight: 1 },
      ],
      "geometric",
    );
    expect(value).toBeCloseTo(50);
    expect(value!).toBeLessThan(62.5);
  });

  it("trims extremes", () => {
    const value = aggregateScores(
      [
        { score: 100, weight: 1 },
        { score: 90, weight: 1 },
        { score: 80, weight: 1 },
        { score: 70, weight: 1 },
        { score: 0, weight: 1 },
      ],
      "trimmed-mean",
    );
    // 5 items → drop one from each end → mean(90, 80, 70) = 80
    expect(value).toBeCloseTo(80);
  });

  it("ignores zero weights and empty input", () => {
    expect(aggregateScores([{ score: 10, weight: 0 }], "weighted-mean")).toBeNull();
    expect(aggregateScores([], "weighted-mean")).toBeNull();
  });

  it("reports coverage", () => {
    expect(
      coverageOf([
        { weight: 1, present: true },
        { weight: 1, present: false },
      ]),
    ).toBeCloseTo(0.5);
    expect(coverageOf([])).toBe(0);
  });

  it("normalises a provenance mix", () => {
    const mix = normalizeMix({ measured: 3, ai: 1 } as Partial<Record<"measured" | "ai", number>>);
    expect(mix.measured).toBeCloseTo(0.75);
    expect(mix.ai).toBeCloseTo(0.25);
  });
});

describe("scales", () => {
  it("maps 0–100 onto the PSL scale", () => {
    const scale = { min: 1, max: 10, decimals: 2, label: "PSL" };
    expect(scaleScore(0, scale)).toBe(1);
    expect(scaleScore(100, scale)).toBe(10);
    expect(scaleScore(50, scale)).toBe(5.5);
    expect(scaleScore(null, scale)).toBeNull();
  });

  it("clamps out-of-range values", () => {
    const scale = { min: 0, max: 10, decimals: 1, label: "x" };
    expect(scaleScore(-20, scale)).toBe(0);
    expect(scaleScore(220, scale)).toBe(10);
  });

  it("labels tiers", () => {
    expect(tierFor(95)).toBe("Exceptional");
    expect(tierFor(null)).toBe("Incomplete");
  });
});

describe("reference scoring", () => {
  it("scores 100 inside the band and decays outside it", () => {
    expect(scoreValue(1, band)).toBe(100);
    const near = scoreValue(1.15, band)!;
    const far = scoreValue(1.6, band)!;
    expect(near).toBeLessThan(100);
    expect(far).toBeLessThan(near);
    expect(far).toBeGreaterThanOrEqual(0);
  });

  it("handles minimum-style references", () => {
    const min: ReferenceRange = { kind: "minimum", min: 0.9, tolerance: 0.05, evidence: "contested" };
    expect(scoreValue(0.95, min)).toBe(100);
    expect(scoreValue(0.85, min)).toBeLessThan(100);
  });

  it("reports a signed deviation", () => {
    const below = deviationFromReference(0.8, band);
    expect(below.direction).toBe("below");
    expect(below.signed).toBeCloseTo(-0.1);
    const inside = deviationFromReference(1, band);
    expect(inside.direction).toBe("inside");
    expect(inside.absolute).toBe(0);
  });

  it("places values on a display axis", () => {
    expect(positionOnRange(1, band)).toBeGreaterThan(0.4);
    expect(positionOnRange(1, band)).toBeLessThan(0.6);
    expect(positionOnRange(0, band)).toBeGreaterThanOrEqual(0);
  });
});

const makeResult = (
  id: string,
  category: MetricResult["category"],
  score: number | null,
  options: Partial<MetricResult> = {},
): MetricResult => ({
  metricId: id,
  label: id,
  category,
  group: "test",
  view: "front",
  unit: "ratio",
  value: score,
  formatted: score === null ? "—" : String(score),
  score,
  baseScore: score,
  reliability: 1,
  provenance: "measured",
  ...options,
});

const baseProfile = (overrides: Partial<ScoringProfile> = {}): ScoringProfile => ({
  ...cloneProfile(BUILT_IN_PROFILES[1]),
  regions: [
    {
      id: "r1",
      label: "Region 1",
      description: "",
      metrics: { "a.one": 1, "a.two": 1 },
      features: {},
      weight: 1,
      enabled: true,
    },
  ],
  layers: { pillars: 1, regions: 0 },
  categories: [{ id: "harmony.front.balance", weight: 1, enabled: true, aggregation: "weighted-mean" }],
  trustWeights: DEFAULT_TRUST,
  reliabilityWeighting: false,
  ...overrides,
});

describe("scoring engine", () => {
  it("ranks metrics through their real registry ids", () => {
    // Uses registry ids so weight lookup is exercised end to end.
    const profile = baseProfile({
      categories: [{ id: "harmony.front.balance", weight: 1, enabled: true, aggregation: "weighted-mean" }],
    });
    const results = [
      makeResult("harmony.intercanthalEyeWidth", "harmony.front.balance", 90),
      makeResult("harmony.mouthNoseWidth", "harmony.front.balance", 60),
    ];
    const report = computeScores({ profile, results, features: [] });
    expect(report.raw).not.toBeNull();
    // Metric weights are 1.0 and 0.7 → (90 + 42) / 1.7
    expect(report.raw!).toBeCloseTo((90 * 1 + 60 * 0.7) / 1.7, 4);
    // Two of the pillar's metrics were evaluated. The pillar asks for every metric of its category,
    // so model coverage is their share of that weight — it was 1 while a pillar only knew its results.
    const pillar = report.pillars[0];
    const asked = pillar.contributions.reduce((sum, c) => sum + c.weight, 0);
    expect(pillar.contributions.length).toBeGreaterThan(2);
    expect(report.coverage).toBeCloseTo(1.7 / asked, 10);
    // Nothing says which views exist, so the rest count as "no photograph": of what was supplied, all is done.
    expect(report.photoCoverage).toBeCloseTo(1, 10);
  });

  it("renormalises missing inputs instead of imputing them", () => {
    const profile = baseProfile();
    const results = [
      makeResult("harmony.intercanthalEyeWidth", "harmony.front.balance", 90),
      makeResult("harmony.mouthNoseWidth", "harmony.front.balance", null),
    ];
    const report = computeScores({ profile, results, features: [] });
    expect(report.raw!).toBeCloseTo(90, 4);
    expect(report.coverage).toBeLessThan(1);
    expect(report.missing.length).toBeGreaterThan(0);
  });

  it("penalises missing inputs when configured to", () => {
    const profile = baseProfile({ missingData: "penalize", missingPenalty: 0 });
    const results = [
      makeResult("harmony.intercanthalEyeWidth", "harmony.front.balance", 90),
      makeResult("harmony.mouthNoseWidth", "harmony.front.balance", null),
    ];
    const report = computeScores({ profile, results, features: [] });
    // Missing metric keeps its weight with the penalty score.
    expect(report.raw!).toBeLessThan(90);
  });

  it("redistributes weight away from unreliable metrics", () => {
    const results = [
      makeResult("harmony.intercanthalEyeWidth", "harmony.front.balance", 100, { reliability: 1 }),
      makeResult("harmony.mouthNoseWidth", "harmony.front.balance", 0, { reliability: 0.3 }),
    ];
    const unweighted = computeScores({ profile: baseProfile({ reliabilityWeighting: false }), results, features: [] });
    const weighted = computeScores({ profile: baseProfile({ reliabilityWeighting: true }), results, features: [] });
    // The reliable metric should pull the score up once unreliable weight is discounted.
    expect(weighted.raw!).toBeGreaterThan(unweighted.raw!);
    expect(weighted.raw!).toBeGreaterThan(70);
  });

  it("computes regions from mixed metric and feature inputs", () => {
    const profile = baseProfile({
      layers: { pillars: 0, regions: 1 },
      regions: [
        {
          id: "jaw",
          label: "Jaw",
          description: "",
          metrics: { "harmony.bigonialWidth": 1 },
          features: { "jaw.definition": 1 },
          weight: 1,
          enabled: true,
        },
      ],
    });
    const results = [makeResult("harmony.bigonialWidth", "harmony.front.balance", 80)];
    const features = [{ featureId: "jaw.definition", value: 60, source: "manual" as const, at: 1 }];
    const report = computeScores({ profile, results, features });
    expect(report.regions[0].score).toBeCloseTo(70);
    expect(report.regions[0].provenanceMix.manual).toBeCloseTo(0.5);
    expect(report.regions[0].provenanceMix.measured).toBeCloseTo(0.5);
  });

  it("lets a manual region rating override the computed value", () => {
    const profile = baseProfile({ layers: { pillars: 0, regions: 1 } });
    const results = [makeResult("a.one", "harmony.front.balance", 80)];
    const report = computeScores({
      profile,
      results,
      features: [],
      regionOverrides: { r1: { score: 35, note: "surgeon assessment", at: 2 } },
    });
    expect(report.regions[0].score).toBe(35);
    expect(report.raw).toBe(35);
    expect(report.regions[0].manualOverride?.note).toBe("surgeon assessment");
  });

  it("blends the two layers by their configured weights", () => {
    const profile = baseProfile({
      layers: { pillars: 0.5, regions: 0.5 },
      regions: [
        {
          id: "r1",
          label: "Region 1",
          description: "",
          metrics: { "harmony.intercanthalEyeWidth": 1, "harmony.mouthNoseWidth": 1 },
          features: {},
          weight: 1,
          enabled: true,
        },
      ],
    });
    const results = [
      makeResult("harmony.intercanthalEyeWidth", "harmony.front.balance", 100),
      makeResult("harmony.mouthNoseWidth", "harmony.front.balance", 50),
      makeResult("harmony.midfaceRatio", "harmony.front.balance", 50),
    ];
    const report = computeScores({ profile, results, features: [] });
    expect(report.layerScores.pillars).not.toBeNull();
    expect(report.layerScores.regions).not.toBeNull();
    const expected = ((report.layerScores.pillars as number) + (report.layerScores.regions as number)) / 2;
    expect(report.raw!).toBeCloseTo(expected, 6);
  });

  it("explains the computation", () => {
    const report = computeScores({
      profile: baseProfile(),
      results: [makeResult("harmony.intercanthalEyeWidth", "harmony.front.balance", 90)],
      features: [],
    });
    expect(report.explanation.length).toBeGreaterThan(2);
    expect(report.explanation.join(" ")).toContain("Coverage");
    expect(report.displayLabel).toMatch(/\/ 100/);
  });

  it("returns an incomplete report rather than a fake score when nothing is available", () => {
    const report = computeScores({ profile: baseProfile(), results: [], features: [] });
    expect(report.raw).toBeNull();
    expect(report.tier).toBe("Incomplete");
    expect(report.coverage).toBe(0);
  });
});

describe("what a score rests on (basis) ignores what a person overrode", () => {
  it("counts no input of an overridden pillar or region", () => {
    const profile = cloneProfile(BUILT_IN_PROFILES[0]);
    const plain = computeScores({ profile, results: [], features: [], availableViews: ["front"] });
    const overridden = computeScores({
      profile,
      results: [],
      features: [],
      availableViews: ["front"],
      pillarOverrides: Object.fromEntries(plain.pillars.map((p) => [p.id, { score: 70, at: 0 }])),
      regionOverrides: Object.fromEntries(plain.regions.map((r) => [r.id, { score: 70, at: 0 }])),
    });
    expect(plain.basis!.asked).toBeGreaterThan(0);
    expect(overridden.basis).toEqual({ scored: 0, asked: 0 });
  });
});
