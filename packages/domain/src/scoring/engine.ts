/**
 * Scoring engine.
 *
 * The engine is profile-agnostic and fully deterministic. It performs four steps, all of which are
 * reported back to the user:
 *   1. Turn metric results and feature ratings into weighted contributions.
 *   2. Aggregate contributions into pillars (metric categories) using the profile's method.
 *   3. Aggregate contributions into regions (PSL-style) using the profile's method.
 *   4. Blend the two layers into an overall score, reporting coverage and provenance.
 *
 * Missing inputs are never silently replaced. The report lists them, says for each what is missing
 * (`InputState`), and coverage tells the user how much of the model actually had data.
 *
 * A pillar lists every input the profile asks for in it — also the metrics of a view that has no
 * photograph (since 0.5.2), and since 0.6.0 it aggregates all of them: under `renormalize` an absent
 * input drops out, so nothing moves; under `penalize` a pillar and a region now treat an absent
 * input alike (decision D2). See `tests/score-golden.test.ts` and `tests/score-golden-0.6.0.test.ts`.
 */
import type { ViewType } from "../landmarks/types";
import type { MetricProvenance, MetricResult } from "../metrics/types";
import { FEATURE_BY_ID } from "../features/catalog";
import type { FeatureRating } from "../features/catalog";
import { ALL_METRICS, METRIC_BY_ID } from "../metrics/registry";
import { missingLandmarkNames } from "../metrics/evaluate";
import { aggregateScores, coverageOf, formatScaled, normalizeMix, scaleScore, tierFor } from "./aggregate";
import {
  pillarLabel,
  type Contribution,
  type CoverageGap,
  type InputState,
  type MissingInput,
  type MissingUsage,
  type NotScoredValue,
  type PillarScore,
  type RegionScore,
  type ScoreReport,
  type ScoreRequest,
  type ScoringProfile,
} from "./types";

const trustFor = (profile: ScoringProfile, provenance: MetricProvenance, kind: "metric" | "feature"): number => {
  if (kind === "feature") {
    return provenance === "ai" ? profile.trustWeights.featureAi : profile.trustWeights.featureManual;
  }
  return profile.trustWeights[provenance] ?? 1;
};

const provenanceOfFeature = (rating: FeatureRating): MetricProvenance => (rating.source === "ai" ? "ai" : "manual");

/** What an absent input brings to an aggregate: a score at its full weight, or `null` — it drops out. */
type AbsentRule = (contribution: Contribution) => number | null;

/**
 * The profile's rule. With `renormalize`, absent inputs drop out of the denominator; with `penalize`
 * they keep their weight and receive the configured penalty score, which makes incomplete analyses
 * visibly incomplete instead of flattering them. The same in a pillar and in a region (since 0.6.0).
 * An input whose photograph was never added is penalised too, unless the profile exempts it
 * (`penalizeMissingViews: false`) — decision D2.
 */
export const absentRuleOf =
  (profile: ScoringProfile): AbsentRule =>
  (c) => {
    if (profile.missingData !== "penalize") return null;
    if (c.state === "no-view" && profile.penalizeMissingViews === false) return null;
    return profile.missingPenalty;
  };

/** Every absent input at one score: the two ends of what a score could be (`ScoreReport.range`). */
const absentAt =
  (score: number): AbsentRule =>
  () =>
    score;

const aggregationInputs = (
  contributions: readonly Contribution[],
  absent: AbsentRule,
): { score: number; weight: number }[] => {
  const out: { score: number; weight: number }[] = [];
  for (const c of contributions) {
    if (c.weight <= 0) continue;
    if (c.present && c.score !== null) {
      out.push({ score: c.score, weight: c.weight });
      continue;
    }
    const score = absent(c);
    if (score !== null) out.push({ score, weight: c.weight });
  }
  return out;
};

// ------------------------------------------------------------------------------------ wording
//
// One place for the sentences, so the Scoring page, the overview, the AI grounding and the exports
// cannot describe the same input differently.

const VIEW_NAME: Record<ViewType, string> = { front: "front", threeQuarter: "three-quarter", side: "side" };

/** "side", "front or three-quarter", "front, three-quarter or side". */
export const viewList = (views: readonly ViewType[]): string => {
  const names = views.map((view) => VIEW_NAME[view]);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
};

const article = (word: string): string => (/^[aeiou]/i.test(word) ? "an" : "a");

