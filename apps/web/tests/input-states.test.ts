/**
 * Engine 0.5.2: what an input's state is, what a pillar lists, and what coverage means.
 *
 * None of it may move a score — that is `score-golden.test.ts`. This file is about the things that
 * were meant to change: every input has one state and one sentence, a pillar lists the metrics of a
 * view that has no photograph, and coverage is two figures computed the way the score is.
 */
import { describe, expect, it } from "vitest";
import { buildGrounding } from "../src/ai/grounding";
import { computeAnalysis, createSnapshot } from "@facelab/domain/analysis/compute";
import { ENGINE_VERSION, emptyAnalysis, type Analysis } from "@facelab/domain/analysis/types";
import type { LandmarkSet, ViewType } from "@facelab/domain/landmarks/types";
import { LandmarkResolver } from "@facelab/domain/landmarks/resolver";
import { evaluateMetric, missingLandmarkNames } from "@facelab/domain/metrics/evaluate";
import { ALL_METRICS, METRIC_BY_ID } from "@facelab/domain/metrics/registry";
import type { MetricResult } from "@facelab/domain/metrics/types";
import { coverageLine, describeCoverage } from "@facelab/domain/scoring/describe";
import { computeScores, describeGaps, summariseGaps, viewList } from "@facelab/domain/scoring/engine";
import { BUILT_IN_PROFILES, cloneProfile } from "@facelab/domain/scoring/profiles";
import { plateau } from "@facelab/domain/testing/plateau";
import {
  DEFAULT_TRUST,
  PARTIAL_MODEL_THRESHOLD,
  isPresentState,
  type Contribution,
  type InputState,
  type ScoreReport,
  type ScoringProfile,
} from "@facelab/domain/scoring/types";
import { analysisToMarkdown, metricsToCsv } from "../src/lib/export";
import { frontResolver, frontSet, sideSet } from "@facelab/domain/testing/fixtures";

const psl = () => plateau(cloneProfile(BUILT_IN_PROFILES.find((profile) => profile.id === "psl")!));

const image = (role: ViewType): Analysis["images"][number] => ({
  id: `image-${role}`,
  blobId: `blob-${role}`,
  role,
  width: 1000,
  height: 1200,
  mimeType: "image/jpeg",
  sizeBytes: 1,
  addedAt: 1,
  transform: { rotation: 0 },
});

const analysisWith = (
  sets: Analysis["landmarkSets"],
  images?: ViewType[],
  profile: ScoringProfile = psl(),
): Analysis => {
  const analysis = emptyAnalysis("input-states", profile);
  analysis.landmarkSets = sets;
  analysis.images = (images ?? (Object.keys(sets) as ViewType[])).map(image);
  return analysis;
};

const without = (set: LandmarkSet, ids: string[]): LandmarkSet => ({
  ...set,
  points: Object.fromEntries(Object.entries(set.points).filter(([id]) => !ids.includes(id))),
});

const everyContribution = (report: ScoreReport): Contribution[] =>
  [...report.pillars, ...report.regions].flatMap((owner) => owner.contributions);
const pillarOf = (report: ScoreReport, id: string) => report.pillars.find((pillar) => pillar.id === id)!;
const statesOf = (contributions: readonly Contribution[]): Record<string, number> =>
  contributions.reduce<Record<string, number>>(
    (count, c) => ({ ...count, [c.state ?? "none"]: (count[c.state ?? "none"] ?? 0) + 1 }),
    {},
  );

const scoresOf = (analysis: Analysis) => computeAnalysis(analysis).scores;

// --------------------------------------------------------------------------------------- states

