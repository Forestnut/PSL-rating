/**
 * Analysis computation pipeline.
 *
 * One function produces every derived value an analysis screen needs. It is deliberately pure with
 * respect to the analysis object: pass an analysis in, get a computation out. That makes the
 * dashboard, editor, scoring and AI context all observe identical numbers, and makes the pipeline
 * straightforward to test.
 */
import { LandmarkResolver, type ResolverImageInfo } from "../landmarks/resolver";
import type { ViewType } from "../landmarks/types";
import { ALL_METRICS, METRIC_BY_ID } from "../metrics/registry";
import { evaluateMetric, type EvaluateOptions, type MetricOverride } from "../metrics/evaluate";
import type { MetricResult } from "../metrics/types";
import { scoreValue, formatValue, type CurveOptions } from "../metrics/reference";
import { compileFormula } from "../expression/parser";
import { evaluateFormula } from "../expression/evaluate";
import { computeScores } from "../scoring/engine";
import type { ScoringProfile, ScoreReport } from "../scoring/types";
import { evaluateMeasurement, type MeasurementResult } from "./measurements";
import { ENGINE_VERSION, type Analysis, type AnalysisSnapshot, type CustomMetricDef } from "./types";

export interface AnalysisComputation {
  resolvers: Partial<Record<ViewType, LandmarkResolver>>;
  /** Metric results per view, including duplicates across views (kept for the editor and tables). */
  resultsByView: Record<ViewType, MetricResult[]>;
  /** One result per metric id, taken from its canonical/best view — this is what scoring uses. */
  scoringResults: MetricResult[];
  customResults: MetricResult[];
  scores: ScoreReport;
  measurements: MeasurementResult[];
  missingLandmarks: Record<ViewType, string[]>;
  /** Per-view share of metrics that produced a value. */
  completeness: Record<ViewType, number>;
  imageInfo: Partial<Record<ViewType, ResolverImageInfo>>;
  errors: string[];
}

const VIEWS: readonly ViewType[] = ["front", "threeQuarter", "side"];

export const buildResolvers = (
  analysis: Analysis,
): {
  resolvers: Partial<Record<ViewType, LandmarkResolver>>;
  imageInfo: Partial<Record<ViewType, ResolverImageInfo>>;
} => {
  const resolvers: Partial<Record<ViewType, LandmarkResolver>> = {};
  const imageInfo: Partial<Record<ViewType, ResolverImageInfo>> = {};
  for (const view of VIEWS) {
    const set = analysis.landmarkSets[view];
    if (!set) continue;
    const image = analysis.images.find((i) => i.role === view);
    const info = image ? { width: image.width, height: image.height } : undefined;
    if (info) imageInfo[view] = info;
    resolvers[view] = new LandmarkResolver(set, info);
  }
  return { resolvers, imageInfo };
};

const customMetricToResult = (
  def: CustomMetricDef,
  resolver: LandmarkResolver,
  landmarks: ReadonlySet<string>,
  overrides: Record<string, MetricOverride>,
  curve: CurveOptions,
): MetricResult => {
  const compiled = compileFormula(def.formula, { landmarks });
  let value: number | null = null;
  let error: string | undefined;
  if (!compiled.ok) {
    error = compiled.error.message;
  } else {
    value = evaluateFormula(compiled.formula, (id) => resolver.get(id));
    if (value === null) error = "Missing landmark or undefined result";
  }
  const override = overrides[def.id];
  if (override?.value !== undefined) value = override.value;
  const score = value !== null && def.reference ? scoreValue(value, def.reference, curve) : null;
  return {
    metricId: def.id,
    label: def.name,
    category: "custom",
    group: def.group,
    view: def.views[0] ?? resolver.view,
    unit: def.unit,
    value,
    formatted: formatValue(value, def.unit),
    score: override?.score ?? score,
    baseScore: score,
    reliability: resolver.sourceConfidence(compiled.ok ? compiled.formula.landmarkIds : []),
    reference: def.reference,
    provenance: override?.value !== undefined || override?.score !== undefined ? "manual" : "measured",
    override,
    error,
  };
};