const nameList = (names: readonly string[], limit = 3): string =>
  names.length <= limit ? names.join(", ") : `${names.slice(0, limit).join(", ")} and ${names.length - limit} more`;

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Why a metric has no score. `result` is `undefined` when the metric was not evaluated on any view. */
const describeAbsentMetric = (
  views: readonly ViewType[],
  result: MetricResult | undefined,
  availableViews: ReadonlySet<ViewType> | null,
): { state: InputState; reason: string } => {
  if (!result) {
    const there = availableViews ? views.filter((view) => availableViews.has(view)) : [];
    if (there.length > 0) {
      return { state: "missing-landmark", reason: `No landmarks on the ${viewList(there)} photograph yet.` };
    }
    const names = viewList(views);
    return { state: "no-view", reason: `Needs ${article(names)} ${names} photograph.` };
  }
  if (result.value === null) {
    const measuredOn = result.sourceView ?? result.view;
    const missing = missingLandmarkNames(result.missingSources ?? [], measuredOn);
    const where = `the ${VIEW_NAME[measuredOn]} image`;
    if (missing.length > 0)
      return { state: "missing-landmark", reason: `Not placed on ${where}: ${nameList(missing)}.` };
    return {
      state: "missing-landmark",
      reason: result.error
        ? `No value on ${where}: ${result.error}.`
        : `No value on ${where}: a landmark it reads is not placed.`,
    };
  }
  return { state: "not-scored", reason: "Has a value, but no reference to score it against." };
};