describe("every input is in exactly one state", () => {
  const cases: [string, Analysis][] = [
    ["no landmarks", analysisWith({})],
    ["front only", analysisWith({ front: frontSet() })],
    ["front and side", analysisWith({ front: frontSet(), side: sideSet() })],
    [
      "half of the front points",
      analysisWith({ front: frontSet(Object.keys(frontSet().points).filter((_, index) => index % 2 === 0)) }),
    ],
  ];

  it.each(cases)("%s: a state on every contribution, and it agrees with `present`", (_name, analysis) => {
    const contributions = everyContribution(scoresOf(analysis));
    expect(contributions.length).toBeGreaterThan(90);
    for (const c of contributions) {
      expect(c.state, `${c.kind}:${c.id}`).toBeDefined();
      expect(isPresentState(c.state!), `${c.kind}:${c.id} is ${c.state}`).toBe(c.present);
      // An absent input says what is missing; a present one has nothing to explain.
      expect(Boolean(c.reason), `${c.kind}:${c.id}`).toBe(!c.present);
      if (c.reason) expect(c.reason).toMatch(/^[A-Z].*\.$/);
    }
  });

  it.each(cases)("%s: the same input has the same state and sentence wherever it is used", (_name, analysis) => {
    const report = scoresOf(analysis);
    const seen = new Map<string, string>();
    for (const c of everyContribution(report)) {
      const key = `${c.kind}:${c.id}`;
      const value = `${c.state}|${c.reason ?? ""}`;
      expect(seen.get(key) ?? value, key).toBe(value);
      seen.set(key, value);
    }
    // … and the missing list repeats it, not a wording of its own.
    for (const item of report.missing) expect(`${item.state}|${item.reason}`).toBe(seen.get(`${item.kind}:${item.id}`));
  });

  it("says no-view when the photograph was never added, and which photograph would do", () => {
    const report = scoresOf(analysisWith({ front: frontSet() }));
    const side = pillarOf(report, "harmony.side");
    expect(statesOf(side.contributions)).toEqual({ "no-view": 21 });
    for (const c of side.contributions) {
      expect(c.reason).toBe("Needs a side photograph.");
      expect(c.views).toEqual(["side"]);
      expect(c.score).toBeNull();
    }
    // With nothing at all, a metric that can be read from two views names both.
    const nothing = scoresOf(analysisWith({}));
    const reasons = new Set(
      everyContribution(nothing)
        .filter((c) => c.state === "no-view")
        .map((c) => c.reason),
    );
    expect([...reasons].sort()).toEqual([
      "Needs a front or three-quarter photograph.",
      "Needs a front photograph.",
      "Needs a side photograph.",
    ]);
  });

  it("says missing-landmark — not no-view — for a photograph nobody has marked yet", () => {
    const marked = scoresOf(analysisWith({ front: frontSet() }, ["front"]));
    const unmarked = scoresOf(analysisWith({ front: frontSet() }, ["front", "side"]));
    expect(statesOf(pillarOf(marked, "harmony.side").contributions)).toEqual({ "no-view": 21 });
    const side = pillarOf(unmarked, "harmony.side");
    expect(statesOf(side.contributions)).toEqual({ "missing-landmark": 21 });
    expect(new Set(side.contributions.map((c) => c.reason))).toEqual(
      new Set(["No landmarks on the side photograph yet."]),
    );
    // The advice differs; the score does not.
    expect(unmarked.raw).toBe(marked.raw);
    expect(unmarked.gaps!.map((gap) => gap.action)).toContain(
      "Place the missing landmarks: 32 inputs have no value yet.",
    );
    expect(marked.gaps!.map((gap) => gap.action)).toContain("Add a side photograph: 32 inputs need one.");
  });

  it("names the landmarks that are not placed", () => {
    const report = scoresOf(analysisWith({ front: frontSet(), side: without(sideSet(), ["gonion.l", "gonion.r"]) }));
    const gonial = report.missing.filter((item) => item.label === "Gonial angle");
    expect(gonial.length).toBeGreaterThan(0);
    for (const item of gonial) {
      expect(item.state).toBe("missing-landmark");
      // A profile shows one side of the face: the pair is one landmark there, and either will do.
      expect(item.reason).toBe("Not placed on the side image: Gonion.");
    }
    // Everything on the side image that does not read the gonion is still measured.
    const side = pillarOf(report, "harmony.side");
    expect(side.contributions.filter((c) => c.present).length).toBeGreaterThan(10);
  });

  it("on a profile, does not ask for the side of the face that is not in view", () => {
    // One gonion is placed, the condylion is not: only the condylion is asked for.
    const def = METRIC_BY_ID["profile.gonialAngle"];
    const oneSide = evaluateMetric(
      def,
      new LandmarkResolver(without(sideSet(), ["gonion.r", "condylion"]), { width: 1000, height: 1200 }),
      { view: "side" },
    );
    expect(oneSide.value).toBeNull();
    expect(oneSide.missingSources).toEqual(["condylion"]);
    expect(missingLandmarkNames(oneSide.missingSources!, "side")).toEqual(["Condylion"]);

    // Neither gonion: the pair is named once, without a side.
    const neither = evaluateMetric(
      def,
      new LandmarkResolver(without(sideSet(), ["gonion.l", "gonion.r"]), { width: 1000, height: 1200 }),
      { view: "side" },
    );
    expect(neither.missingSources).toEqual(["gonion.l", "gonion.r"]);
    expect(missingLandmarkNames(neither.missingSources!, "side")).toEqual(["Gonion"]);

    // On a front photograph both sides are in view, and both are named.
    expect(missingLandmarkNames(["gonion.l", "gonion.r", "menton"], "front")).toEqual([
      "Left gonion",
      "Right gonion",
      "Menton",
    ]);
    expect(missingLandmarkNames(["gonion.l", "gonion.r", "menton"], "threeQuarter")).toEqual([
      "Left gonion",
      "Right gonion",
      "Menton",
    ]);
  });

  it("holds for the whole registry that a side metric reads whichever side is placed", () => {
    // The sentence above is only true if no side metric needs both halves of a pair.
    const paired = ALL_METRICS.filter(
      (def) => def.views.includes("side") && def.sources.some((id) => /\.[lr]$/.test(id)),
    );
    expect(paired.length).toBeGreaterThan(10);
    const bases = [
      ...new Set(
        paired.flatMap((def) => def.sources.filter((id) => /\.[lr]$/.test(id)).map((id) => id.replace(/\.[lr]$/, ""))),
      ),
    ];
    const whole = new LandmarkResolver(sideSet(), { width: 1000, height: 1200 });
    const measurable = paired.filter((def) => evaluateMetric(def, whole, { view: "side" }).value !== null);
    expect(measurable.length).toBe(paired.length);
    for (const dropped of ["l", "r"]) {
      const oneSided = new LandmarkResolver(
        without(
          sideSet(),
          bases.map((base) => `${base}.${dropped}`),
        ),
        { width: 1000, height: 1200 },
      );
      const lost = measurable
        .filter((def) => evaluateMetric(def, oneSided, { view: "side" }).value === null)
        .map((def) => def.id);
      expect(lost, `without the .${dropped} side`).toEqual([]);
    }
  });

  it("reports the landmarks a metric reads and lacks only when it has no value", () => {
    const def = METRIC_BY_ID["harmony.intercanthalEyeWidth"];
    const complete = evaluateMetric(def, frontResolver(), { view: "front" });
    expect(complete.value).not.toBeNull();
    expect(complete.missingSources).toBeUndefined();
    const lacking = evaluateMetric(def, frontResolver(def.sources.slice(1) as string[]), { view: "front" });
    expect(lacking.value).toBeNull();
    expect(lacking.missingSources).toEqual([def.sources[0]]);
  });

  it("tells rated from unrated features, and an overridden metric from a measured one", () => {
    const analysis = analysisWith({ front: frontSet() });
    analysis.featureRatings = [{ featureId: "skin.clarity", value: 70, source: "manual", at: 1 }];
    analysis.metricOverrides = { "harmony.intercanthalEyeWidth": { score: 50, at: 1 } };
    const report = scoresOf(analysis);
    const features = pillarOf(report, "features").contributions;
    expect(features.find((c) => c.id === "skin.clarity")!.state).toBe("rated");
    expect(statesOf(features)).toEqual({ rated: 1, unrated: features.length - 1 });
    expect(features.find((c) => c.id === "skin.uniformity")!.reason).toBe("Not rated.");
    const front = pillarOf(report, "harmony.front.balance").contributions;
    expect(front.find((c) => c.id === "harmony.intercanthalEyeWidth")!.state).toBe("overridden");
    expect(front.find((c) => c.id === "harmony.mouthNoseWidth")!.state).toBe("measured");
  });

  it("says not-scored for a value that has no reference to be scored against", () => {
    const profile = plateau(cloneProfile(BUILT_IN_PROFILES[1]));
    const id = "harmony.intercanthalEyeWidth";
    const result: MetricResult = {
      metricId: id,
      label: id,
      category: "harmony.front.balance",
      group: "test",
      view: "front",
      unit: "ratio",
      value: 1.02,
      formatted: "1.02",
      score: null,
      baseScore: null,
      reliability: 1,
      provenance: "measured",
    };
    const report = computeScores({ profile, results: [result], features: [] });
    const contribution = pillarOf(report, "harmony.front.balance").contributions.find((c) => c.id === id)!;
    expect(contribution.state).toBe("not-scored");
    expect(contribution.reason).toBe("Has a value, but no reference to score it against.");
    expect(contribution.present).toBe(false);
  });
});

