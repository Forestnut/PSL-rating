/** Scoring engine contracts. A profile is data — the engine contains no profile-specific logic. */
import type { ViewType } from "../landmarks/types";
import type { MetricCategory, MetricProvenance, MetricResult } from "../metrics/types";
import type { CurveKind } from "../metrics/reference";
import type { FeatureRating } from "../features/catalog";

export type AggregationMethod = "weighted-mean" | "mean" | "geometric" | "trimmed-mean";

export const AGGREGATION_LABEL: Record<AggregationMethod, string> = {
  "weighted-mean": "Weighted mean",
  mean: "Plain mean",
  geometric: "Geometric mean",
  "trimmed-mean": "Trimmed mean",
};

export interface ScaleConfig {
  min: number;
  max: number;
  decimals: number;
  label: string;
  /** Optional suffix rendered after the value, e.g. "/ 10". */
  suffix?: string;
}

export interface CategoryConfig {
  /** Metric category id, or `features` for the feature-rating layer. */
  id: MetricCategory | "features";
  weight: number;
  enabled: boolean;
  aggregation: AggregationMethod;
}

export interface RegionConfig {
  id: string;
  label: string;
  description: string;
  /** Metric ids and their relative weights inside this region. */
  metrics: Record<string, number>;
  /** Feature ids (0–100 ratings) and their relative weights inside this region. */
  features: Record<string, number>;
  /** Region weight in the overall score. */
  weight: number;
  enabled: boolean;
}

export interface ScoringProfile {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  /** Bumped whenever built-in defaults change so stored snapshots stay comparable. */
  version: number;
  createdAt: number;
  updatedAt: number;
  scale: ScaleConfig;
  curve: { kind: CurveKind; sigmaScale: number };
  /** How each pillar is combined internally. */
  aggregation: AggregationMethod;
  categories: CategoryConfig[];
  /** Global metric weight overrides; 0 removes a metric from scoring entirely. */
  metricWeights: Record<string, number>;
  featureWeights: Record<string, number>;
  /** Trust multiplier per provenance, so AI-rated features count less than measured geometry. */
  trustWeights: Record<MetricProvenance, number> & { featureManual: number; featureAi: number };
  /** Reduce a metric's influence when its landmark confidence is low. */
  reliabilityWeighting: boolean;
  missingData: "renormalize" | "penalize";
  /** Score assigned to absent inputs when `missingData` is `penalize` (0–100). */
  missingPenalty: number;
  /**
   * Under `penalize`: does an input whose photograph was never added (`no-view`) count as the penalty
   * too? `true` — or absent, for a profile saved before engine 0.6.0 — penalises it in pillars and
   * regions alike; `false` exempts it in both, and penalises everything else that is absent, unmarked
   * photographs included. Decision D2, approved 2026-12-03 (`docs/decisions-before-release.md`).
   */
  penalizeMissingViews?: boolean;
  regions: RegionConfig[];
  /** Blend of the category layer and the region layer in the overall score (0–1 each). */
  layers: { pillars: number; regions: number };
  /** Reference selection for dimorphism metrics. */
  targetSex: "male" | "female" | null;
  isPslStyle: boolean;
}

/**
 * The state of one input — a metric or a feature rating that a profile gives weight to.
 *
 * Every input is in exactly one state, and it is the same state in a pillar, in a region, in the
 * coverage figures, in the list of missing inputs, in the AI grounding and in an export.
 *
 * The three absent states of a metric are three different things to do:
 *  - `no-view`           add a photograph — no view this metric can be measured on has one;
 *  - `missing-landmark`  place points — the view is there, the metric has no value yet;
 *  - `not-scored`        nothing to place: there is a value, but no reference to score it against.
 *
 * Two more states are part of the design (`docs/design/scoring-semantics.md` §2) and are not
 * produced yet: `estimated` and `out-of-range` need the landmark-visibility work.
 */
export type InputState =
  /** Metric value computed from landmarks. */
  | "measured"
  /** Metric whose value or score was set by a person. */
  | "overridden"
  /** Feature with a rating. */
  | "rated"
  | "missing-landmark"
  | "no-view"
  /** Feature without a rating. */
  | "unrated"
  | "not-scored";

export const INPUT_STATE_LABEL: Record<InputState, string> = {
  measured: "Measured",
  overridden: "Set by hand",
  rated: "Rated",
  "missing-landmark": "Landmarks missing",
  "no-view": "No photograph",
  unrated: "Not rated",
  "not-scored": "Not scored",
};

