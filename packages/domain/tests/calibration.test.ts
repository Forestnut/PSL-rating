import { describe, expect, it } from "vitest";
import { applyCalibration, type CalibrationModel } from "../src/scoring/calibration";

const model: CalibrationModel = {
  id: "test",
  engineVersion: "0.9.5",
  trainedOn: "synthetic",
  n: 100,
  scale: { min: 1, max: 7 },
  intercept: 3,
  regionWeights: { jaw: 0.1, chin: 0.05 },
  referenceScore: { jaw: 70, chin: 70 },
  sexOffset: { male: -0.5, female: 0.5 },
  residualSd: 0.6,
  predictionBySex: { male: { mean: 2.5, sd: 0.7 }, female: { mean: 3.5, sd: 0.7 } },
  cvR: 0.5,
};

describe("applyCalibration", () => {
  it("predicts from region scores relative to the reference and the sex offset", () => {
    const r = applyCalibration(model, { regions: { jaw: 80, chin: 60 }, sex: "male" });
    // 3 + 0.1*10 + 0.05*(-10) - 0.5 = 3
    expect(r?.rating).toBeCloseTo(3, 10);
  });

  it("gives an 80% interval of ±1.2816 residual SD, clamped to the scale", () => {
    const r = applyCalibration(model, { regions: { jaw: 70, chin: 70 }, sex: "female" })!;
    expect(r.rating).toBeCloseTo(3.5, 10);
    expect(r.low).toBeCloseTo(3.5 - 1.2816 * 0.6, 3);
    expect(r.high).toBeCloseTo(3.5 + 1.2816 * 0.6, 3);
    const extreme = applyCalibration(model, { regions: { jaw: 500, chin: 70 }, sex: "female" })!;
    expect(extreme.high).toBe(7);
    expect(extreme.rating).toBeLessThanOrEqual(7);
  });

  it("reports a percentile among faces of the same sex", () => {
    const r = applyCalibration(model, { regions: { jaw: 70, chin: 70 }, sex: "male" })!;
    // predicted 2.5 equals the male mean → 50th percentile
    expect(r.percentile).toBeCloseTo(50, 5);
  });

  it("returns null when a needed region is missing or the sex is unknown", () => {
    expect(applyCalibration(model, { regions: { jaw: 70, chin: null }, sex: "male" })).toBeNull();
    expect(applyCalibration(model, { regions: { jaw: 70 }, sex: "male" })).toBeNull();
    expect(applyCalibration(model, { regions: { jaw: 70, chin: 70 }, sex: null })).toBeNull();
  });
});

import london from "../src/scoring/calibration-london.json";

describe("shipped London model", () => {
  it("is well-formed and honest about its limits", () => {
    const m = london as CalibrationModel;
    expect(m.n).toBe(102);
    expect(m.engineVersion).toBe("0.9.4");
    expect(m.cvR).toBeGreaterThan(0);
    expect(m.cvR).toBeLessThan(0.7); // a weak-to-moderate model must not claim more
    for (const r of Object.keys(m.regionWeights)) expect(m.referenceScore[r]).toBeTypeOf("number");
    const r = applyCalibration(m, { regions: m.referenceScore, sex: "female" })!;
    expect(r.rating).toBeCloseTo(m.intercept + m.sexOffset.female, 8);
    expect(r.high - r.low).toBeGreaterThan(1); // the interval is wide
  });
});

import { estimateFromRegions, LONDON_MODEL } from "../src/scoring/calibration-models";

describe("estimateFromRegions", () => {
  const regionsAt = (score: number | null) => Object.keys(LONDON_MODEL.regionWeights).map((id) => ({ id, score }));

  it("estimates from engine region results with the London model", () => {
    const e = estimateFromRegions(regionsAt(70), "female", { ...LONDON_MODEL, engineVersion: "0.9.5" });
    expect(e?.rating).toBeGreaterThan(1);
    expect(e?.rating).toBeLessThan(7);
  });
  it("gives nothing without sex or with a missing region", () => {
    expect(estimateFromRegions(regionsAt(70), null)).toBeNull();
    expect(estimateFromRegions(regionsAt(null), "male")).toBeNull();
    expect(estimateFromRegions([], "male")).toBeNull();
    expect(estimateFromRegions(regionsAt(70), "male", { ...LONDON_MODEL, engineVersion: "0.9.3" })).toBeNull();
  });
});

import { BUILT_IN_PROFILES } from "../src/scoring/profiles";
import { isCalibratedProfile } from "../src/scoring/calibration-models";

describe("isCalibratedProfile", () => {
  const psl = BUILT_IN_PROFILES.find((p) => p.id === "psl")!;
  it("accepts the built-in PSL profile as shipped", () => {
    expect(isCalibratedProfile(psl)).toBe(false); // shipped London fit predates the current engine
    expect(isCalibratedProfile(psl, { ...LONDON_MODEL, engineVersion: "0.9.5" })).toBe(true);
  });
  it("rejects other profiles, edited copies and older versions", () => {
    expect(isCalibratedProfile({ ...psl, id: "custom-1", builtIn: false })).toBe(false);
    expect(isCalibratedProfile({ ...psl, builtIn: false })).toBe(false);
    expect(isCalibratedProfile({ ...psl, version: psl.version - 1 })).toBe(false);
    expect(isCalibratedProfile({ ...psl, aggregation: "geometric" as never })).toBe(false);
    expect(isCalibratedProfile({ ...psl, metricWeights: { "jaw.gonial": 3 } as never })).toBe(false);
    expect(isCalibratedProfile(psl, { ...LONDON_MODEL, engineVersion: "0.9.3" })).toBe(false);
  });
});