// -------------------------------------------------------------------------------------- pillars

describe("a pillar lists every input the profile asks for", () => {
  it("lists the metrics of a view without a photograph, which used to be in no pillar at all", () => {
    const report = scoresOf(analysisWith({ front: frontSet() }));
    const count = (id: string) => {
      const pillar = pillarOf(report, id);
      return [pillar.contributions.filter((c) => c.present).length, pillar.contributions.length];
    };
    // present / asked for
    expect(count("harmony.front.balance")).toEqual([43, 43]);
    expect(count("harmony.side")).toEqual([0, 21]); // was 0 / 0: an empty pillar that showed nothing
    expect(count("symmetry")).toEqual([6, 6]);
    expect(count("angularity")).toEqual([7, 13]); // was 7 / 7 and "100 %"
    expect(count("dimorphism")).toEqual([5, 10]); // was 5 / 5 and "100 %"
    // Every metric of the registry is in exactly one pillar of the PSL profile.
    const metrics = report.pillars.flatMap((pillar) =>
      pillar.contributions.filter((c) => c.kind === "metric").map((c) => c.id),
    );
    expect(metrics.sort()).toEqual(ALL_METRICS.map((metric) => metric.id).sort());
  });

  it("the 23 side metrics that used to appear nowhere are now among the missing inputs", () => {
    const report = scoresOf(analysisWith({ front: frontSet() }));
    const noView = report.missing.filter((item) => item.state === "no-view");
    expect(noView).toHaveLength(32);
    const namedByARegion = noView.filter((item) => item.usedBy!.some((usage) => usage.layer === "region"));
    expect(namedByARegion).toHaveLength(9); // these were listed before, as "Missing landmarks"
    expect(noView.length - namedByARegion.length).toBe(23); // these were not listed anywhere
    for (const item of noView) expect(item.usedBy!.some((usage) => usage.layer === "pillar")).toBe(true);
  });

  it("does not list a metric the profile gives no weight, nor the metrics of a category it has switched off", () => {
    const profile = psl();
    profile.metricWeights = { "harmony.intercanthalEyeWidth": 0 };
    profile.categories = profile.categories.map((category) =>
      category.id === "dimorphism" ? { ...category, enabled: false } : category,
    );
    for (const region of profile.regions) delete region.metrics["harmony.intercanthalEyeWidth"];
    const report = scoresOf(analysisWith({ front: frontSet() }, undefined, profile));
    expect(report.pillars.map((pillar) => pillar.id)).not.toContain("dimorphism");
    expect(everyContribution(report).some((c) => c.id === "harmony.intercanthalEyeWidth")).toBe(false);
    expect(pillarOf(report, "harmony.front.balance").contributions).toHaveLength(42);
  });

  it("keeps the evaluated metrics first and in their old order; what it adds comes after them", () => {
    const computation = computeAnalysis(analysisWith({ front: frontSet() }));
    const evaluated = computation.scoringResults
      .filter((result) => result.category === "angularity")
      .map((result) => result.metricId);
    const listed = pillarOf(computation.scores, "angularity").contributions.map((c) => c.id);
    expect(listed.slice(0, evaluated.length)).toEqual(evaluated);
    expect(listed.slice(evaluated.length).every((id) => !evaluated.includes(id))).toBe(true);
  });
});