export const computeAnalysis = (analysis: Analysis): AnalysisComputation => {
  const errors: string[] = [];
  const { resolvers, imageInfo } = buildResolvers(analysis);
  const overrides = analysis.metricOverrides;
  const referenceSex = analysis.settings.referenceSex ?? analysis.settings.targetSex;

  const resultsByView: Record<ViewType, MetricResult[]> = { front: [], threeQuarter: [], side: [] };
  const missingLandmarks: Record<ViewType, string[]> = { front: [], threeQuarter: [], side: [] };
  const completeness: Record<ViewType, number> = { front: 0, threeQuarter: 0, side: 0 };

  for (const view of VIEWS) {
    const resolver = resolvers[view];
    if (!resolver) continue;
    const options: EvaluateOptions = {
      view,
      sex: referenceSex,
      overrides,
      curve: { kind: analysis.profile.curve.kind, sigmaScale: analysis.profile.curve.sigmaScale },
    };
    const applicable = ALL_METRICS.filter((m) => m.views.includes(view));
    const evaluated: MetricResult[] = [];
    for (const def of applicable) {
      const result = evaluateMetric(def, resolver, options);
      evaluated.push(result);
      if (result.error && result.value === null) errors.push(`${def.id}: ${result.error}`);
    }
    resultsByView[view] = evaluated;
    missingLandmarks[view] = resolver.missingCore();
    const withValue = evaluated.filter((r) => r.value !== null).length;
    completeness[view] = applicable.length ? withValue / applicable.length : 0;

    const landmarkUniverse = new Set<string>([
      ...Object.keys(resolver.set.points),
      ...resolver.set.customDefs.map((c) => c.id),
    ]);
    for (const custom of analysis.customMetrics) {
      if (!custom.views.includes(view)) continue;
      const result = customMetricToResult(custom, resolver, landmarkUniverse, overrides, options.curve ?? {});
      // `evaluated` is the array stored in `resultsByView[view]`; pushing to both listed every custom metric twice.
      evaluated.push(result);
      if (result.error) errors.push(`custom ${custom.id}: ${result.error}`);
    }
  }

  // ---------------------------------------------------------------- canonical results
  const scoringResults: MetricResult[] = [];
  const customResults: MetricResult[] = [];
  const seen = new Set<string>();
  const availableViews = VIEWS.filter((v) => !!resolvers[v]);

  for (const def of ALL_METRICS) {
    const candidates = availableViews
      .filter((v) => def.views.includes(v))
      .map((v) => resultsByView[v].find((r) => r.metricId === def.id))
      .filter((r): r is MetricResult => !!r);
    if (candidates.length === 0) continue;
    // Prefer the metric's canonical view; otherwise the view with the best reliability.
    const preferred = candidates.find((c) => c.view === def.views[0]);
    const best = preferred ?? [...candidates].sort((a, b) => b.reliability - a.reliability)[0];
    if (seen.has(def.id)) continue;
    seen.add(def.id);
    scoringResults.push(fileUnderCanonicalView(best, def.views[0]));
  }

  for (const custom of analysis.customMetrics) {
    const candidates = availableViews
      .filter((v) => custom.views.includes(v))
      .map((v) => resultsByView[v].find((r) => r.metricId === custom.id))
      .filter((r): r is MetricResult => !!r);
    if (candidates.length === 0) continue;
    const preferred = candidates.find((c) => c.view === custom.views[0]) ?? candidates[0];
    customResults.push(preferred);
  }

  // A view exists when it has a photograph or landmarks. The engine uses this only to word an absent
  // input — "add a side photograph" against "no landmarks on the side photograph yet".
  const existingViews = VIEWS.filter(
    (view) => !!resolvers[view] || analysis.images.some((image) => image.role === view),
  );

  const scores = computeScores({
    profile: analysis.profile,
    results: [...scoringResults, ...customResults],
    features: analysis.featureRatings,
    regionOverrides: analysis.regionOverrides ?? {},
    pillarOverrides: analysis.pillarOverrides ?? {},
    availableViews: existingViews,
  });

  const measurements = analysis.measurements
    .filter((m) => !!resolvers[m.view])
    .map((m) => evaluateMeasurement(m, resolvers[m.view]!));

  return {
    resolvers,
    resultsByView,
    scoringResults: [...scoringResults, ...customResults],
    customResults,
    scores,
    measurements,
    missingLandmarks,
    completeness,
    imageInfo,
    errors,
  };
};

/**
 * Files a result under the metric's canonical view, which is how scoring results are grouped — and
 * keeps the photograph the value was really measured on in `sourceView`. Before 0.5.2 the source was
 * overwritten, so a front metric read from a three-quarter image looked like a front-view value.
 */
const fileUnderCanonicalView = (result: MetricResult, view: ViewType): MetricResult =>
  result.view === view ? result : { ...result, view, sourceView: result.view };

export const createSnapshot = (
  analysis: Analysis,
  computation: AnalysisComputation,
  profile: ScoringProfile = analysis.profile,
): AnalysisSnapshot => {
  const pillars = Object.fromEntries(computation.scores.pillars.map((p) => [p.id, p.score]));
  const regions = Object.fromEntries(computation.scores.regions.map((r) => [r.id, r.score]));
  return {
    id: `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    engineVersion: ENGINE_VERSION,
    profile: structuredClone(profile),
    results: {
      front: computation.resultsByView.front,
      threeQuarter: computation.resultsByView.threeQuarter,
      side: computation.resultsByView.side,
    },
    scores: computation.scores,
    features: analysis.featureRatings.map((f) => ({ ...f })),
    summary: {
      overall: computation.scores.raw,
      pillars,
      regions,
      coverage: computation.scores.coverage,
      ...(computation.scores.photoCoverage === undefined ? {} : { photoCoverage: computation.scores.photoCoverage }),
    },
  };
};

/** Metrics grouped by category with their canonical view, used by the metric browser. */
export const metricGroupsForView = (view: ViewType) => ALL_METRICS.filter((m) => m.views.includes(view));

export const metricDef = (id: string) => METRIC_BY_ID[id];
