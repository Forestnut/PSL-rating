/**
 * No score moved.
 *
 * `golden/scores-0.5.1.json` holds a fingerprint of every score engine 0.5.1 produced for the
 * scenarios in `score-scenarios.ts`: three built-in profiles × six policies (as shipped, two
 * `penalize` variants, geometric, trimmed mean, non-unit trust weights) × ten landmark situations,
 * plus rated features, overrides and custom metrics. It was recorded by running these scenarios in a
 * clean checkout of the commit named in the file — the last one with engine 0.5.1.
 *
 * A fingerprint is exact — numbers are compared bit for bit, not rounded — and covers the overall
 * score, both layers, every pillar and region, and every input that has a score with its weight.
 *
 * The file is a record and is never regenerated. An engine version that is *meant* to change a score
 * gets its own file and its own test; this one keeps saying what 0.5.1 produced.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { computeAnalysis } from "../src/analysis/compute";
import {
  POLICY_CASES,
  PROFILE_IDS,
  SCORE_SCENARIOS,
  fingerprint,
  type ScoreFingerprint,
} from "../testing/score-scenarios";

interface Recorded extends ScoreFingerprint {
  name: string;
  before: { coverage: number; missing: number; absentRows: number; pillarCoverage: Record<string, number> };
}

const golden = JSON.parse(readFileSync(path.join(__dirname, "golden", "scores-0.5.1.json"), "utf8")) as {
  engineVersion: string;
  recordedFromCommit: string;
  scenarios: Recorded[];
};
const recorded = new Map(golden.scenarios.map((scenario) => [scenario.name, scenario]));

const scoresOf = (scenario: (typeof SCORE_SCENARIOS)[number]): ScoreFingerprint => {
  const computation = computeAnalysis(scenario.build());
  return fingerprint(computation.scores, new Set(computation.scoringResults.map((result) => result.metricId)));
};

describe("every score equals what engine 0.5.1 produced", () => {
  it("compares the scenarios that were recorded — all of them, and no others", () => {
    expect(golden.engineVersion).toBe("0.5.1");
    expect(SCORE_SCENARIOS.map((scenario) => scenario.name).sort()).toEqual([...recorded.keys()].sort());
    expect(SCORE_SCENARIOS.length).toBe(216);
  });

  it("the record is not trivial: it holds scores, nulls, penalised and unpenalised cases", () => {
    const overall = golden.scenarios.map((scenario) => scenario.overall[0]);
    expect(overall.filter((raw) => raw === null).length).toBeGreaterThan(0);
    expect(new Set(overall.filter((raw) => raw !== null)).size).toBeGreaterThan(60);
    // The same landmarks score differently under `penalize`: the policy is really exercised.
    const front = (policy: string) => recorded.get(`psl | ${policy} | front | plain`)!.overall[0];
    expect(front("penalize-40")).not.toBe(front("as-shipped"));
    expect(front("penalize-0,no-reliability-weighting")).not.toBe(front("penalize-40"));
    // …and so are the trust weights, through a metric a person overrode (provenance `manual`).
    const busy = (policy: string) => recorded.get(`psl | ${policy} | front | rated+overridden+custom`)!.overall[0];
    expect(busy("trust-weights")).not.toBe(busy("as-shipped"));
  });

  for (const profile of PROFILE_IDS) {
    for (const policy of POLICY_CASES) {
      const scenarios = SCORE_SCENARIOS.filter(
        (scenario) => scenario.profile === profile && scenario.policy === policy.id,
      );
      it(`${profile}, ${policy.id}: ${scenarios.length} scenarios`, () => {
        expect(scenarios.length).toBeGreaterThan(0);
        for (const scenario of scenarios) {
          const { name: _name, before: _before, ...expected } = recorded.get(scenario.name)!;
          expect(scoresOf(scenario), scenario.name).toEqual(expected);
        }
      });
    }
  }
});