export const computeScores = (request: ScoreRequest): ScoreReport => {
  const { profile, results, features, regionOverrides = {}, pillarOverrides = {} } = request;
  const resultById = new Map(results.map((r) => [r.metricId, r]));
  const featureById = new Map(features.map((f) => [f.featureId, f]));
  const availableViews = request.availableViews ? new Set(request.availableViews) : null;
  const absentRule = absentRuleOf(profile);

  const metricContribution = (metricId: string, weightOverride?: number): Contribution | null => {
    const def = METRIC_BY_ID[metricId];
    if (!def) return null;
    const weightBase = weightOverride ?? profile.metricWeights[metricId] ?? def.weight;
    if (weightBase <= 0) return null;
    const result = resultById.get(metricId);
    const present = !!result && result.value !== null && result.score !== null;
    const reliability = result?.reliability ?? 0;
    const provenance = result?.provenance ?? "measured";
    let weight = weightBase;
    if (profile.reliabilityWeighting && present) weight *= 0.35 + 0.65 * reliability;
    weight *= trustFor(profile, provenance, "metric");
    const absent = present ? null : describeAbsentMetric(def.views, result, availableViews);
    return {
      id: metricId,
      label: def.label,
      weight,
      score: present ? result!.score : null,
      present,
      provenance,
      reliability,
      formattedValue: result?.formatted,
      kind: "metric",
      state: absent ? absent.state : result!.override ? "overridden" : "measured",
      ...(absent ? { reason: absent.reason } : {}),
      views: [...def.views],
    };
  };

  const featureContribution = (featureId: string, weightOverride?: number): Contribution | null => {
    const def = FEATURE_BY_ID[featureId];
    if (!def) return null;
    const weightBase = weightOverride ?? profile.featureWeights[featureId] ?? def.weight;
    if (weightBase <= 0) return null;
    const rating = featureById.get(featureId);
    const present = !!rating && Number.isFinite(rating.value);
    const provenance = rating ? provenanceOfFeature(rating) : "manual";
    const weight = weightBase * trustFor(profile, provenance, "feature");
    return {
      id: featureId,
      label: def.label,
      weight,
      score: present ? rating!.value : null,
      present,
      provenance,
      reliability: rating?.confidence ?? (present ? 0.8 : 0),
      formattedValue: present ? `${rating!.value.toFixed(0)}/100` : undefined,
      kind: "feature",
      state: present ? "rated" : "unrated",
      ...(present ? {} : { reason: "Not rated." }),
    };
  };

  // ---------------------------------------------------------------- pillars
  //
  // A pillar holds the metrics of its category that were evaluated, in the order they were before
  // 0.5.2, followed by those that were not evaluated on any view (no photograph, or a photograph
  // nobody has marked). Since 0.6.0 it aggregates all of them under the profile's rule, as a region
  // does: under `renormalize` the absent ones drop out and every pillar score is what it was; under
  // `penalize` they count as the penalty (decision D2).
  const pillars: PillarScore[] = profile.categories
    .filter((c) => c.enabled && c.weight > 0)
    .map((category) => {
      let aggregated: Contribution[];
      let listedOnly: Contribution[] = [];
      if (category.id === "features") {
        aggregated = Object.keys(profile.featureWeights)
          .map((id) => featureContribution(id))
          .filter((c): c is Contribution => c !== null);
      } else {
        aggregated = results
          .filter((r) => r.category === category.id)
          .map((r) => metricContribution(r.metricId))
          .filter((c): c is Contribution => c !== null);
        listedOnly = ALL_METRICS.filter((def) => def.category === category.id && !resultById.has(def.id))
          .map((def) => metricContribution(def.id))
          .filter((c): c is Contribution => c !== null);
      }
      const contributions = [...aggregated, ...listedOnly];

      const score = aggregateScores(aggregationInputs(contributions, absentRule), category.aggregation);
      const override = pillarOverrides[category.id];
      return {
        id: category.id,
        label: pillarLabel(category.id),
        weight: category.weight,
        score: override ? override.score : score,
        coverage: coverageOf(contributions),
        photoCoverage: coverageOf(suppliedOnly(contributions)),
        aggregation: category.aggregation,
        contributions,
        manualOverride: override,
      };
    });

  // ---------------------------------------------------------------- regions
  const regions: RegionScore[] = profile.regions
    .filter((r) => r.enabled)
    .map((region) => {
      const contributions: Contribution[] = [
        ...Object.entries(region.metrics)
          .map(([id, w]) => metricContribution(id, w))
          .filter((c): c is Contribution => c !== null),
        ...Object.entries(region.features)
          .map(([id, w]) => featureContribution(id, w))
          .filter((c): c is Contribution => c !== null),
      ];
      const score = aggregateScores(aggregationInputs(contributions, absentRule), profile.aggregation);
      const mix: Partial<Record<MetricProvenance, number>> = {};
      for (const c of contributions) {
        if (!c.present) continue;
        mix[c.provenance] = (mix[c.provenance] ?? 0) + c.weight;
      }
      const override = regionOverrides[region.id];
      return {
        id: region.id,
        label: region.label,
        description: region.description,
        weight: region.weight,
        score: override ? override.score : score,
        coverage: coverageOf(contributions),
        photoCoverage: coverageOf(suppliedOnly(contributions)),
        contributions,
        provenanceMix: normalizeMix(mix),
        manualOverride: override,
      };
    });

  // ---------------------------------------------------------------- layers
  const { pillarLayer, regionLayer, overall } = blendLayers(pillars, regions, profile);

  // The two ends (P2): the same aggregation with every absent input at 0 and at 100. Overrides a
  // person set stay as they are — they are not missing.
  const rescored = (absent: AbsentRule): number | null => {
    const rePillars = pillars.map((pillar) => ({
      weight: pillar.weight,
      score: pillar.manualOverride
        ? pillar.manualOverride.score
        : aggregateScores(aggregationInputs(pillar.contributions, absent), pillar.aggregation),
    }));
    const reRegions = regions.map((region) => ({
      weight: region.weight,
      score: region.manualOverride
        ? region.manualOverride.score
        : aggregateScores(aggregationInputs(region.contributions, absent), profile.aggregation),
    }));
    return blendLayers(rePillars, reRegions, profile).overall;
  };

  // ---------------------------------------------------------------- provenance + coverage
  const allContributions = [...pillars.flatMap((p) => p.contributions), ...regions.flatMap((r) => r.contributions)];
  const mix: Partial<Record<MetricProvenance, number>> = {};
  for (const c of allContributions) {
    if (!c.present) continue;
    mix[c.provenance] = (mix[c.provenance] ?? 0) + c.weight;
  }

  // Coverage follows the score: each pillar and region has its own, the layer weighs them with the
  // weights it scores them with, and the two layers are blended with `profile.layers`. An input
  // counts where it is used, with the weight it has there — and a pillar with nothing evaluated
  // pulls the figure down by its full weight instead of vanishing from it.
  const modelLayers = { pillars: layerCoverage(pillars, (c) => c), regions: layerCoverage(regions, (c) => c) };
  const photoLayers = { pillars: layerCoverage(pillars, suppliedOnly), regions: layerCoverage(regions, suppliedOnly) };
  const coverage = blendCoverage(modelLayers, profile);
  const photoCoverage = blendCoverage(photoLayers, profile);

  const missing = collectMissingInputs(
    pillars,
    regions,
    (c) => c.reason ?? (c.kind === "feature" ? "Not rated." : "No value."),
  );
  const gaps = summariseGaps(missing);
  const basis = countBasis(pillars, regions);
  const partial = overall !== null && basis.scored < basis.asked;
  // No score, no range: what a missing input could do to a score that does not exist says nothing.
  const range =
    overall === null
      ? { low: null, high: null }
      : basis.scored < basis.asked
        ? { low: rescored(absentAt(0)), high: rescored(absentAt(100)) }
        : { low: overall, high: overall };

  // Custom metrics are computed and shown, and no profile gives them weight: say so where they are listed.
  const notScored: NotScoredValue[] = results
    .filter((result) => !METRIC_BY_ID[result.metricId])
    .map((result) => ({
      id: result.metricId,
      label: result.label,
      formattedValue: result.value === null ? undefined : result.formatted,
      reason:
        result.category === "custom"
          ? "Custom metrics are shown for reference. No profile gives them weight, so they cannot change a score."
          : "Not part of this scoring model.",
    }));

  const explanation = buildExplanation(
    profile,
    pillars,
    regions,
    pillarLayer,
    regionLayer,
    overall,
    { model: coverage, photo: photoCoverage, partial, gaps },
    normalizeMix(mix),
  );

  return {
    profileId: profile.id,
    profileName: profile.name,
    profileVersion: profile.version,
    scale: profile.scale,
    raw: overall,
    display: scaleScore(overall, profile.scale),
    displayLabel: formatScaled(overall, profile.scale),
    tier: tierFor(overall),
    coverage,
    photoCoverage,
    layerCoverage: modelLayers,
    partial,
    gaps,
    basis,
    range,
    notScored,
    provenanceMix: normalizeMix(mix),
    pillars,
    regions,
    layerScores: { pillars: pillarLayer, regions: regionLayer },
    missing,
    explanation,
    generatedAt: Date.now(),
  };
};