// ------------------------------------------------------------------------------------- penalize

describe("penalize: since 0.6.0 a pillar penalises what a region penalises (D2)", () => {
  const penalising = (penalty: number) => {
    const profile = psl();
    profile.missingData = "penalize";
    profile.missingPenalty = penalty;
    return profile;
  };

  it("penalises the metrics of a view that has no photograph: the pillar scores the penalty", () => {
    const report = scoresOf(analysisWith({ front: frontSet() }, undefined, penalising(0)));
    // The 19 listed side metrics are penalised, so this pillar scores the penalty: 0.
    expect(pillarOf(report, "harmony.side").score).toBe(0);
    // Angularity: 7 measured front metrics and 6 listed side metrics, now penalised too.
    const renormalised = scoresOf(analysisWith({ front: frontSet() }));
    expect(pillarOf(report, "angularity").score!).toBeLessThan(pillarOf(renormalised, "angularity").score!);
  });

  it("…whether the photograph is missing or merely unmarked", () => {
    const missing = scoresOf(analysisWith({ front: frontSet() }, ["front"], penalising(0)));
    const unmarked = scoresOf(analysisWith({ front: frontSet() }, ["front", "side"], penalising(0)));
    expect(unmarked.raw).toBe(missing.raw);
    expect(unmarked.pillars.map((pillar) => pillar.score)).toEqual(missing.pillars.map((pillar) => pillar.score));
  });

  it("a profile may exempt a photograph that was never added — not one that was added and not marked", () => {
    const exempting = () => ({ ...penalising(0), penalizeMissingViews: false });
    const missing = scoresOf(analysisWith({ front: frontSet() }, ["front"], exempting()));
    const unmarked = scoresOf(analysisWith({ front: frontSet() }, ["front", "side"], exempting()));
    expect(pillarOf(missing, "harmony.side").score).toBeNull();
    expect(pillarOf(unmarked, "harmony.side").score).toBe(0);
    expect(missing.raw!).toBeGreaterThan(unmarked.raw!);
  });

  it("still penalises a point that is missing on a view that has landmarks", () => {
    const half = Object.keys(frontSet().points).filter((_, index) => index % 2 === 0);
    const renormalised = scoresOf(analysisWith({ front: frontSet(half) }));
    const penalised = scoresOf(analysisWith({ front: frontSet(half) }, undefined, penalising(0)));
    const front = (report: ScoreReport) => pillarOf(report, "harmony.front.balance");
    expect(front(penalised).contributions.some((c) => c.state === "missing-landmark")).toBe(true);
    expect(front(penalised).score!).toBeLessThan(front(renormalised).score!);
  });

  it("still penalises every absent input a region names, a missing photograph included", () => {
    const renormalised = scoresOf(analysisWith({ front: frontSet() }));
    const penalised = scoresOf(analysisWith({ front: frontSet() }, undefined, penalising(0)));
    const chin = (report: ScoreReport) => report.regions.find((region) => region.id === "chin")!;
    expect(chin(penalised).contributions.some((c) => c.state === "no-view")).toBe(true);
    expect(chin(penalised).score!).toBeLessThan(chin(renormalised).score!);
  });

  it("says in the explanation which absent inputs the policy reaches", () => {
    const report = scoresOf(analysisWith({ front: frontSet() }, undefined, penalising(40)));
    expect(report.explanation.join(" ")).toContain("also inputs whose photograph was never added");
    const exempt = scoresOf(
      analysisWith({ front: frontSet() }, undefined, { ...penalising(40), penalizeMissingViews: false }),
    );
    expect(exempt.explanation.join(" ")).toContain("except inputs whose photograph was never added");
  });
});

