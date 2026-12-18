import { describe, expect, it } from "vitest";
import { buildGrounding } from "../src/ai/grounding";
import { computeAnalysis } from "@facelab/domain/analysis/compute";
import { emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import { collectMissingInputs, computeScores } from "@facelab/domain/scoring/engine";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { plateau } from "@facelab/domain/testing/plateau";
import {
  sharedLabels,
  type Contribution,
  type PillarScore,
  type RegionScore,
  type ScoreReport,
} from "@facelab/domain/scoring/types";
import { frontSet, sideSet } from "@facelab/domain/testing/fixtures";

/**
 * Regression tests for the duplicated "Missing inputs" rows.
 *
 * The PSL profile uses most inputs twice: once in a pillar, once in a region. The engine used to list
 * an absent input once per place and cut the list at 25 rows, so the scoring page showed
 * "Skin clarity" twice, React reported duplicate keys, and "25 gaps" was a row count, not a number
 * of inputs.
 */
const psl = () => plateau(cloneProfile(BUILT_IN_PROFILES.find((profile) => profile.id === "psl")!));

const analysisWith = (sets: Analysis["landmarkSets"]): Analysis => {
  const analysis = emptyAnalysis("missing-inputs", psl());
  analysis.landmarkSets = sets;
  return analysis;
};

const keysOf = (report: ScoreReport) => report.missing.map((item) => `${item.kind}:${item.id}`);

/** One row per absent contribution, however often the input is used. */
const absentRows = (report: ScoreReport) =>
  [...report.pillars, ...report.regions].flatMap((owner) => owner.contributions.filter((c) => !c.present));

/**
 * The rows the engine had before 0.5.2 — what it listed before 0.5.1, one per absent contribution.
 * A pillar then held only metrics that had been evaluated; 0.5.2 also lists the ones that were not
 * (no photograph, or a photograph without landmarks), and those are left out here.
 */
const legacyAbsentRows = (analysis: Analysis) => {
  const computation = computeAnalysis(analysis);
  const evaluated = new Set(computation.scoringResults.map((result) => result.metricId));
  const report = computation.scores;
  return [
    ...report.pillars.flatMap((pillar) =>
      pillar.contributions.filter((c) => !c.present && (c.kind !== "metric" || evaluated.has(c.id))),
    ),
    ...report.regions.flatMap((region) => region.contributions.filter((c) => !c.present)),
  ];
};

const scenarios: [string, Analysis["landmarkSets"]][] = [
  ["front landmarks only", { front: frontSet() }],
  ["front and side landmarks", { front: frontSet(), side: sideSet() }],
  ["no landmarks at all", {}],
];

describe("missing inputs are listed once per input", () => {
  it.each(scenarios)("has no duplicate rows with %s", (_label, sets) => {
    const { scores } = computeAnalysis(analysisWith(sets));
    const keys = keysOf(scores);
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
    // The exact render key used by the scoring and overview pages.
    expect(scores.missing.every((item) => item.kind === "metric" || item.kind === "feature")).toBe(true);
  });

  it.each(scenarios)("lists every absent input, not the first 25 rows, with %s", (_label, sets) => {
    const { scores } = computeAnalysis(analysisWith(sets));
    const expected = new Set(absentRows(scores).map((c) => `${c.kind}:${c.id}`));
    expect(new Set(keysOf(scores))).toEqual(expected);
    expect(scores.missing.length).toBe(expected.size);
  });

  it("reproduces the reported case: inputs used by a pillar and a region were listed twice", () => {
    const { scores } = computeAnalysis(analysisWith({ front: frontSet() }));
    const rows = legacyAbsentRows(analysisWith({ front: frontSet() }));
    // The old list was these rows, heaviest first, cut at 25.
    const legacy = [...rows].sort((a, b) => b.weight - a.weight).slice(0, 25);
    const legacyIds = legacy.map((c) => c.id);
    const duplicated = [...new Set(legacyIds.filter((id, index) => legacyIds.indexOf(id) !== index))].sort();
    expect(duplicated).toEqual(["eyes.aperture", "hair.density", "jaw.definition", "skin.clarity", "skin.uniformity"]);

    for (const id of duplicated) {
      const matches = scores.missing.filter((item) => item.id === id);
      expect(matches).toHaveLength(1);
      // Both places are still reported — nothing about the model is hidden by the merge.
      expect(matches[0].usedBy!.map((usage) => usage.layer).sort()).toEqual(["pillar", "region"]);
    }
  });

  it("names every pillar and region that waits for an input, with the weight it has there", () => {
    const { scores } = computeAnalysis(analysisWith({ front: frontSet() }));
    for (const item of scores.missing) {
      const expected = [
        ...scores.pillars.flatMap((pillar) =>
          pillar.contributions
            .filter((c) => !c.present && c.kind === item.kind && c.id === item.id)
            .map((c) => ({ layer: "pillar", id: pillar.id, label: pillar.label, weight: c.weight })),
        ),
        ...scores.regions.flatMap((region) =>
          region.contributions
            .filter((c) => !c.present && c.kind === item.kind && c.id === item.id)
            .map((c) => ({ layer: "region", id: region.id, label: region.label, weight: c.weight })),
        ),
      ];
      expect(item.usedBy).toEqual(expected);
      expect(item.weight).toBe(Math.max(...expected.map((usage) => usage.weight)));
    }
  });

  it("orders by weight and is deterministic", () => {
    const first = computeAnalysis(analysisWith({ front: frontSet() })).scores.missing;
    const second = computeAnalysis(analysisWith({ front: frontSet() })).scores.missing;
    expect(second).toEqual(first);
    for (let i = 1; i < first.length; i++) expect(first[i - 1].weight).toBeGreaterThanOrEqual(first[i].weight);
  });

  it("does not change any score — and says exactly what 0.5.2 changed about coverage and the list", () => {
    // Scores and the rows that existed before are the figures recorded on the unmodified engine
    // (0.5.0, unchanged in 0.5.1). Every score in full precision: `score-golden.test.ts`.
    //
    // What 0.5.2 changed, on purpose: a pillar now lists the metrics of a view that has no
    // photograph, so more inputs are missing and coverage — now computed per layer — reads lower.
    const frontOnly = computeAnalysis(analysisWith({ front: frontSet() })).scores;
    expect(frontOnly.raw).toBeCloseTo(95.315, 2);
    expect(legacyAbsentRows(analysisWith({ front: frontSet() }))).toHaveLength(65); // as before
    expect(absentRows(frontOnly)).toHaveLength(97); // + 32 side metrics, now listed in their pillars
    expect(frontOnly.missing).toHaveLength(64); // was 41: 23 side metrics used to appear nowhere at all
    expect(frontOnly.coverage).toBeCloseTo(0.5498, 4); // was 0.610
    expect(frontOnly.photoCoverage).toBeCloseTo(0.7114, 4);

    const both = computeAnalysis(analysisWith({ front: frontSet(), side: sideSet() })).scores;
    // 78.54 until engine 0.7.1 corrected the profile geometry (side-view "in front of" was a vertical); 80.52 until 0.8.0 added the H and Z angle.
    expect(both.raw).toBeCloseTo(83.126, 2);
    expect(legacyAbsentRows(analysisWith({ front: frontSet(), side: sideSet() }))).toHaveLength(57);
    expect(absentRows(both)).toHaveLength(57); // every view has landmarks: nothing new to list
    expect(both.missing).toHaveLength(33); // as before
    expect(both.coverage).toBeCloseTo(0.7423, 4); // was 0.740
    expect(both.photoCoverage).toBeCloseTo(0.7423, 4);

    const empty = computeAnalysis(analysisWith({})).scores;
    expect(empty.raw).toBeNull();
    expect(legacyAbsentRows(analysisWith({}))).toHaveLength(97);
    expect(absentRows(empty)).toHaveLength(191); // + all 92 metrics in their pillars
    expect(empty.missing).toHaveLength(126); // was 73: 92 metrics + 32 features
    expect(empty.coverage).toBe(0);
  });
});

describe("collectMissingInputs", () => {
  const contribution = (id: string, kind: Contribution["kind"], present: boolean, weight = 1): Contribution => ({
    id,
    label: id,
    weight,
    score: present ? 50 : null,
    present,
    provenance: "measured",
    reliability: present ? 1 : 0,
    kind,
  });
  const pillar = (id: string, contributions: Contribution[]): PillarScore => ({
    id,
    label: id.toUpperCase(),
    weight: 1,
    score: null,
    coverage: 0,
    aggregation: "weighted-mean",
    contributions,
  });
  const region = (id: string, contributions: Contribution[]): RegionScore => ({
    id,
    label: id.toUpperCase(),
    description: "",
    weight: 1,
    score: null,
    coverage: 0,
    contributions,
    provenanceMix: {},
  });

  it("merges an input used in several places and keeps the largest weight", () => {
    const missing = collectMissingInputs(
      [pillar("p", [contribution("x", "feature", false, 0.5), contribution("present", "metric", true)])],
      [region("r1", [contribution("x", "feature", false, 2)]), region("r2", [contribution("x", "feature", false, 1)])],
      () => "reason",
    );
    expect(missing).toEqual([
      {
        id: "x",
        kind: "feature",
        label: "x",
        weight: 2,
        reason: "reason",
        usedBy: [
          { layer: "pillar", id: "p", label: "P", weight: 0.5 },
          { layer: "region", id: "r1", label: "R1", weight: 2 },
          { layer: "region", id: "r2", label: "R2", weight: 1 },
        ],
      },
    ]);
  });

  it("keeps a metric and a feature apart even if they share an id", () => {
    const missing = collectMissingInputs(
      [pillar("p", [contribution("same", "metric", false), contribution("same", "feature", false)])],
      [],
      (c) => c.kind,
    );
    expect(missing.map((item) => `${item.kind}:${item.id}:${item.reason}`).sort()).toEqual([
      "feature:same:feature",
      "metric:same:metric",
    ]);
  });

  it("returns nothing when everything is present", () => {
    expect(
      collectMissingInputs(
        [pillar("p", [contribution("a", "metric", true)])],
        [region("r", [contribution("a", "metric", true)])],
        () => "x",
      ),
    ).toEqual([]);
  });
});

describe("score explanation", () => {
  it("prints the provenance mix as shares that add up to 100%", () => {
    const analysis = analysisWith({ front: frontSet() });
    analysis.featureRatings = [{ featureId: "skin.clarity", value: 70, source: "ai", at: 1 }];
    const { scores } = computeAnalysis(analysis);
    const line = scores.explanation.find((entry) => entry.startsWith("Provenance mix"))!;
    const shares = [...line.matchAll(/(\d+)%/g)].map((match) => Number(match[1]));
    expect(shares.length).toBeGreaterThan(0);
    // Before the fix this line printed raw weight sums ("measured 5454%, ai 170%").
    for (const share of shares) expect(share).toBeLessThanOrEqual(100);
    expect(Math.abs(shares.reduce((sum, share) => sum + share, 0) - 100)).toBeLessThanOrEqual(shares.length);
  });

  it("describes the missing-data policy the profile actually uses", () => {
    const renormalise = computeScores({ profile: { ...psl(), missingData: "renormalize" }, results: [], features: [] });
    expect(renormalise.explanation.join(" ")).toContain("renormalised away");
    const penalise = computeScores({
      profile: { ...psl(), missingData: "penalize", missingPenalty: 30 },
      results: [],
      features: [],
    });
    expect(penalise.explanation.join(" ")).toContain("score 30/100");
    expect(penalise.explanation.join(" ")).not.toContain("renormalised away");
  });

  it("labels the feature pillar instead of printing its id", () => {
    const { scores } = computeAnalysis(analysisWith({ front: frontSet() }));
    expect(scores.pillars.find((pillar) => pillar.id === "features")?.label).toBe("Features");
  });
});

describe("rows that share a display name", () => {
  it("finds the labels carried by more than one row", () => {
    expect([...sharedLabels([{ label: "a" }, { label: "b" }, { label: "a" }, { label: "a" }])]).toEqual(["a"]);
    expect(sharedLabels([{ label: "a" }, { label: "b" }]).size).toBe(0);
    expect(sharedLabels([]).size).toBe(0);
  });

  it("covers the catalogue's real collisions: distinct inputs, same name", () => {
    // Both views exist but carry no landmarks, so every metric is evaluated and missing.
    const { scores } = computeAnalysis(analysisWith({ front: frontSet([]), side: sideSet([]) }));
    const shared = sharedLabels(scores.missing);
    // "Gonial angle" is profile.gonialAngle (angularity) and dimorphism.gonialAngle (dimorphism).
    expect(shared.has("Gonial angle")).toBe(true);
    for (const label of shared) {
      const rows = scores.missing.filter((item) => item.label === label);
      // Same name, but never the same input: the page shows the id next to these.
      expect(new Set(rows.map((item) => `${item.kind}:${item.id}`)).size).toBe(rows.length);
    }
  });
});

describe("consumers of the missing list", () => {
  it("tells the assistant the total and admits when the list is cut", () => {
    const analysis = analysisWith({});
    const computation = computeAnalysis(analysis);
    const grounding = buildGrounding(analysis, computation);
    const total = computation.scores.missing.length;
    expect(total).toBeGreaterThan(20);
    expect(grounding).toContain(`MISSING INPUTS (${total}; do not invent these)`);
    expect(grounding).toContain(`…and ${total - 20} more inputs that are also missing`);
    const start = grounding.indexOf("MISSING INPUTS");
    const listed = grounding
      .slice(start)
      .split("\n")
      .slice(1)
      .filter((line) => line.startsWith("- ") && !line.startsWith("- …"))
      .slice(0, 20);
    expect(listed).toHaveLength(20);
    // Twenty distinct rows: two inputs can share a display name, so each row carries its id.
    expect(new Set(listed).size).toBe(20);
    for (const line of listed) expect(line).toMatch(/^- .+ \[[a-zA-Z0-9.]+\]: .+\.$/);
  });

  it("lists a custom metric once per view", () => {
    const analysis = analysisWith({ front: frontSet() });
    analysis.customMetrics = [
      {
        id: "custom.test",
        name: "Test ratio",
        description: "",
        formula: "dist(zygion.l, zygion.r) / dist(trichion, menton)",
        category: "custom",
        group: "custom",
        unit: "ratio",
        views: ["front"],
        weight: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const computation = computeAnalysis(analysis);
    expect(computation.resultsByView.front.filter((result) => result.metricId === "custom.test")).toHaveLength(1);
    const ids = computation.resultsByView.front.map((result) => result.metricId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