// ------------------------------------------------------------------------------------- layers

/** Pillar layer, region layer, and their blend with `profile.layers`. */
const blendLayers = (
  pillars: readonly { score: number | null; weight: number }[],
  regions: readonly { score: number | null; weight: number }[],
  profile: ScoringProfile,
): { pillarLayer: number | null; regionLayer: number | null; overall: number | null } => {
  const layer = (owners: readonly { score: number | null; weight: number }[]) =>
    aggregateScores(
      owners
        .filter((owner) => owner.score !== null)
        .map((owner) => ({ score: owner.score as number, weight: owner.weight })),
      profile.aggregation,
    );
  const pillarLayer = layer(pillars);
  const regionLayer = layer(regions);
  const items: { score: number; weight: number }[] = [];
  if (pillarLayer !== null && profile.layers.pillars > 0)
    items.push({ score: pillarLayer, weight: profile.layers.pillars });
  if (regionLayer !== null && profile.layers.regions > 0)
    items.push({ score: regionLayer, weight: profile.layers.regions });
  return { pillarLayer, regionLayer, overall: aggregateScores(items, profile.aggregation) };
};

/** Distinct inputs with weight (`kind` + `id`) in owners no one overrode, and how many of them have a score anywhere. */
const countBasis = (
  pillars: readonly { contributions: readonly Contribution[]; manualOverride?: unknown }[],
  regions: readonly { contributions: readonly Contribution[]; manualOverride?: unknown }[],
): { scored: number; asked: number } => {
  const present = new Map<string, boolean>();
  // A pillar or region a person overrode rests on that person's score, not on its inputs.
  for (const owner of [...pillars, ...regions])
    for (const c of owner.manualOverride ? [] : owner.contributions) {
      if (!(c.weight > 0)) continue;
      const key = `${c.kind}:${c.id}`;
      present.set(key, (present.get(key) ?? false) || (c.present && c.score !== null));
    }
  let scored = 0;
  for (const value of present.values()) if (value) scored += 1;
  return { scored, asked: present.size };
};

// ----------------------------------------------------------------------------------- coverage

/** The inputs whose photograph exists: everything except `no-view`. */
const suppliedOnly = (contributions: readonly Contribution[]): Contribution[] =>
  contributions.filter((c) => c.state !== "no-view");

const positiveWeight = (contributions: readonly Contribution[]): number =>
  contributions.reduce((sum, c) => sum + (c.weight > 0 ? c.weight : 0), 0);

