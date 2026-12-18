/**
 * Metric evaluation pipeline.
 *
 * Given a resolver (landmarks + view) and an evaluation config, produce a MetricResult for every
 * metric that applies to the current view. This is the *only* place metric values are produced, so
 * the dashboard, the editor, scoring and FaceGPT all read identical numbers.
 */
import { LANDMARK_BY_ID } from "../landmarks/catalog";
import type { LandmarkResolver } from "../landmarks/resolver";
import type { ViewType } from "../landmarks/types";
import { METRIC_BY_ID } from "./registry";
import { deviationFromReference, formatValue, referenceForSex, scoreValue, type CurveOptions } from "./reference";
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

/**
 * The landmarks a metric reads that are not placed.
 *
 * On a profile only one side of the face is in view, and every side metric reads whichever of a
 * left/right pair is placed (`tests/input-states.test.ts` holds that for the whole registry). So on
 * the side view the absent half of a pair is not reported when the other half is there; when both
 * are absent both ids are kept, and `missingLandmarkNames` names the pair once.
 */
const unplacedSources = (def: MetricDef, resolver: LandmarkResolver, view: ViewType): string[] => {
  const unplaced = def.sources.filter((id) => !resolver.has(id));
  if (view !== "side") return unplaced;
  return unplaced.filter((id) => {
    const mirror = LANDMARK_BY_ID[id]?.mirrorOf;
    return !mirror || !resolver.has(mirror);
  });
};

/**
 * Names for `MetricResult.missingSources`, as a person should read them. On the side view a
 * left/right pair is one landmark — "Gonion", not "Left gonion, Right gonion" — because either one
 * will do.
 */
export const missingLandmarkNames = (missing: readonly string[], view: ViewType): string[] => {
  const nameOf = (id: string): string => LANDMARK_BY_ID[id]?.name ?? id;
  if (view !== "side") return missing.map(nameOf);
  const absent = new Set(missing);
  const names: string[] = [];
  for (const id of missing) {
    const mirror = LANDMARK_BY_ID[id]?.mirrorOf;
    if (!mirror || !absent.has(mirror)) {
      names.push(nameOf(id));
    } else if (id < mirror) {
      const name = nameOf(id).replace(/^(Left|Right)\s+/, "");
      names.push(name.charAt(0).toUpperCase() + name.slice(1));
    }
  }
  return names;
};

export const evaluateMetric = (def: MetricDef, resolver: LandmarkResolver, options: EvaluateOptions): MetricResult => {
  const reference = referenceForSex(def.reference, options.sex);
  const override = options.overrides?.[def.id];
  let value: number | null;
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
  // Hairline placement varies with recession and styling; treat trichion-based metrics as less
  // dependable even when the point itself was placed with high detector confidence.
  const hairlineFactor = def.sources.includes("trichion") ? 0.8 : 1;
  const reliability = Math.max(
    0,
    Math.min(1, (0.25 + 0.75 * confidence) * VIEW_RELIABILITY[options.view] * (canonical ? 1 : 0.88) * hairlineFactor),
  );

  const computedScore = value !== null && reference ? scoreValue(value, reference, options.curve) : null;
  const finalScore = override?.score !== undefined ? override.score : computedScore;
  // Naming what is not placed turns "missing landmarks" into something a person can act on.
  const missingSources = value === null ? unplacedSources(def, resolver, options.view) : [];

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
    ...(missingSources.length > 0 ? { missingSources } : {}),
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
  options: EvaluateOptions,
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
  (ids ?? Object.keys(METRIC_BY_ID))
    .map((id) => METRIC_BY_ID[id])
    .filter((m): m is MetricDef => !!m && m.views.includes(view));

/** Summary used by the dashboard: strongest and weakest metrics by score. */
export const rankMetrics = (results: readonly MetricResult[], direction: "best" | "worst", limit = 5): MetricResult[] =>
  [...results]
    .filter((r) => r.score !== null && r.value !== null && r.reliability >= 0.5)
    .sort((a, b) => (direction === "best" ? (b.score ?? 0) - (a.score ?? 0) : (a.score ?? 0) - (b.score ?? 0)))
    .slice(0, limit);
