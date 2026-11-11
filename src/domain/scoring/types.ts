/** Scoring engine contracts. A profile is data — the engine contains no profile-specific logic. */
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
  regions: RegionConfig[];
  /** Blend of the category layer and the region layer in the overall score (0–1 each). */
  layers: { pillars: number; regions: number };
  /** Reference selection for dimorphism metrics. */
  targetSex: "male" | "female" | null;
  isPslStyle: boolean;
}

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
}

export interface PillarScore {
  id: string;
  label: string;
  weight: number;
  score: number | null;
  coverage: number;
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
  contributions: Contribution[];
  provenanceMix: Partial<Record<MetricProvenance, number>>;
  manualOverride?: { score: number; note?: string; at: number };
}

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
  coverage: number;
  provenanceMix: Partial<Record<MetricProvenance, number>>;
  pillars: PillarScore[];
  regions: RegionScore[];
  layerScores: { pillars: number | null; regions: number | null };
  missing: { id: string; label: string; weight: number; reason: string }[];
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
