/**
 * Metric evaluation pipeline.
 *
 * Given a resolver (landmarks + view) and an evaluation config, produce a MetricResult for every
 * metric that applies to the current view. This is the *only* place metric values are produced, so
 * the dashboard, the editor, scoring and FaceGPT all read identical numbers.
 */
import type { LandmarkResolver } from "../landmarks/resolver";
import type { ViewType } from "../landmarks/types";
import { METRIC_BY_ID } from "./registry";
import {
  deviationFromReference,
  formatValue,
  referenceForSex,
  scoreValue,
  type CurveOptions,
} from "./reference";
import type { MetricDef, MetricResult } from "./types";

export interface MetricOverride {
  value?: number;
  score?: number;
  note?: string;
  at: number;
}

export interface EvaluateOptions {
  view: ViewType;
  sex?: string | null;
  curve?: CurveOptions;
  overrides?: Record<string, MetricOverride>;
  /** Restrict evaluation to a subset (used by the editor's dependency highlighting). */
  only?: readonly string[];
  /** Score-relevant view: the canonical view keeps full reliability, others are discounted. */
  canonicalView?: ViewType;
}

const VIEW_RELIABILITY: Record<ViewType, number> = { front: 1, threeQuarter: 0.9, side: 1 };

export const evaluateMetric = (
  def: MetricDef,
  resolver: LandmarkResolver,
  options: EvaluateOptions
): MetricResult => {
  const reference = referenceForSex(def.reference, options.sex);
  const override = options.overrides?.[def.id];
  let value: number | null = null;
  let error: string | undefined;

  if (override?.value !== undefined) {
    value = override.value;
  } else {
    try {
      value = def.compute(resolver);
    } catch (err) {
      error = err instanceof Error ? err.message : "Computation failed";
      value = null;
    }
    if (value !== null && !Number.isFinite(value)) {
      value = null;
      error = error ?? "Non-finite result";
    }
  }

  const confidence = resolver.sourceConfidence(def.sources);
  const canonical = (options.canonicalView ?? def.views[0]) === options.view;
  const reliability = Math.max(
    0,
    Math.min(1, (0.25 + 0.75 * confidence) * VIEW_RELIABILITY[options.view] * (canonical ? 1 : 0.88))
  );

  const computedScore = value !== null && reference ? scoreValue(value, reference, options.curve) : null;
  const finalScore = override?.score !== undefined ? override.score : computedScore;

  return {
    metricId: def.id,
    label: def.label,
    category: def.category,
    group: def.group,
    view: options.view,
    unit: def.unit,
    value,
    formatted: formatValue(value, def.unit),
    score: finalScore,
    baseScore: computedScore,
    reliability,
    reference,
    deviation: value !== null && reference ? deviationFromReference(value, reference) : undefined,
    provenance: override?.value !== undefined || override?.score !== undefined ? "manual" : "measured",
    override,
    error,
  };
};

/**
 * Evaluate all metrics valid for the current view.
 * Metrics that need landmarks from another view are *omitted* rather than reported as missing,
 * which keeps "needs a side photo" distinct from "needs one more landmark".
 */
export const evaluateMetrics = (
  resolver: LandmarkResolver,
  metricIds: readonly string[],
  options: EvaluateOptions
): MetricResult[] => {
  const out: MetricResult[] = [];
  for (const id of metricIds) {
    const def = METRIC_BY_ID[id];
    if (!def) continue;
    if (options.only && !options.only.includes(id)) continue;
    if (!def.views.includes(options.view)) continue;
    out.push(evaluateMetric(def, resolver, options));
  }
  return out;
};

export const metricsForView = (view: ViewType, ids?: readonly string[]): MetricDef[] =>
  (ids ?? Object.keys(METRIC_BY_ID)).map((id) => METRIC_BY_ID[id]).filter((m): m is MetricDef => !!m && m.views.includes(view));

/** Summary used by the dashboard: strongest and weakest metrics by score. */
export const rankMetrics = (
  results: readonly MetricResult[],
  direction: "best" | "worst",
  limit = 5
): MetricResult[] =>
  [...results]
    .filter((r) => r.score !== null && r.value !== null && r.reliability >= 0.5)
    .sort((a, b) => (direction === "best" ? (b.score ?? 0) - (a.score ?? 0) : (a.score ?? 0) - (b.score ?? 0)))
    .slice(0, limit);