// ------------------------------------------------------------------------------------- coverage

/**
 * A model small enough to check by hand. Weights are the plain numbers: no reliability weighting,
 * every trust weight 1.
 *
 *   pillar "front harmony"  (weight 2):  A (1) measured,  B (3) on the front photograph, no value
 *   pillar "side harmony"   (weight 1):  S (2) no side photograph
 *   region "r"              (weight 1):  A (1) measured,  S (3) no side photograph
 *   layers: pillars 0.25, regions 0.75
 */
const A = "harmony.intercanthalEyeWidth";
const B = "harmony.mouthNoseWidth";
const S = ALL_METRICS.find((metric) => metric.category === "harmony.side")!.id;

const smallProfile = (): ScoringProfile => ({
  ...plateau(cloneProfile(BUILT_IN_PROFILES[1])),
  categories: [
    { id: "harmony.front.balance", weight: 2, enabled: true, aggregation: "weighted-mean" },
    { id: "harmony.side", weight: 1, enabled: true, aggregation: "weighted-mean" },
  ],
  metricWeights: { ...Object.fromEntries(ALL_METRICS.map((metric) => [metric.id, 0])), [A]: 1, [B]: 3, [S]: 2 },
  featureWeights: {},
  regions: [
    { id: "r", label: "R", description: "", metrics: { [A]: 1, [S]: 3 }, features: {}, weight: 1, enabled: true },
  ],
  layers: { pillars: 0.25, regions: 0.75 },
  trustWeights: DEFAULT_TRUST,
  reliabilityWeighting: false,
});

const result = (id: string, score: number | null): MetricResult => ({
  metricId: id,
  label: id,
  category: METRIC_BY_ID[id].category,
  group: "test",
  view: METRIC_BY_ID[id].views[0],
  unit: "ratio",
  value: score,
  formatted: score === null ? "—" : String(score),
  score,
  baseScore: score,
  reliability: 1,
  provenance: "measured",
});

const smallReport = (profile = smallProfile()) =>
  computeScores({ profile, results: [result(A, 80), result(B, null)], features: [], availableViews: ["front"] });