/** True for the states in which an input has a score. */
export const isPresentState = (state: InputState): boolean =>
  state === "measured" || state === "overridden" || state === "rated";

export interface Contribution {
  id: string;
  label: string;
  weight: number;
  score: number | null;
  present: boolean;
  provenance: MetricProvenance;
  reliability: number;
  formattedValue?: string;
  kind: "metric" | "feature" | "region";
  /** Since engine 0.5.2. Reports stored by earlier versions do not have it. */
  state?: InputState;
  /** For an absent input: what is missing, in one sentence. Since 0.5.2. */
  reason?: string;
  /** For a metric: the views it can be measured on, canonical view first. Since 0.5.2. */
  views?: ViewType[];
}

export interface PillarScore {
  id: string;
  label: string;
  weight: number;
  score: number | null;
  /**
   * Model coverage of this pillar, 0–1: weight of the inputs that have a score ÷ weight of every
   * input the profile asks for here. Since engine 0.5.2 that includes the metrics of a view that
   * has no photograph; before, those were not part of the pillar at all, which is how a pillar with
   * nothing in it could be missing from the picture while the others read 100 %.
   */
  coverage: number;
  /** The same, leaving out inputs whose photograph was never added (`no-view`). Since 0.5.2. */
  photoCoverage?: number;
  aggregation: AggregationMethod;
  contributions: Contribution[];
  manualOverride?: { score: number; note?: string; at: number };
}

export interface RegionScore {
  id: string;
  label: string;
  description: string;
  weight: number;
  score: number | null;
  coverage: number;
  /** See `PillarScore.photoCoverage`. Since 0.5.2. */
  photoCoverage?: number;
  contributions: Contribution[];
  provenanceMix: Partial<Record<MetricProvenance, number>>;
  manualOverride?: { score: number; note?: string; at: number };
}

/** One pillar or region that waits for an absent input. */
export interface MissingUsage {
  layer: "pillar" | "region";
  id: string;
  label: string;
  /** Weight of the input inside that pillar or region. */
  weight: number;
}

/**
 * One absent scoring input.
 *
 * Reports produced before engine 0.5.1 listed an input once per pillar *and* once per region that
 * used it, and stopped at 25 rows. Snapshots stored by those versions keep that shape, which is why
 * `kind` and `usedBy` are optional: a stored report is never rewritten.
 */
export interface MissingInput {
  id: string;
  label: string;
  /** Largest weight the input carries in any pillar or region that uses it. */
  weight: number;
  reason: string;
  kind?: "metric" | "feature";
  usedBy?: MissingUsage[];
  /** Why it is absent, as a state (`no-view`, `missing-landmark`, `unrated`, `not-scored`). Since 0.5.2. */
  state?: InputState;
  /** For a metric: the views it can be measured on, canonical view first. Since 0.5.2. */
  views?: ViewType[];
}

/** Absent inputs that share a state — and, for `no-view`, the photograph that would supply them. */
export interface CoverageGap {
  state: InputState;
  count: number;
  /** For `no-view` and `missing-landmark`: the views in question, e.g. `["side"]`. */
  views?: ViewType[];
  /** What to do about it, in one sentence: "Add a side photograph: 30 inputs need one." */
  action: string;
}

/** A computed value that has no way into the score. Today: every custom metric. */
export interface NotScoredValue {
  id: string;
  label: string;
  formattedValue?: string;
  reason: string;
}

/**
 * Reports made before engine 0.6.0 carry no `basis`; for those only, a score under this model
 * coverage is still described as partial. New reports say what is missing, counted, whatever the
 * coverage (decision "P1", approved 2026-12-03).
 */
export const PARTIAL_MODEL_THRESHOLD = 0.8;

/**
 * Labels carried by more than one row of a list. Different inputs can share a display name — the same
 * measurement is scored against another reference in the dimorphism pillar, for instance — so a list
 * shows the id next to these labels; otherwise two distinct rows read as a duplicate.
 */
export const sharedLabels = (items: readonly { label: string }[]): ReadonlySet<string> => {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const item of items) (seen.has(item.label) ? shared : seen).add(item.label);
  return shared;
};

