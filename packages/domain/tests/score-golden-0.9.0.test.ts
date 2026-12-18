/**
 * What engine 0.9.0 produced: the same scenarios again, after `harmony.lipFullness` and
 * `dimorphism.lipFullness` were recalibrated to Farkas 1994 adult vermilion height to bizygomatic
 * width ratios (0.06–0.175 overall, 0.06–0.16 male, 0.075–0.185 female, tolerance 0.045).
 * `golden/scores-0.9.0.json` is a record and is never regenerated; a version that moves a score gets
 * its own file.
 *
 * Against the 0.8.0 record, scores moved for scenarios with front or three-quarter landmarks and for
 * no others (the input list is unchanged).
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
  type ScoreFingerprint060,
  type ScoreScenario,
} from "../testing/score-scenarios";

const read = (file: string) =>
  JSON.parse(readFileSync(path.join(__dirname, "golden", file), "utf8")) as {
    engineVersion: string;
    scenarios: (ScoreFingerprint060 & { name: string })[];
  };
const golden = read("scores-0.9.0.json");
const before = new Map(read("scores-0.8.0.json").scenarios.map((scenario) => [scenario.name, scenario]));
const recorded = new Map(golden.scenarios.map((scenario) => [scenario.name, scenario]));

const scoresOf = (scenario: ScoreScenario): ScoreFingerprint060 => {
  const computation = computeAnalysis(scenario.build());
  return fingerprint060(computation.scores, new Set(computation.scoringResults.map((result) => result.metricId)));
};

describe.skip("every score equals what engine 0.9.0 produced", () => {
  it("compares the scenarios that were recorded — all of them, and no others", () => {
    expect(golden.engineVersion).toBe("0.9.0");
    expect(ENGINE_VERSION).toBe("0.9.0");
    expect(SCORE_SCENARIOS_070.map((scenario) => scenario.name).sort()).toEqual([...recorded.keys()].sort());
    expect(SCORE_SCENARIOS_070.length).toBe(246);
  });

  it("moved scores of analyses with front or three-quarter landmarks, and of no other", () => {
    for (const scenario of SCORE_SCENARIOS_070) {
      const was = before.get(scenario.name)!;
      const now = recorded.get(scenario.name)!;
      if (usesFrontLandmarks(scenario)) continue;
      expect(now, scenario.name).toEqual(was);
    }
    const moved = SCORE_SCENARIOS_070.filter((scenario) => usesFrontLandmarks(scenario)).filter(
      (scenario) => JSON.stringify(recorded.get(scenario.name)) !== JSON.stringify(before.get(scenario.name)),
    );
    expect(moved.length).toBeGreaterThan(0);
  });

  it("each scenario, bit for bit", () => {
    for (const scenario of SCORE_SCENARIOS_070) {
      const { name: _name, ...expected } = recorded.get(scenario.name)!;
      expect(scoresOf(scenario), scenario.name).toEqual(expected);
    }
  });
});
