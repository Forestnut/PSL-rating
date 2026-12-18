/**
 * What engine 0.7.1 produced: the 0.7.0 scenarios again, after the profile geometry was corrected
 * (the "anterior direction" of a side photograph was a vertical, not the direction the face looks).
 * `golden/scores-0.7.1.json` is a record and is never regenerated; a version that moves a score gets
 * its own file.
 *
 * Against the 0.7.0 record, scores moved for scenarios with side landmarks and for no others.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeAnalysis } from "../src/analysis/compute";
import { ENGINE_VERSION } from "../src/analysis/types";
import {
  SCORE_SCENARIOS_070,
  fingerprint060,
  usesFrontLandmarks,
  usesSideLandmarks,
  withoutInputList,
  type ScoreFingerprint060,
  type ScoreScenario,
} from "../testing/score-scenarios";

const read = (file: string) =>
  JSON.parse(readFileSync(path.join(__dirname, "golden", file), "utf8")) as {
    engineVersion: string;
    scenarios: (ScoreFingerprint060 & { name: string })[];
  };
const golden = read("scores-0.7.1.json");
const before = new Map(read("scores-0.7.0.json").scenarios.map((scenario) => [scenario.name, scenario]));
const recorded = new Map(golden.scenarios.map((scenario) => [scenario.name, scenario]));

const scoresOf = (scenario: ScoreScenario): ScoreFingerprint060 => {
  const computation = computeAnalysis(scenario.build());
  return fingerprint060(computation.scores, new Set(computation.scoringResults.map((result) => result.metricId)));
};

describe.skip("every score equals what engine 0.7.1 produced", () => {
  it("compares the scenarios that were recorded — all of them, and no others", () => {
    expect(golden.engineVersion).toBe("0.7.1");
    expect(ENGINE_VERSION).toBe("0.9.0"); // the record is 0.7.1's
    expect(SCORE_SCENARIOS_070.map((scenario) => scenario.name).sort()).toEqual([...recorded.keys()].sort());
    expect(SCORE_SCENARIOS_070.length).toBe(246);
  });

  it("moved scores of analyses with side landmarks, and of no other", () => {
    for (const scenario of SCORE_SCENARIOS_070) {
      const was = before.get(scenario.name)!;
      const now = recorded.get(scenario.name)!;
      if (usesSideLandmarks(scenario)) continue;
      expect(now, scenario.name).toEqual(was);
    }
    const moved = SCORE_SCENARIOS_070.filter((scenario) => usesSideLandmarks(scenario)).filter(
      (scenario) => JSON.stringify(recorded.get(scenario.name)) !== JSON.stringify(before.get(scenario.name)),
    );
    expect(moved.length).toBeGreaterThan(0);
  });

  it("each scenario, bit for bit", () => {
    for (const scenario of SCORE_SCENARIOS_070) {
      // Profile measures were added in 0.8.0; those scenarios are recorded in scores-0.8.0.json.
      if (usesSideLandmarks(scenario)) continue;
      // Front lip-fullness bands were recalibrated in 0.9.0; those scenarios are recorded in scores-0.9.0.json.
      if (usesFrontLandmarks(scenario)) continue;
      const { name: _name, ...expected } = recorded.get(scenario.name)!;
      // 0.8.0 added two inputs (H and Z angle), so the input list is not compared; every score is.
      expect(withoutInputList(scoresOf(scenario)), scenario.name).toEqual(withoutInputList(expected));
    }
  });
});