describe("coverage is computed the way the score is", () => {
  it("model coverage: each pillar and region by its own inputs, weighted and blended like their scores", () => {
    const report = smallReport();
    expect(Object.fromEntries(report.pillars.map((pillar) => [pillar.id, pillar.coverage]))).toEqual({
      "harmony.front.balance": 1 / 4, // A of A + B
      "harmony.side": 0, // nothing of S
    });
    expect(report.regions[0].coverage).toBe(1 / 4); // A of A + S
    expect(report.layerCoverage).toEqual({ pillars: (2 * (1 / 4) + 1 * 0) / 3, regions: 1 / 4 });
    expect(report.coverage).toBeCloseTo(0.25 * (1 / 6) + 0.75 * (1 / 4), 12); // 0.2292
  });

  it("photo coverage: the same, without the inputs whose photograph was never added", () => {
    const report = smallReport();
    expect(Object.fromEntries(report.pillars.map((pillar) => [pillar.id, pillar.photoCoverage]))).toEqual({
      "harmony.front.balance": 1 / 4, // B is on a photograph that exists: it still counts
      "harmony.side": 0, // nothing left to weigh; the layer leaves this pillar out
    });
    expect(report.regions[0].photoCoverage).toBe(1); // S left out: A of A
    // Pillar layer: only "front harmony" has inputs left → 1/4. Region layer: 1.
    expect(report.photoCoverage).toBeCloseTo(0.25 * (1 / 4) + 0.75 * 1, 12); // 0.8125
    expect(report.photoCoverage!).toBeGreaterThan(report.coverage);
  });

  it("an input counts where it is used: the order of pillars, regions and their inputs changes nothing", () => {
    const profile = psl();
    const reversed = psl();
    reversed.categories = [...reversed.categories].reverse();
    reversed.regions = [...reversed.regions].reverse().map((region) => ({
      ...region,
      metrics: Object.fromEntries(Object.entries(region.metrics).reverse()),
      features: Object.fromEntries(Object.entries(region.features).reverse()),
    }));
    for (const sets of [{ front: frontSet() }, { front: frontSet(), side: sideSet() }]) {
      const one = scoresOf(analysisWith(sets, undefined, profile));
      const other = scoresOf(analysisWith(sets, undefined, reversed));
      // The figure of 0.5.1 kept one weight per input — the last place that used it — and so depended on this order.
      expect(other.coverage).toBeCloseTo(one.coverage, 12);
      expect(other.photoCoverage!).toBeCloseTo(one.photoCoverage!, 12);
    }
  });

  it("a layer the profile gives no weight does not count, and a model without inputs covers nothing", () => {
    const pillarsOnly = smallProfile();
    pillarsOnly.layers = { pillars: 1, regions: 0 };
    expect(smallReport(pillarsOnly).coverage).toBeCloseTo(1 / 6, 12);
    const regionsOnly = smallProfile();
    regionsOnly.layers = { pillars: 0, regions: 1 };
    expect(smallReport(regionsOnly).coverage).toBeCloseTo(1 / 4, 12);
    const empty = smallProfile();
    empty.metricWeights = Object.fromEntries(ALL_METRICS.map((metric) => [metric.id, 0]));
    empty.regions = [];
    const report = smallReport(empty);
    expect([report.coverage, report.photoCoverage, report.layerCoverage]).toEqual([
      0,
      0,
      { pillars: null, regions: null },
    ]);
  });

  it("is 1 when everything the profile asks for has a score, and both figures agree when every view is there", () => {
    const profile = smallProfile();
    const full = computeScores({
      profile,
      results: [result(A, 80), result(B, 60), result(S, 70)],
      features: [],
      availableViews: ["front", "side"],
    });
    expect([full.coverage, full.photoCoverage, full.partial]).toEqual([1, 1, false]);
    expect(full.gaps).toEqual([]);
    const both = scoresOf(analysisWith({ front: frontSet(), side: sideSet() }));
    expect(both.photoCoverage).toBe(both.coverage);
  });

  it("stores both figures in a snapshot", () => {
    const analysis = analysisWith({ front: frontSet() });
    const computation = computeAnalysis(analysis);
    const snapshot = createSnapshot(analysis, computation);
    expect(snapshot.engineVersion).toBe("0.9.3");
    expect(snapshot.summary.coverage).toBe(computation.scores.coverage);
    expect(snapshot.summary.photoCoverage).toBe(computation.scores.photoCoverage);
  });
});

// ---------------------------------------------------------------------------- partial + sentences

