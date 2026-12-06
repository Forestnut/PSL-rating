import { describe, expect, it } from "vitest";
import { computeAnalysis } from "../src/analysis/compute";
import { computeScores } from "../src/scoring/engine";
import type { ScoreRequest } from "../src/scoring/types";
import { SCORE_SCENARIOS_070 } from "../testing/score-scenarios";
import { buildPlan, PLAN_DISCLAIMER, stepTowardsReference } from "../src/planning/plan";
import { simulate, simulationLevers, withValue, decimalsOf } from "../src/planning/simulate";
import { leverFor } from "../src/planning/levers";

const NAME = "psl | as-shipped | front+threeQuarter+side | plain";

/** A fully measured fixture face, with a few measurements pushed out of range so there is something to plan. */
const fixture = (): ScoreRequest => {
  const analysis = SCORE_SCENARIOS_070.find((s) => s.name === NAME)!.build();
  const computation = computeAnalysis(analysis);
  const worsen = (id: string, factor: number) => (r: ScoreRequest["results"][number]) =>
    r.metricId === id && r.value !== null ? withValue(r, r.value * factor, analysis.profile) : r;
  let results = [...computation.scoringResults];
  for (const [id, factor] of [
    ["harmony.browTilt", 3],
    ["harmony.browLength", 1.5],
    ["angularity.jawTaper", 0.2],
    ["harmony.eyeAspect", 1.8],
    ["profile.gonialAngle", 1.2],
    ["harmony.noseWidthFace", 1.4],
  ] as const) {
    results = results.map(worsen(id, factor));
  }
  return {
    profile: analysis.profile,
    results,
    features: analysis.featureRatings,
    regionOverrides: analysis.regionOverrides ?? {},
    pillarOverrides: analysis.pillarOverrides ?? {},
    availableViews: ["front", "threeQuarter", "side"],
  };
};

describe("simulate", () => {
  it("changing nothing changes nothing, and uses the engine's own score", () => {
    const request = fixture();
    const outcome = simulate(request, {});
    expect(outcome.overallDelta).toBe(0);
    expect(outcome.changed).toEqual([]);
    expect(outcome.before.display).toBe(computeScores(request).display);
    expect(outcome.after).toBe(outcome.before);
  });

  it("moving a weak value towards its reference raises the score; away lowers it", () => {
    const request = fixture();
    const r = request.results.find((x) => x.metricId === "harmony.browTilt")!;
    const ref = r.reference!;
    const centre = ((ref.min ?? 0) + (ref.max ?? 0)) / 2;
    const better = simulate(request, { "harmony.browTilt": centre });
    expect(better.overallDelta!).toBeGreaterThan(0);
    expect(better.changed[0].scoreAfter!).toBeGreaterThan(better.changed[0].scoreBefore!);
    const worse = simulate(request, { "harmony.browTilt": r.value! * 2 });
    expect(worse.overallDelta!).toBeLessThanOrEqual(0);
  });

  it("matches a full rescoring of the same results, so it has no rule of its own", () => {
    const request = fixture();
    const target = 6;
    const outcome = simulate(request, { "harmony.browTilt": target });
    const results = request.results.map((r) =>
      r.metricId === "harmony.browTilt" ? withValue(r, target, request.profile) : r,
    );
    expect(outcome.after.display).toBe(computeScores({ ...request, results }).display);
    expect(outcome.after.raw).toBe(computeScores({ ...request, results }).raw);
  });

  it("scores a value exactly as the analysis scores a measured one", () => {
    const request = fixture();
    const r = request.results.find((x) => x.metricId === "harmony.browLength")!;
    // Feeding a result's own value back must reproduce its score.
    expect(withValue(r, r.value!, request.profile).score).toBe(r.score);
  });

  it("reports pillar and region movement, and ignores unknown metrics and non-finite values", () => {
    const request = fixture();
    const outcome = simulate(request, { "harmony.browTilt": 6, "does.not.exist": 1, "harmony.browLength": Number.NaN });
    expect(outcome.changed.map((c) => c.metricId)).toEqual(["harmony.browTilt"]);
    expect(outcome.pillars.some((p) => (p.delta ?? 0) > 0)).toBe(true);
    expect(outcome.pillars.every((p) => p.delta === null || Math.abs(p.delta) < 100)).toBe(true);
  });

  it("does not mutate its input", () => {
    const request = fixture();
    const frozen = JSON.stringify(request.results);
    simulate(request, { "harmony.browTilt": 6 });
    expect(JSON.stringify(request.results)).toBe(frozen);
  });
});

