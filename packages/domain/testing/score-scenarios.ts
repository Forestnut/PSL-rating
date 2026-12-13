/**
 * Scoring scenarios with a fingerprint of everything that is a score.
 *
 * Used by `score-golden.test.ts` to show that a change to the engine moved no number: the same
 * scenarios were run through engine 0.5.1 and their fingerprints recorded in
 * `golden/scores-0.5.1.json`. Engine 0.6.0 has its own record, `golden/scores-0.6.0.json`, with
 * one more policy (`SCORE_SCENARIOS_060`) and a longer fingerprint (`fingerprint060`).
 *
 * The landmark sets are the synthetic, near-ideal fixtures (`fixtures.ts`). What they score says how
 * the engine behaves, not how any face scores.
 */
import { createHash } from "node:crypto";
import { emptyAnalysis, type Analysis, type CustomMetricDef } from "../src/analysis/types";
import type { LandmarkSet } from "../src/landmarks/types";
import type { FeatureRating } from "../src/features/catalog";
import { BUILT_IN_PROFILES, cloneProfile } from "../src/scoring/profiles";
import type { Contribution, ScoreReport, ScoringProfile } from "../src/scoring/types";
import { FRONT_COORDS, frontSet, sideSet } from "./fixtures";

// ---------------------------------------------------------------------------------- landmarks

const without = (set: LandmarkSet, ids: string[]): LandmarkSet => ({
  ...set,
  points: Object.fromEntries(Object.entries(set.points).filter(([id]) => !ids.includes(id))),
});

/** The front fixture filed as a three-quarter view: the engine then scores front metrics from it. */
const threeQuarterSet = (): LandmarkSet => ({ ...frontSet(), view: "threeQuarter" });

/** Some points corrected by a person, some placed by hand, some with a low detector confidence. */
const mixedConfidence = (): LandmarkSet => {
  const set = frontSet();
  const ids = Object.keys(set.points);
  ids.forEach((id, index) => {
    const point = set.points[id];
    if (index % 5 === 0) set.points[id] = { ...point, source: "adjusted", confidence: 0.92 };
    else if (index % 5 === 1) set.points[id] = { ...point, source: "manual", confidence: 1 };
    else if (index % 5 === 2) set.points[id] = { ...point, confidence: 0.6 };
  });
  return set;
};

