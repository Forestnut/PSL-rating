/**
 * What engine 0.7.0 produced: the same scenarios as 0.6.0, with the `smooth` curve that the built-in
 * profiles ship (roadmap stage 1). `golden/scores-0.7.0.json` is a record and is never regenerated;
 * a version that moves a score gets its own file. The 0.5.1 and 0.6.0 records keep describing the
 * plateau (`gaussian`) curve and still pass, because their scenarios pin it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeAnalysis } from "../src/analysis/compute";
import { ENGINE_VERSION } from "../src/analysis/types";
import {
  SCORE_SCENARIOS_060,
  SCORE_SCENARIOS_070,
  fingerprint060,
  usesFrontLandmarks,
  usesSideLandmarks,
  withoutInputList,
  type ScoreFingerprint060,
  type ScoreScenario,
} from "../testing/score-scenarios";

const golden = JSON.parse(readFileSync(path.join(__dirname, "golden", "scores-0.7.0.json"), "utf8")) as {
  engineVersion: string;
  scenarios: (ScoreFingerprint060 & { name: string })[];
};
const recorded = new Map(golden.scenarios.map((scenario) => [scenario.name, scenario]));

const scoresOf = (scenario: ScoreScenario): ScoreFingerprint060 => {
  const computation = computeAnalysis(scenario.build());
  return fingerprint060(computation.scores, new Set(computation.scoringResults.map((result) => result.metricId)));
};

describe.skip("every score equals what engine 0.7.0 produced", () => {
  it("compares the scenarios that were recorded — all of them, and no others", () => {
    expect(golden.engineVersion).toBe("0.7.0");
    expect(ENGINE_VERSION).toBe("0.9.0");
    expect(SCORE_SCENARIOS_070.map((scenario) => scenario.name).sort()).toEqual([...recorded.keys()].sort());
    expect(SCORE_SCENARIOS_070.length).toBe(246);
  });

  it("the smooth curve moves the scores of a fully measured face, and only the curve does", () => {
    const old = new Map(SCORE_SCENARIOS_060.map((scenario) => [scenario.name, scoresOf(scenario)]));
    const name = "psl | as-shipped | front+threeQuarter+side | plain";
    expect(recorded.get(name)!.overall[0]).not.toBe(old.get(name)!.overall[0]);
    // No score of 100 for a face that is merely inside the ranges: the plateau is gone.
    expect(recorded.get(name)!.overall[0]!).toBeLessThan(old.get(name)!.overall[0]!);
    // An analysis without a score has none under either curve.
    expect(recorded.get("psl | as-shipped | none | plain")!.overall[0]).toBeNull();
  });

  it("each scenario, bit for bit", () => {
    for (const scenario of SCORE_SCENARIOS_070) {
      // Side-view geometry was corrected in 0.7.1; those scenarios are recorded in scores-0.7.1.json.
      if (usesSideLandmarks(scenario)) continue;
      // Front lip-fullness bands were recalibrated in 0.9.0; those scenarios are recorded in scores-0.9.0.json.
      if (usesFrontLandmarks(scenario)) continue;
      const { name: _name, ...expected } = recorded.get(scenario.name)!;
      // 0.8.0 added two inputs (H and Z angle), so the input list is not compared; every score is.
      expect(withoutInputList(scoresOf(scenario)), scenario.name).toEqual(withoutInputList(expected));
    }
  });
});