describe("simulation levers", () => {
  it("offers sliders only for measurements that are not fixed, in a realistic range around the value", () => {
    const request = fixture();
    const levers = simulationLevers(request.results, request.profile);
    expect(levers.length).toBeGreaterThan(5);
    for (const l of levers) {
      expect(leverFor(l.metricId).changeability).not.toBe("fixed");
      expect(l.min).toBeLessThan(l.max);
      expect(l.current).toBeGreaterThanOrEqual(l.min - l.step);
      expect(l.current).toBeLessThanOrEqual(l.max + l.step);
    }
    expect(levers.find((l) => l.metricId === "profile.gonialAngle")).toBeUndefined();
    expect(levers.find((l) => l.metricId === "harmony.browTilt")).toBeDefined();
  });

  it("leaves out a measurement too far outside its range for its slider to change the score", () => {
    const request = fixture();
    const far = request.results.map((r) =>
      r.metricId === "harmony.browTilt" ? withValue(r, 400, request.profile) : r,
    );
    expect(simulationLevers(far, request.profile).find((l) => l.metricId === "harmony.browTilt")).toBeUndefined();
    for (const l of simulationLevers(request.results, request.profile)) {
      expect(l.reachableScore!).toBeGreaterThanOrEqual(0);
      if ((l.currentScore ?? 0) < 70) expect(l.reachableScore!).toBeGreaterThan(l.currentScore! + 2.9);
    }
  });

  it("derives a step with no float noise", () => {
    expect(decimalsOf(0.01)).toBe(2);
    expect(decimalsOf(1)).toBe(0);
    expect(decimalsOf(0.002)).toBe(3);
  });
});

describe("plan", () => {
  it("lists 3 to 5 changeable weak measurements, biggest effect first, with advice", () => {
    const plan = buildPlan(fixture());
    expect(plan.items.length).toBeGreaterThanOrEqual(3);
    expect(plan.items.length).toBeLessThanOrEqual(5);
    for (const item of plan.items) {
      expect(item.changeability).not.toBe("fixed");
      expect(item.areas.length).toBeGreaterThan(0);
      expect(item.target).not.toBeNull();
      expect(item.targetScore!).toBeGreaterThanOrEqual(item.score);
      expect(item.overallGain).toBeGreaterThanOrEqual(0);
    }
    const gains = plan.items.map((i) => i.overallGain);
    expect(gains).toEqual([...gains].sort((a, b) => b - a));
  });

  it("names the weak fixed measurements and gives them no advice and no gain", () => {
    const plan = buildPlan(fixture());
    const gonial = plan.fixed.find((i) => i.metricId === "profile.gonialAngle");
    expect(gonial).toBeDefined();
    expect(gonial!.areas).toEqual([]);
    expect(gonial!.overallGain).toBe(0);
    expect(gonial!.target).toBeNull();
  });

  it("projects a higher or equal overall score, and carries the disclaimer", () => {
    const plan = buildPlan(fixture());
    expect(plan.overall.projected!).toBeGreaterThanOrEqual(plan.overall.now!);
    expect(plan.disclaimer).toBe(PLAN_DISCLAIMER);
    expect(PLAN_DISCLAIMER).toMatch(/not medical advice/i);
  });

  it("never advises anything medical", () => {
    const plan = buildPlan(fixture());
    const text = JSON.stringify([...plan.items, ...plan.fixed].flatMap((i) => i.areas)).toLowerCase();
    for (const word of ["surgery", "filler", "injection", "implant", "botox", "supplement", "steroid", "mewing"]) {
      expect(text).not.toContain(word);
    }
  });

  it("is empty, not invented, when nothing is weak", () => {
    const request = fixture();
    const strong = {
      ...request,
      results: request.results.map((r) => ({ ...r, score: r.score === null ? null : 100 })),
    };
    const plan = buildPlan(strong);
    expect(plan.items).toEqual([]);
    expect(plan.fixed).toEqual([]);
  });

  it("steps towards the centre of a band without overshooting, and back to the edge of a limit", () => {
    const request = fixture();
    const tilt = request.results.find((x) => x.metricId === "harmony.browTilt")!;
    const centre = (tilt.reference!.min! + tilt.reference!.max!) / 2;
    expect(stepTowardsReference(centre + 100, tilt, 3)).toBeCloseTo(centre + 97);
    expect(stepTowardsReference(centre + 1, tilt, 3)).toBeCloseTo(centre);
    const sym = request.results.find((x) => x.metricId === "symmetry.overall")!;
    if (sym?.reference) {
      const v = sym.reference.max! * 3;
      expect(stepTowardsReference(v, sym, 1)).toBeLessThan(v);
      expect(stepTowardsReference(sym.reference.max! / 2, sym, 1)).toBe(sym.reference.max! / 2);
    }
  });
});

describe("plan: out of reach", () => {
  it("reports a measurement too far from its range to move as a note, not as a plan item", () => {
    const request = fixture();
    const results = request.results.map((r) =>
      r.metricId === "harmony.browTilt" ? withValue(r, 400, request.profile) : r,
    );
    const plan = buildPlan({ ...request, results });
    expect(plan.items.find((i) => i.metricId === "harmony.browTilt")).toBeUndefined();
    const far = plan.fixed.find((i) => i.metricId === "harmony.browTilt");
    expect(far?.areas).toEqual([]);
    expect(far?.target).toBeNull();
  });
});
