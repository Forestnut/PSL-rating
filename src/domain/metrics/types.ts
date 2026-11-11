/** Metric definition contract. Every measurable value in the app is declared through this. */
import type { LandmarkResolver } from "../landmarks/resolver";
import type { ViewType } from "../landmarks/types";
import type { MetricOverlay } from "./overlay";
import type { EvidenceLevel, ReferenceRange } from "./reference";

export type MetricCategory =
  | "proportion"
  | "harmony.front.window"
  | "harmony.front.balance"
  | "harmony.side"
  | "angularity"
  | "dimorphism"
  | "symmetry"
  | "custom";

export type MetricUnit = "ratio" | "percent" | "deg" | "mm" | "index";

export interface MetricDef {
  id: string;
  label: string;
  abbreviation?: string;
  category: MetricCategory;
  /** UI grouping inside a category, e.g. "Vertical proportions". */
  group: string;
  /** Views the metric can be evaluated on; the first is the canonical view. */
  views: readonly ViewType[];
  unit: MetricUnit;
  /** Human-readable formula, e.g. "intercanthal_distance / eye_width". */
  formula: string;
  description: string;
  /** Plain-language meaning of low / typical / high values. */
  interpretation: { low?: string; typical?: string; high?: string };
  evidence: EvidenceLevel;
  /** Bibliographic or anatomical provenance. */
  source?: string;
  /** Landmark ids the computation reads. Drives reliability, dependency UI and validation. */
  sources: readonly string[];
  reference?: ReferenceRange;
  /** Default weight in scoring profiles (0 = informational only). */
  weight: number;
  compute: (r: LandmarkResolver) => number | null;
  overlay?: (r: LandmarkResolver) => MetricOverlay | null;
  tags?: readonly string[];
  /**
   * True when the value is a score-like index rather than a raw ratio; affects formatting and
   * how the reference is displayed.
   */
  indexLike?: boolean;
}

export type MetricProvenance = "measured" | "manual" | "ai" | "derived";

export interface MetricResult {
  metricId: string;
  label: string;
  category: MetricCategory;
  group: string;
  view: ViewType;
  unit: MetricUnit;
  value: number | null;
  formatted: string;
  /** 0–100 from the scoring curve. Null when the metric has no reference. */
  score: number | null;
  /** Score as declared by the profile before manual overrides. */
  baseScore: number | null;
  /** 0–1 measurement reliability (landmark confidence × view suitability). */
  reliability: number;
  reference?: ReferenceRange;
  deviation?: { signed: number; relative: number; direction: "inside" | "below" | "above" };
  /** Where the value came from: deterministic geometry, a human, or a model. */
  provenance: MetricProvenance;
  /** Set when a user overrode the computed value or score. */
  override?: { value?: number; score?: number; note?: string; at: number };
  error?: string;
}

export interface MetricEvaluationOptions {
  view: ViewType;
  scoreOptions?: { kind?: "gaussian" | "linear" | "step"; sigmaScale?: number; sigma?: number };
  sex?: string | null;
}