describe("a score that rests on part of the model says so", () => {
  it("is partial whenever an input is missing — and the score is the score it would be without the label", () => {
    const report = scoresOf(analysisWith({ front: frontSet() }));
    expect(report.partial).toBe(true);
    expect(report.basis).toEqual({ scored: 61, asked: 125 });
    expect(report.raw).toBeCloseTo(95.209, 2);
    expect(report.display).toBe(9.57);
    expect(describeCoverage(report).note).toBe(
      "Partial: the score rests on 61 of the 125 inputs the profile asks for — 32 inputs need a side photograph, 32 features are not rated.",
    );
    expect(coverageLine(report)).toBe("55% of the model · 71% of the supplied photographs");
  });

  it("is not partial without a score; a report stored before 0.6.0 is partial below the threshold", () => {
    expect(scoresOf(analysisWith({})).partial).toBe(false);
    expect(PARTIAL_MODEL_THRESHOLD).toBe(0.8);
    const at = (coverage: number) => describeCoverage({ coverage, raw: 80 }).partial;
    expect([at(0.79), at(0.8), at(1)]).toEqual([true, false, false]);
    expect(describeCoverage({ coverage: 0.3, raw: null }).partial).toBe(false);
  });

  it("groups what is missing by what would supply it, largest first within a kind", () => {
    const nothing = scoresOf(analysisWith({}));
    expect(nothing.gaps!.map((gap) => [gap.state, gap.count, gap.views ?? null])).toEqual([
      ["no-view", 44, ["front", "threeQuarter"]],
      ["no-view", 32, ["side"]],
      ["no-view", 17, ["front"]],
      ["unrated", 32, null],
    ]);
    expect(nothing.gaps!.map((gap) => gap.action)).toEqual([
      "Add a front or three-quarter photograph: 44 inputs need one.",
      "Add a side photograph: 32 inputs need one.",
      "Add a front photograph: 17 inputs need one.",
      "Rate the features: 32 features are not rated.",
    ]);
    expect(nothing.gaps!.reduce((sum, gap) => sum + gap.count, 0)).toBe(nothing.missing.length);
  });

  it("uses the singular for one", () => {
    const gaps = summariseGaps([
      { id: "a", label: "A", weight: 1, reason: "", kind: "metric", state: "no-view", views: ["side"] },
      { id: "b", label: "B", weight: 1, reason: "", kind: "metric", state: "missing-landmark", views: ["front"] },
      { id: "c", label: "C", weight: 1, reason: "", kind: "feature", state: "unrated" },
    ]);
    expect(gaps.map((gap) => gap.action)).toEqual([
      "Add a side photograph: 1 input needs one.",
      "Place the missing landmarks: 1 input has no value yet.",
      "Rate the features: 1 feature is not rated.",
    ]);
    expect(describeGaps(gaps)).toBe(
      "1 input needs a side photograph, 1 input is missing landmarks, 1 feature is not rated",
    );
    expect([
      viewList(["side"]),
      viewList(["front", "threeQuarter"]),
      viewList(["front", "threeQuarter", "side"]),
    ]).toEqual(["side", "front or three-quarter", "front, three-quarter or side"]);
  });

  it("reads a report stored before 0.5.2 without inventing what it does not hold", () => {
    // What a snapshot of 0.5.1 has: one coverage figure, reasons as phrases, no states.
    const stored = { coverage: 0.61, raw: 92.7 };
    const described = describeCoverage(stored);
    expect(described).toMatchObject({ model: "61%", photo: null, partial: true, actions: [] });
    expect(described.note).toBe("Partial model: 61% of it was evaluated.");
    expect(coverageLine(stored)).toBe("61% of the model");
    expect(
      summariseGaps([{ id: "x", label: "X", weight: 1, reason: "Missing landmarks", kind: "metric" }])[0].state,
    ).toBe("missing-landmark");
  });

  it("says it in the explanation, the AI grounding and the Markdown export — in the same words", () => {
    const analysis = analysisWith({ front: frontSet() });
    const computation = computeAnalysis(analysis);
    const sentence = "32 inputs need a side photograph, 32 features are not rated";
    expect(computation.scores.explanation.join("\n")).toContain(
      `Partial: some inputs the profile asks for have no score. Not evaluated: ${sentence}.`,
    );

    const grounding = buildGrounding(analysis, computation);
    expect(grounding).toContain("model coverage 55%; photo coverage 71%.");
    expect(grounding).toContain(
      "The score rests on: from 61 of 125 inputs · 32 need a side photograph · 32 features not rated.",
    );
    expect(grounding).toContain(
      `Partial: the score rests on 61 of the 125 inputs the profile asks for — ${sentence}. Say so whenever you quote the overall score`,
    );
    expect(grounding).toContain("  * Add a side photograph: 32 inputs need one.");
    expect(grounding).toMatch(/- Gonial angle \[[a-zA-Z.]+\]: Needs a side photograph\./);

    const markdown = analysisToMarkdown(analysis, computation);
    expect(markdown).toContain("- Coverage: 55% of the model · 71% of the supplied photographs");
    expect(markdown).toContain("- Rests on: from 61 of 125 inputs · 32 need a side photograph · 32 features not rated");
    expect(markdown).toContain(
      `- **Partial: the score rests on 61 of the 125 inputs the profile asks for — ${sentence}.**`,
    );
    expect(markdown).toContain("## Missing inputs (64)");
    expect(markdown).toMatch(/\| Gonial angle \| [a-zA-Z.]+ \| No photograph \| Needs a side photograph\. \|/);
  });
});

// ------------------------------------------------------------------------------ custom metrics