/**
 * Coverage of one layer: the coverage of each pillar (or region), weighted by the weight the layer
 * scores it with. An owner that asks for nothing — or, for photo coverage, only for photographs that
 * were never added — has no coverage to speak of and is left out. `null`: nothing is left.
 */
const layerCoverage = (
  owners: readonly { weight: number; contributions: readonly Contribution[] }[],
  select: (contributions: readonly Contribution[]) => readonly Contribution[],
): number | null => {
  let weighted = 0;
  let total = 0;
  for (const owner of owners) {
    if (!(owner.weight > 0)) continue;
    const inputs = select(owner.contributions);
    if (positiveWeight(inputs) <= 0) continue;
    weighted += owner.weight * coverageOf(inputs);
    total += owner.weight;
  }
  return total > 0 ? weighted / total : null;
};

const blendCoverage = (layers: { pillars: number | null; regions: number | null }, profile: ScoringProfile): number => {
  let weighted = 0;
  let total = 0;
  if (layers.pillars !== null && profile.layers.pillars > 0) {
    weighted += layers.pillars * profile.layers.pillars;
    total += profile.layers.pillars;
  }
  if (layers.regions !== null && profile.layers.regions > 0) {
    weighted += layers.regions * profile.layers.regions;
    total += profile.layers.regions;
  }
  return total > 0 ? Math.max(0, Math.min(1, weighted / total)) : 0;
};

/**
 * Groups the absent inputs by what would supply them: a photograph of a view, landmarks on a view,
 * a rating. Ordered by how many inputs each action would bring in.
 */
export const summariseGaps = (missing: readonly MissingInput[]): CoverageGap[] => {
  const groups = new Map<string, CoverageGap>();
  for (const item of missing) {
    const state: InputState = item.state ?? (item.kind === "feature" ? "unrated" : "missing-landmark");
    const views = state === "no-view" ? (item.views ?? []) : [];
    const key = `${state}:${views.join("+")}`;
    const group = groups.get(key) ?? {
      state,
      count: 0,
      ...(views.length > 0 ? { views: [...views] } : {}),
      action: "",
    };
    group.count += 1;
    groups.set(key, group);
  }
  const order: InputState[] = ["no-view", "missing-landmark", "unrated", "not-scored"];
  return [...groups.values()]
    .map((group) => ({ ...group, action: gapAction(group) }))
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.count - a.count);
};

const gapAction = (gap: Omit<CoverageGap, "action">): string => {
  if (gap.state === "no-view") {
    const names = viewList(gap.views ?? []);
    return `Add ${article(names)} ${names} photograph: ${plural(gap.count, "input needs", "inputs need")} one.`;
  }
  if (gap.state === "missing-landmark")
    return `Place the missing landmarks: ${plural(gap.count, "input has", "inputs have")} no value yet.`;
  if (gap.state === "unrated")
    return `Rate the features: ${plural(gap.count, "feature is", "features are")} not rated.`;
  return `${plural(gap.count, "input has", "inputs have")} a value but no reference to score it against.`;
};

/** "30 inputs need a side photograph, 32 features are not rated" — the headline's short form of the gaps. */
export const describeGaps = (gaps: readonly CoverageGap[]): string =>
  gaps
    .map((gap) => {
      if (gap.state === "no-view") {
        const names = viewList(gap.views ?? []);
        return `${plural(gap.count, "input needs", "inputs need")} ${article(names)} ${names} photograph`;
      }
      if (gap.state === "missing-landmark") return `${plural(gap.count, "input is", "inputs are")} missing landmarks`;
      if (gap.state === "unrated") return `${plural(gap.count, "feature is", "features are")} not rated`;
      return `${plural(gap.count, "input has", "inputs have")} no reference`;
    })
    .join(", ");

const missingKey = (item: { kind: string; id: string }): string => `${item.kind}:${item.id}`;

