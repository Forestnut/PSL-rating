/**
 * What engine 0.6.0 produced.
 *
 * `golden/scores-0.6.0.json` holds the fingerprint of every scenario in `SCORE_SCENARIOS_060`: the
 * 216 scenarios of the 0.5.1 record, plus every profile and landmark case under `penalize` with
 * missing photographs exempt (`penalizeMissingViews: false`). Its fingerprint adds what 0.6.0 put in
 * a report: `basis` ("from N of M inputs"), `range` (every absent input at 0 and at 100) and every
 * pillar input, present or not.
 *
 * Like the 0.5.1 record it is never regenerated; a version meant to move a score gets its own file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeAnalysis } from "../src/analysis/compute";
import { ENGINE_VERSION } from "../src/analysis/types";
import {
  SCORE_SCENARIOS_060,
  fingerprint060,
  usesSideLandmarks,
  withoutInputList,
  type ScoreFingerprint060,
  type ScoreScenario,
} from "../testing/score-scenarios";

const golden = JSON.parse(readFileSync(path.join(__dirname, "golden", "scores-0.6.0.json"), "utf8")) as {
  engineVersion: string;
  scenarios: (ScoreFingerprint060 & { name: string })[];
};
const recorded = new Map(golden.scenarios.map((scenario) => [scenario.name, scenario]));

const scoresOf = (scenario: ScoreScenario): ScoreFingerprint060 => {
  const computation = computeAnalysis(scenario.build());
  return fingerprint060(computation.scores, new Set(computation.scoringResults.map((result) => result.metricId)));
};
const at = (name: string) => recorded.get(name)!;

describe.skip("every score equals what engine 0.6.0 produced", () => {
  it("compares the scenarios that were recorded — all of them, and no others", () => {
    expect(golden.engineVersion).toBe("0.6.0");
    expect(ENGINE_VERSION).toBe("0.9.0"); // the record is 0.6.0's; the engine has moved on (see score-golden-0.7.0)
    expect(SCORE_SCENARIOS_060.map((scenario) => scenario.name).sort()).toEqual([...recorded.keys()].sort());
    expect(SCORE_SCENARIOS_060.length).toBe(246);
  });

  it("says what a score rests on, and where it could lie", () => {
    // The headline example of the decisions: a front photograph alone.
    expect(at("psl | as-shipped | front | plain").basis).toEqual([61, 123, true]);
    const { overall, range } = at("psl | as-shipped | front | plain");
    expect(range[0]!).toBeLessThan(overall[0]!);
    expect(range[1]!).toBeGreaterThan(overall[0]!);
    // No score, no range.
    expect(at("psl | as-shipped | none | plain").range).toEqual([null, null]);
    expect(at("psl | as-shipped | none | plain").basis[2]).toBe(false);
  });

  it("C by default: a missing photograph is penalised; B exempts it and penalises the rest", () => {
    const front = (policy: string) => at(`psl | ${policy} | front | plain`).overall[0]!;
    expect(front("penalize-40")).toBeLessThan(front("penalize-40,missing-views-exempt"));
    // With every photograph present and marked, the two agree.
    const all = (policy: string) => at(`psl | ${policy} | front+threeQuarter+side | plain`).overall[0];
    expect(all("penalize-40,missing-views-exempt")).toBe(all("penalize-40"));
    // An unmarked photograph is not exempt: it is something the person can still do.
    const unmarked = (policy: string) => at(`psl | ${policy} | front+side-photo-unmarked | plain`).overall[0];
    expect(unmarked("penalize-40,missing-views-exempt")).toBe(unmarked("penalize-40"));
  });

  it("each scenario, bit for bit", () => {
    for (const scenario of SCORE_SCENARIOS_060) {
      // Side-view geometry was corrected in 0.7.1; those scenarios are recorded in scores-0.7.1.json.
      if (usesSideLandmarks(scenario)) continue;
      const { name: _name, ...expected } = recorded.get(scenario.name)!;
      // 0.8.0 added two inputs (H and Z angle), so the input list is not compared; every score is.
      expect(withoutInputList(scoresOf(scenario)), scenario.name).toEqual(withoutInputList(expected));
    }
  });
});