const image = (role: "front" | "side" | "threeQuarter"): Analysis["images"][number] => ({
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

interface LandmarkCase {
  id: string;
  sets: () => Analysis["landmarkSets"];
  /** Views that have a photograph. Default: the views that have a landmark set. */
  images?: ("front" | "side" | "threeQuarter")[];
}

const FRONT_HALF = Object.keys(FRONT_COORDS).filter((_, index) => index % 2 === 0);

export const LANDMARK_CASES: LandmarkCase[] = [
  { id: "none", sets: () => ({}) },
  { id: "front", sets: () => ({ front: frontSet() }) },
  { id: "front+side", sets: () => ({ front: frontSet(), side: sideSet() }) },
  { id: "side", sets: () => ({ side: sideSet() }) },
  { id: "threeQuarter", sets: () => ({ threeQuarter: threeQuarterSet() }) },
  {
    id: "front+threeQuarter+side",
    sets: () => ({ front: frontSet(), threeQuarter: threeQuarterSet(), side: sideSet() }),
  },
  { id: "front-half-placed", sets: () => ({ front: frontSet(FRONT_HALF) }) },
  {
    id: "front+side-without-gonion",
    sets: () => ({ front: frontSet(), side: without(sideSet(), ["gonion.l", "gonion.r"]) }),
  },
  // A side photograph that nobody has marked yet: an image, no landmark set.
  { id: "front+side-photo-unmarked", sets: () => ({ front: frontSet() }), images: ["front", "side"] },
  { id: "front-mixed-confidence+side", sets: () => ({ front: mixedConfidence(), side: sideSet() }) },
];

// ------------------------------------------------------------------------------------- inputs

const ratings = (): FeatureRating[] => [
  { featureId: "skin.clarity", value: 72, source: "manual", at: 1 },
  { featureId: "skin.uniformity", value: 64, source: "ai", at: 1, confidence: 0.7, model: "test", provider: "test" },
  { featureId: "eyes.aperture", value: 81, source: "manual", at: 1, supersedes: "ai" },
  { featureId: "jaw.definition", value: 55, source: "ai", at: 1, confidence: 0.5 },
  { featureId: "hair.density", value: 90, source: "manual", at: 1 },
  { featureId: "nose.dorsum", value: 38, source: "ai", at: 1 },
];

const customMetrics = (): CustomMetricDef[] => [
  {
    id: "custom.withBand",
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
    // The formula names a landmark that does not exist (`cheilion`; the id is `chelion`). Kept as it
    // was when the record was made: a custom metric without a value is a case like any other.
    id: "custom.withoutBand",
    name: "Mouth to face width",
    description: "",
    formula: "dist(cheilion.l, cheilion.r) / dist(zygion.l, zygion.r)",
    category: "custom",
    group: "custom",
    unit: "ratio",
    views: ["front"],
    weight: 1,
    createdAt: 1,
    updatedAt: 1,
  },
];

interface InputCase {
  id: string;
  apply: (analysis: Analysis) => void;
}

export const INPUT_CASES: InputCase[] = [
  { id: "plain", apply: () => undefined },
  {
    id: "rated+overridden+custom",
    apply: (analysis) => {
      analysis.featureRatings = ratings();
      analysis.customMetrics = customMetrics();
      analysis.metricOverrides = {
        "harmony.intercanthalEyeWidth": { value: 1.12, at: 1 },
        "harmony.mouthNoseWidth": { score: 47, at: 1, note: "by eye" },
      };
      analysis.regionOverrides = { jaw: { score: 66, at: 1 } };
      analysis.pillarOverrides = { symmetry: { score: 58, at: 1 } };
    },
  },
];

// ----------------------------------------------------------------------------------- profiles

interface PolicyCase {
  id: string;
  apply: (profile: ScoringProfile) => void;
}

export const POLICY_CASES: PolicyCase[] = [
  { id: "as-shipped", apply: () => undefined },
  {
    id: "penalize-40",
    apply: (profile) => {
      profile.missingData = "penalize";
      profile.missingPenalty = 40;
    },
  },
  {
    id: "penalize-0,no-reliability-weighting",
    apply: (profile) => {
      profile.missingData = "penalize";
      profile.missingPenalty = 0;
      profile.reliabilityWeighting = false;
    },
  },
  {
    id: "geometric",
    apply: (profile) => {
      profile.aggregation = "geometric";
      for (const category of profile.categories) category.aggregation = "geometric";
    },
  },
  {
    id: "trimmed-mean,penalize-40,both-layers",
    apply: (profile) => {
      profile.aggregation = "trimmed-mean";
      for (const category of profile.categories) category.aggregation = "trimmed-mean";
      profile.missingData = "penalize";
      profile.missingPenalty = 40;
      profile.layers = { pillars: 0.5, regions: 0.5 };
    },
  },
  {
    // Every trust weight differs from 1 and from the others, so a weight applied twice or to the
    // wrong provenance shows.
    id: "trust-weights",
    apply: (profile) => {
      profile.trustWeights = { measured: 0.9, manual: 0.6, ai: 0.7, derived: 0.8, featureManual: 0.75, featureAi: 0.5 };
    },
  },
];

/** The policies under which the busy inputs — ratings, overrides, custom metrics — are run as well. */
const BUSY_POLICIES = ["as-shipped", "penalize-40", "trust-weights"];

export const PROFILE_IDS = BUILT_IN_PROFILES.map((profile) => profile.id);

/**
 * Added in 0.6.0 (decision D2): `penalize`, but an input whose photograph was never added is
 * exempt. Not in `POLICY_CASES`, so the 0.5.1 record keeps describing exactly what it recorded.
 */
export const PENALIZE_VIEWS_EXEMPT: PolicyCase = {
  id: "penalize-40,missing-views-exempt",
  apply: (profile) => {
    profile.missingData = "penalize";
    profile.missingPenalty = 40;
    profile.penalizeMissingViews = false;
  },
};

// ---------------------------------------------------------------------------------- scenarios

export interface ScoreScenario {
  name: string;
  landmarks: string;
  inputs: string;
  profile: string;
  policy: string;
  build: () => Analysis;
}

/**
 * The 0.5.1 and 0.6.0 records were made when every built-in profile used the plateau curve
 * (`gaussian`), so their scenarios pin it; 0.7.0 scenarios use whatever the built-in profile ships.
 */
const scenario = (
  landmarks: LandmarkCase,
  inputs: InputCase,
  profileId: string,
  policy: PolicyCase,
  curve: "gaussian" | "shipped" = "gaussian",
): ScoreScenario => ({
  name: `${profileId} | ${policy.id} | ${landmarks.id} | ${inputs.id}`,
  landmarks: landmarks.id,
  inputs: inputs.id,
  profile: profileId,
  policy: policy.id,
  build: () => {
    const profile = cloneProfile(BUILT_IN_PROFILES.find((candidate) => candidate.id === profileId)!);
    if (curve === "gaussian") profile.curve = { kind: "gaussian", sigmaScale: 1 };
    policy.apply(profile);
    const analysis = emptyAnalysis("score-scenario", profile);
    analysis.settings.targetSex = "male";
    analysis.landmarkSets = landmarks.sets();
    const views = landmarks.images ?? (Object.keys(analysis.landmarkSets) as ("front" | "side" | "threeQuarter")[]);
    analysis.images = views.map(image);
    inputs.apply(analysis);
    return analysis;
  },
});

/** Every profile × every policy × every landmark case, plain; plus the busy inputs on four landmark cases under three policies. */
export const SCORE_SCENARIOS: ScoreScenario[] = [
  ...PROFILE_IDS.flatMap((profileId) =>
    POLICY_CASES.flatMap((policy) =>
      LANDMARK_CASES.map((landmarks) => scenario(landmarks, INPUT_CASES[0], profileId, policy)),
    ),
  ),
  ...PROFILE_IDS.flatMap((profileId) =>
    POLICY_CASES.filter((policy) => BUSY_POLICIES.includes(policy.id)).flatMap((policy) =>
      LANDMARK_CASES.filter((landmarks) =>
        ["front", "front+side", "front+threeQuarter+side", "front-half-placed"].includes(landmarks.id),
      ).map((landmarks) => scenario(landmarks, INPUT_CASES[1], profileId, policy)),
    ),
  ),
];

/** The 0.5.1 scenarios, plus every profile × every landmark case under `PENALIZE_VIEWS_EXEMPT`. */
/**
 * True when the scenario has side-view landmarks. Engine 0.7.1 corrected the profile geometry, so the
 * records of 0.5.1–0.7.0 no longer describe these; `golden/scores-0.7.1.json` does.
 */
export const usesSideLandmarks = (scenario: ScoreScenario): boolean =>
  scenario.landmarks.includes("side") && !scenario.landmarks.includes("photo-unmarked");

/**
 * True when the scenario has front or three-quarter landmarks. Engine 0.9.0 recalibrated
 * `lipFullness`, so the `smooth` records of 0.7.0–0.8.0 no longer describe these;
 * `golden/scores-0.9.0.json` does.
 */
export const usesFrontLandmarks = (scenario: ScoreScenario): boolean =>
  scenario.landmarks.includes("front") || scenario.landmarks.includes("threeQuarter");

export const SCORE_SCENARIOS_060: ScoreScenario[] = [
  ...SCORE_SCENARIOS,
  ...PROFILE_IDS.flatMap((profileId) =>
    LANDMARK_CASES.map((landmarks) => scenario(landmarks, INPUT_CASES[0], profileId, PENALIZE_VIEWS_EXEMPT)),
  ),
];

/** The 0.6.0 scenarios again, with the curve the built-in profiles ship in 0.7.0 (`smooth`). */
export const SCORE_SCENARIOS_070: ScoreScenario[] = [
  ...PROFILE_IDS.flatMap((profileId) =>
    POLICY_CASES.flatMap((policy) =>
      LANDMARK_CASES.map((landmarks) => scenario(landmarks, INPUT_CASES[0], profileId, policy, "shipped")),
    ),
  ),
  ...PROFILE_IDS.flatMap((profileId) =>
    POLICY_CASES.filter((policy) => BUSY_POLICIES.includes(policy.id)).flatMap((policy) =>
      LANDMARK_CASES.filter((landmarks) =>
        ["front", "front+side", "front+threeQuarter+side", "front-half-placed"].includes(landmarks.id),
      ).map((landmarks) => scenario(landmarks, INPUT_CASES[1], profileId, policy, "shipped")),
    ),
  ),
  ...PROFILE_IDS.flatMap((profileId) =>
    LANDMARK_CASES.map((landmarks) => scenario(landmarks, INPUT_CASES[0], profileId, PENALIZE_VIEWS_EXEMPT, "shipped")),
  ),
];

// -------------------------------------------------------------------------------- fingerprint

type Row = [
  owner: string,
  kind: string,
  id: string,
  weight: number,
  score: number | null,
  reliability: number,
  provenance: string,
];

const rows = (
  owners: readonly { id: string; contributions: readonly Contribution[] }[],
  layer: string,
  keep: (c: Contribution) => boolean,
): Row[] =>
  owners
    .flatMap((owner) =>
      owner.contributions
        .filter(keep)
        .map((c): Row => [`${layer}:${owner.id}`, c.kind, c.id, c.weight, c.score, c.reliability, c.provenance]),
    )
    .sort((a, b) => (a[0] + a[1] + a[2] < b[0] + b[1] + b[2] ? -1 : 1));

const digest = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);

export interface ScoreFingerprint {
  /** Overall: internal score, displayed value, label and tier. */
  overall: [raw: number | null, display: number | null, label: string, tier: string];
  layers: [pillars: number | null, regions: number | null];
  /** Score and weight of every pillar and region, in report order. Numbers are exact, not rounded. */
  pillars: [id: string, score: number | null, weight: number, aggregation: string][];
  regions: [id: string, score: number | null, weight: number][];
  provenanceMix: Record<string, number>;
  /** Every input that has a score: where it counts, its weight, score, reliability and provenance. */
  present: { count: number; digest: string };
  /** Every input a region names, present or not: regions were not touched. */
  regionInputs: { count: number; digest: string };
  /**
   * Absent pillar inputs that had been evaluated (a result exists, without a value or without a
   * score). Under `penalize` these — and only these — carry the penalty in a pillar.
   */
  evaluatedAbsentPillarInputs: { count: number; digest: string };
}

/**
 * `evaluatedIds`: ids of the metrics for which a result exists (`computation.scoringResults`).
 * Engine 0.5.1 put a metric into its pillar only when it had a result; later versions also list the
 * metrics that have none, and those must not count towards anything recorded here.
 */
export const fingerprint = (report: ScoreReport, evaluatedIds: ReadonlySet<string>): ScoreFingerprint => {
  const present = [
    ...rows(report.pillars, "pillar", (c) => c.present),
    ...rows(report.regions, "region", (c) => c.present),
  ];
  const regionInputs = rows(report.regions, "region", () => true);
  const evaluatedAbsent = rows(
    report.pillars,
    "pillar",
    (c) => !c.present && (c.kind !== "metric" || evaluatedIds.has(c.id)),
  );
  return {
    overall: [report.raw, report.display, report.displayLabel, report.tier],
    layers: [report.layerScores.pillars, report.layerScores.regions],
    pillars: report.pillars.map((pillar) => [pillar.id, pillar.score, pillar.weight, pillar.aggregation]),
    regions: report.regions.map((region) => [region.id, region.score, region.weight]),
    provenanceMix: { ...report.provenanceMix } as Record<string, number>,
    present: { count: present.length, digest: digest(present) },
    regionInputs: { count: regionInputs.length, digest: digest(regionInputs) },
    evaluatedAbsentPillarInputs: { count: evaluatedAbsent.length, digest: digest(evaluatedAbsent) },
  };
};

export interface ScoreFingerprint060 extends ScoreFingerprint {
  /** How many inputs have a score, of how many asked for, and whether the report says partial. */
  basis: [scored: number, asked: number, partial: boolean];
  /** The score with every absent input at 0 and at 100. */
  range: [low: number | null, high: number | null];
  /** Every pillar input, present or not (since 0.6.0 a pillar aggregates all of them). */
  pillarInputs: { count: number; digest: string };
}

export const fingerprint060 = (report: ScoreReport, evaluatedIds: ReadonlySet<string>): ScoreFingerprint060 => {
  const pillarInputs = rows(report.pillars, "pillar", () => true);
  return {
    ...fingerprint(report, evaluatedIds),
    basis: [report.basis?.scored ?? -1, report.basis?.asked ?? -1, report.partial ?? false],
    range: [report.range?.low ?? null, report.range?.high ?? null],
    pillarInputs: { count: pillarInputs.length, digest: digest(pillarInputs) },
  };
};

/**
 * A fingerprint without what engine 0.8.0 changed for every analysis: it asks two more inputs (H and Z
 * angle), so the list of inputs a pillar was scored on and the "asked" count of the basis differ.
 * The records of 0.6.0–0.7.1 predate them, so those tests compare every score but not those two.
 */
export const withoutInputList = <T extends { pillarInputs?: unknown; basis?: unknown }>(fingerprint: T) => {
  const { pillarInputs: _inputs, basis, ...rest } = fingerprint;
  const [scored, , partial] = basis as [number, number, boolean];
  return { ...rest, basis: [scored, partial] };
};