const byWeightThenLabel = (a: MissingInput, b: MissingInput): number =>
  b.weight - a.weight ||
  (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Lists every absent input once.
 *
 * A profile may use the same metric or feature in a pillar and in a region (the PSL profile does this
 * for 65 inputs). Each of those places waits for the input, but it is still one missing input: listing
 * it per place produced duplicate rows, duplicate React keys and an inflated gap count. The places are
 * kept in `usedBy`, in profile order, so nothing about the model is hidden.
 */
export const collectMissingInputs = (
  pillars: readonly PillarScore[],
  regions: readonly RegionScore[],
  reasonFor: (contribution: Contribution) => string,
): MissingInput[] => {
  const byKey = new Map<string, MissingInput & { usedBy: MissingUsage[] }>();
  const visit = (layer: MissingUsage["layer"], owner: { id: string; label: string }, contribution: Contribution) => {
    if (contribution.present || contribution.kind === "region") return;
    const key = missingKey(contribution);
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        id: contribution.id,
        kind: contribution.kind,
        label: contribution.label,
        weight: contribution.weight,
        reason: reasonFor(contribution),
        usedBy: [],
        ...(contribution.state ? { state: contribution.state } : {}),
        ...(contribution.views ? { views: [...contribution.views] } : {}),
      };
      byKey.set(key, entry);
    }
    entry.weight = Math.max(entry.weight, contribution.weight);
    entry.usedBy.push({ layer, id: owner.id, label: owner.label, weight: contribution.weight });
  };
  for (const pillar of pillars) for (const c of pillar.contributions) visit("pillar", pillar, c);
  for (const region of regions) for (const c of region.contributions) visit("region", region, c);
  return [...byKey.values()].sort(byWeightThenLabel);
};

const pct = (v: number) => `${Math.round(v * 100)}%`;

const buildExplanation = (
  profile: ScoringProfile,
  pillars: PillarScore[],
  regions: RegionScore[],
  pillarLayer: number | null,
  regionLayer: number | null,
  overall: number | null,
  coverage: { model: number; photo: number; partial: boolean; gaps: readonly CoverageGap[] },
  mix: Partial<Record<MetricProvenance, number>>,
): string[] => {
  const lines: string[] = [];
  lines.push(
    `Profile “${profile.name}” v${profile.version}: ${profile.aggregation} aggregation, ${profile.curve.kind} scoring curve, scale ${profile.scale.min}–${profile.scale.max}.`,
  );
  if (pillars.length) {
    const active = pillars.filter((p) => p.score !== null);
    lines.push(
      `${active.length}/${pillars.length} pillars contributed to the category layer: ` +
        active.map((p) => `${p.label} ${p.score!.toFixed(1)} (w ${p.weight})`).join(", ") +
        (active.length < pillars.length
          ? `. Missing: ${pillars
              .filter((p) => p.score === null)
              .map((p) => p.label)
              .join(", ")}.`
          : "."),
    );
  }
  if (regions.length) {
    const active = regions.filter((r) => r.score !== null);
    lines.push(
      `Region layer used ${active.length}/${regions.length} regions: ` +
        active.map((r) => `${r.label} ${r.score!.toFixed(1)}`).join(", ") +
        ".",
    );
  }
  if (pillarLayer !== null || regionLayer !== null) {
    lines.push(
      `Layer blend — categories ${pillarLayer === null ? "n/a" : pillarLayer.toFixed(1)} × ${profile.layers.pillars}, regions ${
        regionLayer === null ? "n/a" : regionLayer.toFixed(1)
      } × ${profile.layers.regions}.`,
    );
  }
  lines.push(
    `${profile.reliabilityWeighting ? "Reliability weighting is on, so low-confidence landmarks count less. " : ""}Coverage of the model is ${pct(coverage.model)}; ${
      profile.missingData === "penalize"
        ? profile.penalizeMissingViews === false
          ? `missing inputs keep their weight and score ${profile.missingPenalty}/100, as the profile's penalise policy says — except inputs whose photograph was never added, which this profile exempts.`
          : `missing inputs keep their weight and score ${profile.missingPenalty}/100, as the profile's penalise policy says — also inputs whose photograph was never added.`
        : "missing inputs are renormalised away, never imputed."
    }`,
  );
  if (coverage.gaps.length > 0) {
    lines.push(
      `${coverage.partial ? "Partial: some inputs the profile asks for have no score. " : ""}Not evaluated: ${describeGaps(coverage.gaps)}. On the photographs that were supplied, ${pct(coverage.photo)} of the work is done.`,
    );
  }
  const mixParts = (Object.entries(mix) as [MetricProvenance, number][])
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${k} ${pct(v)}`);
  if (mixParts.length) lines.push(`Provenance mix: ${mixParts.join(", ")}.`);
  lines.push(
    overall === null
      ? "No score could be produced — the profile has no evaluated inputs."
      : `Overall ${formatScaled(overall, profile.scale)} (${overall.toFixed(1)}/100 internal).`,
  );
  return lines;
};