describe("custom metrics are shown and not scored — and say so", () => {
  const withCustom = () => {
    const analysis = analysisWith({ front: frontSet() });
    analysis.customMetrics = [
      {
        id: "custom.band",
        name: "Face width to height",
        description: "",
        formula: "dist(zygion.l, zygion.r) / dist(trichion, menton)",
        category: "custom",
        group: "custom",
        unit: "ratio",
        views: ["front"],
        reference: { kind: "band", min: 0.7, max: 0.8, evidence: "heuristic" },
        weight: 1,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "custom.plain",
        name: "Mouth to face width",
        description: "",
        formula: "dist(chelion.l, chelion.r) / dist(zygion.l, zygion.r)",
        category: "custom",
        group: "custom",
        unit: "ratio",
        views: ["front"],
        weight: 1,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "custom.broken",
        name: "Reads a landmark that does not exist",
        description: "",
        formula: "dist(no.such.point, menton)",
        category: "custom",
        group: "custom",
        unit: "ratio",
        views: ["front"],
        weight: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    return analysis;
  };

  it("lists them as not scored, with their values", () => {
    const computation = computeAnalysis(withCustom());
    const listed = computation.scores.notScored!;
    expect(listed.map((item) => item.id)).toEqual(["custom.band", "custom.plain", "custom.broken"]);
    for (const item of listed)
      expect(item.reason).toContain("No profile gives them weight, so they cannot change a score");
    expect(listed[0].formattedValue).toMatch(/^\d/);
    expect(listed[1].formattedValue).toMatch(/^\d/);
    expect(listed[2].formattedValue).toBeUndefined(); // no value to show; still listed, still not scored
    // One of them has a reference band and therefore a score of its own — which goes nowhere.
    expect(computation.customResults.find((custom) => custom.metricId === "custom.band")!.score).not.toBeNull();
  });

  it("they are in no pillar, in no region, not among the missing inputs, and change no score", () => {
    const withThem = computeAnalysis(withCustom()).scores;
    const withoutThem = scoresOf(analysisWith({ front: frontSet() }));
    expect(everyContribution(withThem).some((c) => c.id.startsWith("custom."))).toBe(false);
    expect(withThem.missing.some((item) => item.id.startsWith("custom."))).toBe(false);
    expect(withThem.raw).toBe(withoutThem.raw);
    expect(withThem.coverage).toBe(withoutThem.coverage);
    expect(withoutThem.notScored).toEqual([]);
  });

  it("says so to the assistant and in the exports", () => {
    const analysis = withCustom();
    const computation = computeAnalysis(analysis);
    const grounding = buildGrounding(analysis, computation);
    expect(grounding).toContain("COMPUTED BUT NOT SCORED (these cannot have influenced any score)");
    expect(grounding).toMatch(
      /- Face width to height \[custom\.band\] = [\d.]+: Custom metrics are shown for reference\./,
    );
    expect(analysisToMarkdown(analysis, computation)).toContain("## Computed, not scored");
    const csv = metricsToCsv(analysis, computation).split("\n");
    const header = csv.find((line) => line.startsWith("metric_id"))!.split(",");
    expect(header.slice(-2)).toEqual(["measured_on", "state"]);
    expect(header.indexOf("view")).toBe(3); // the columns that existed keep their positions
    const row = csv.find((line) => line.startsWith("custom.band"))!.split(",");
    expect(row[row.length - 1]).toBe("not-scored");
  });
});

// ------------------------------------------------------------------------------- source view

describe("a result keeps the photograph it was measured on", () => {
  const threeQuarter = (): LandmarkSet => ({ ...frontSet(), view: "threeQuarter" });

  it("files a front metric read from a three-quarter image under front, and says where it was measured", () => {
    const computation = computeAnalysis(analysisWith({ threeQuarter: threeQuarter() }));
    const fromThreeQuarter = computation.scoringResults.filter((scored) => scored.sourceView === "threeQuarter");
    expect(fromThreeQuarter).toHaveLength(44); // every metric that can be read from a three-quarter image
    for (const scored of fromThreeQuarter) {
      expect(scored.view).toBe("front"); // grouping and filters see what they saw before
      expect(METRIC_BY_ID[scored.metricId].views).toContain("threeQuarter");
    }
    // The per-view results are untouched: they were always filed under the image they came from.
    expect(
      computation.resultsByView.threeQuarter.every(
        (perView) => perView.view === "threeQuarter" && perView.sourceView === undefined,
      ),
    ).toBe(true);
  });

  it("leaves the field out when the value came from the metric's own view", () => {
    const front = computeAnalysis(analysisWith({ front: frontSet() }));
    expect(front.scoringResults.some((scored) => scored.sourceView !== undefined)).toBe(false);
    // With both images the canonical one is used, as before.
    const both = computeAnalysis(analysisWith({ front: frontSet(), threeQuarter: threeQuarter() }));
    expect(both.scoringResults.some((scored) => scored.sourceView !== undefined)).toBe(false);
  });

  it("tells the assistant and the CSV which image a value came from", () => {
    const analysis = analysisWith({ threeQuarter: threeQuarter() });
    const computation = computeAnalysis(analysis);
    expect(buildGrounding(analysis, computation)).toContain(
      "measured on the three-quarter image (a front-view metric)",
    );
    const csv = metricsToCsv(analysis, computation).split("\n");
    const header = csv.find((line) => line.startsWith("metric_id"))!.split(",");
    const row = csv.find((line) => line.startsWith("harmony.intercanthalEyeWidth"))!.split(",");
    expect(row[header.indexOf("view")]).toBe("front");
    expect(row[header.indexOf("measured_on")]).toBe("threeQuarter");
    expect(row[header.indexOf("state")]).toBe("measured");
  });

  it("names the image in the sentence about a missing landmark", () => {
    const report = scoresOf(
      analysisWith({ threeQuarter: without(threeQuarter(), ["endocanthion.l", "endocanthion.r"]) }),
    );
    const reasons = report.missing.filter((item) => item.state === "missing-landmark").map((item) => item.reason);
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.every((reason) => reason.startsWith("Not placed on the three-quarter image: "))).toBe(true);
  });
});

describe("engine version", () => {
  it("is 0.9.3 (0.6.0 moved scores under penalize only, D2); every input still has one of these states", () => {
    expect(ENGINE_VERSION).toBe("0.9.3");
    const states: InputState[] = [
      "measured",
      "overridden",
      "rated",
      "missing-landmark",
      "no-view",
      "unrated",
      "not-scored",
    ];
    expect(states.filter(isPresentState)).toEqual(["measured", "overridden", "rated"]);
  });
});