export interface ScoreReport {
  profileId: string;
  profileName: string;
  profileVersion: number;
  scale: ScaleConfig;
  /** 0–100 internal score. */
  raw: number | null;
  /** Scale-mapped value shown to the user. */
  display: number | null;
  displayLabel: string;
  tier: string;
  /**
   * **Model coverage**, 0–1: how much of the scoring model was evaluated at all.
   *
   * Since engine 0.5.2: the coverage of each pillar and each region, weighted and blended exactly
   * as their scores are (pillar weights, region weights, `profile.layers`). An input therefore
   * counts where it is used, with the weight it has there.
   *
   * Reports stored by 0.5.1 and earlier hold an older figure under this name: one weight per
   * distinct input — whichever pillar or region used it last — and no trace of the metrics whose
   * view had no photograph and that no region named. It read higher: 0.61 instead of 0.55 for the
   * front-only test fixture under the PSL profile. A stored report is never rewritten; compare
   * coverage only between snapshots of the same engine version.
   */
  coverage: number;
  /**
   * **Photo coverage**, 0–1: how complete the work is on the photographs that were supplied — the
   * same computation, leaving out inputs whose photograph was never added. Since 0.5.2.
   */
  photoCoverage?: number;
  /** Coverage of each layer before blending. `null`: the layer has no inputs. Since 0.5.2. */
  layerCoverage?: { pillars: number | null; regions: number | null };
  /**
   * True when there is a score and some input the profile asks for has none. Since 0.6.0; from 0.5.2
   * to 0.5.x it meant "under `PARTIAL_MODEL_THRESHOLD` of the model", and stored reports keep that.
   */
  partial?: boolean;
  /** What stands between this report and the whole model, grouped by what to do about it. Since 0.5.2. */
  gaps?: CoverageGap[];
  /**
   * What the score rests on, counted: distinct inputs the profile asks for (`asked`) and how many of
   * them have a score (`scored`). An input used by a pillar and a region counts once. Since 0.6.0.
   */
  basis?: { scored: number; asked: number };
  /**
   * The two ends of what the score could be once every missing input is known: the raw (0–100) score
   * with every absent input at 0 (`low`) and at 100 (`high`), at its full weight. A bound, not a
   * confidence interval. Equal to `raw` when nothing is missing. Since 0.6.0.
   */
  range?: { low: number | null; high: number | null };
  /** Values that were computed and cannot affect the score: custom metrics. Since 0.5.2. */
  notScored?: NotScoredValue[];
  provenanceMix: Partial<Record<MetricProvenance, number>>;
  pillars: PillarScore[];
  regions: RegionScore[];
  layerScores: { pillars: number | null; regions: number | null };
  /**
   * Absent inputs, one row per input (`kind` + `id`), ordered by weight. An input used by a pillar
   * and by one or more regions is still listed once; `usedBy` names every place that waits for it.
   */
  missing: MissingInput[];
  explanation: string[];
  generatedAt: number;
}

export interface RegionOverride {
  score: number;
  note?: string;
  at: number;
}

export interface ScoreRequest {
  profile: ScoringProfile;
  results: readonly MetricResult[];
  features: readonly FeatureRating[];
  regionOverrides?: Record<string, RegionOverride>;
  pillarOverrides?: Record<string, RegionOverride>;
  /**
   * Views that exist in the analysis: a photograph was added, or landmarks were placed. Tells a
   * metric that has no result because nobody marked its photograph yet (`missing-landmark`) from one
   * whose photograph was never added (`no-view`). Without it, a metric with no result is `no-view`.
   * Affects wording and photo coverage only — never a score.
   */
  availableViews?: readonly ViewType[];
}

export const METRIC_CATEGORY_LABEL: Record<MetricCategory, string> = {
  proportion: "Proportions",
  "harmony.front.window": "Front harmony — window",
  "harmony.front.balance": "Front harmony",
  "harmony.side": "Side harmony",
  angularity: "Angularity",
  dimorphism: "Dimorphism",
  symmetry: "Symmetry",
  custom: "Custom metrics",
};

/** Label of a pillar. The feature layer is a pillar too, but not a metric category. */
export const pillarLabel = (id: string): string =>
  id === "features" ? "Features" : (METRIC_CATEGORY_LABEL[id as MetricCategory] ?? id);

export const ALL_METRIC_CATEGORIES: readonly MetricCategory[] = [
  "harmony.front.balance",
  "harmony.side",
  "angularity",
  "dimorphism",
  "symmetry",
  "custom",
  "proportion",
  "harmony.front.window",
];

export const DEFAULT_TRUST: ScoringProfile["trustWeights"] = {
  measured: 1,
  manual: 1,
  ai: 0.85,
  derived: 1,
  featureManual: 1,
  featureAi: 0.85,
};
