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
 * Missing inputs are never silently replaced. The report lists them, and coverage tells the user
 * how much of the model actually had data.
 */
import type { MetricProvenance, MetricResult } from "../metrics/types";
import { FEATURE_BY_ID } from "../features/catalog";
import type { FeatureRating } from "../features/catalog";
import { METRIC_BY_ID } from "../metrics/registry";
import { aggregateScores, coverageOf, formatScaled, normalizeMix, scaleScore, tierFor } from "./aggregate";
import {
  pillarLabel,
  type Contribution,
  type MissingInput,
  type MissingUsage,
  type PillarScore,
  type RegionScore,
  type ScoreReport,
  type ScoreRequest,
  type ScoringProfile,
} from "./types";

const featureLabel = (id: string) => FEATURE_BY_ID[id]?.label ?? id;

const trustFor = (profile: ScoringProfile, provenance: MetricProvenance, kind: "metric" | "feature"): number => {
  if (kind === "feature") {
    return provenance === "ai" ? profile.trustWeights.featureAi : profile.trustWeights.featureManual;
  }
  return profile.trustWeights[provenance] ?? 1;
};

const provenanceOfFeature = (rating: FeatureRating): MetricProvenance => (rating.source === "ai" ? "ai" : "manual");

/**
 * Turn contributions into aggregation inputs. With `renormalize`, absent inputs simply drop out
 * of the denominator; with `penalize` they keep their weight and receive the configured penalty
 * score, which makes incomplete analyses visibly incomplete instead of flattering them.
 */
const aggregationInputs = (
  contributions: readonly Contribution[],
  profile: ScoringProfile
): { score: number; weight: number }[] => {
  const out: { score: number; weight: number }[] = [];
  for (const c of contributions) {
    if (c.weight <= 0) continue;
    if (c.present && c.score !== null) out.push({ score: c.score, weight: c.weight });
    else if (profile.missingData === "penalize") out.push({ score: profile.missingPenalty, weight: c.weight });
  }
  return out;
};

export const computeScores = (request: ScoreRequest): ScoreReport => {
  const { profile, results, features, regionOverrides = {}, pillarOverrides = {} } = request;
  const resultById = new Map(results.map((r) => [r.metricId, r]));
  const featureById = new Map(features.map((f) => [f.featureId, f]));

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
    };
  };

  // ---------------------------------------------------------------- pillars
  const pillars: PillarScore[] = profile.categories
    .filter((c) => c.enabled && c.weight > 0)
    .map((category) => {
      const contributions: Contribution[] =
        category.id === "features"
          ? Object.keys(profile.featureWeights)
              .map((id) => featureContribution(id))
              .filter((c): c is Contribution => c !== null)
          : results
              .filter((r) => r.category === category.id)
              .map((r) => metricContribution(r.metricId))
              .filter((c): c is Contribution => c !== null);

      const score = aggregateScores(aggregationInputs(contributions, profile), category.aggregation);
      const override = pillarOverrides[category.id];
      return {
        id: category.id,
        label: pillarLabel(category.id),
        weight: category.weight,
        score: override ? override.score : score,
        coverage: coverageOf(contributions),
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
      const score = aggregateScores(aggregationInputs(contributions, profile), profile.aggregation);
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
        contributions,
        provenanceMix: normalizeMix(mix),
        manualOverride: override,
      };
    });

  // ---------------------------------------------------------------- layers
  const pillarLayer = aggregateScores(
    pillars.filter((p) => p.score !== null).map((p) => ({ score: p.score as number, weight: p.weight })),
    profile.aggregation
  );
  const regionLayer = aggregateScores(
    regions.filter((r) => r.score !== null).map((r) => ({ score: r.score as number, weight: r.weight })),
    profile.aggregation
  );

  const layerItems: { score: number; weight: number }[] = [];
  if (pillarLayer !== null && profile.layers.pillars > 0) layerItems.push({ score: pillarLayer, weight: profile.layers.pillars });
  if (regionLayer !== null && profile.layers.regions > 0) layerItems.push({ score: regionLayer, weight: profile.layers.regions });
  const overall = aggregateScores(layerItems, profile.aggregation);

  // ---------------------------------------------------------------- provenance + coverage
  const allContributions = [...pillars.flatMap((p) => p.contributions), ...regions.flatMap((r) => r.contributions)];
  const mix: Partial<Record<MetricProvenance, number>> = {};
  for (const c of allContributions) {
    if (!c.present) continue;
    mix[c.provenance] = (mix[c.provenance] ?? 0) + c.weight;
  }

  // Coverage is measured over unique inputs, not over aggregation layers, so an empty pillar
  // cannot masquerade as full coverage.
  const unique = new Map<string, Contribution>();
  for (const c of allContributions) unique.set(`${c.kind}:${c.id}`, c);
  const coverage = coverageOf([...unique.values()].map((c) => ({ weight: c.weight, present: c.present })));

  const missing = collectMissingInputs(pillars, regions, (c) =>
    c.kind === "feature" ? "Feature not rated" : resultById.get(c.id)?.error ?? "Missing landmarks"
  );

  const explanation = buildExplanation(profile, pillars, regions, pillarLayer, regionLayer, overall, coverage, normalizeMix(mix));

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
    provenanceMix: normalizeMix(mix),
    pillars,
    regions,
    layerScores: { pillars: pillarLayer, regions: regionLayer },
    missing,
    explanation,
    generatedAt: Date.now(),
  };
};

const missingKey = (item: { kind: string; id: string }): string => `${item.kind}:${item.id}`;

const byWeightThenLabel = (a: MissingInput, b: MissingInput): number =>
  b.weight - a.weight || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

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
  reasonFor: (contribution: Contribution) => string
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
  coverage: number,
  mix: Partial<Record<MetricProvenance, number>>
): string[] => {
  const lines: string[] = [];
  lines.push(
    `Profile “${profile.name}” v${profile.version}: ${profile.aggregation} aggregation, ${profile.curve.kind} scoring curve, scale ${profile.scale.min}–${profile.scale.max}.`
  );
  if (pillars.length) {
    const active = pillars.filter((p) => p.score !== null);
    lines.push(
      `${active.length}/${pillars.length} pillars contributed to the category layer: ` +
        active.map((p) => `${p.label} ${p.score!.toFixed(1)} (w ${p.weight})`).join(", ") +
        (active.length < pillars.length ? `. Missing: ${pillars.filter((p) => p.score === null).map((p) => p.label).join(", ")}.` : ".")
    );
  }
  if (regions.length) {
    const active = regions.filter((r) => r.score !== null);
    lines.push(
      `Region layer used ${active.length}/${regions.length} regions: ` +
        active.map((r) => `${r.label} ${r.score!.toFixed(1)}`).join(", ") +
        "."
    );
  }
  if (pillarLayer !== null || regionLayer !== null) {
    lines.push(
      `Layer blend — categories ${pillarLayer === null ? "n/a" : pillarLayer.toFixed(1)} × ${profile.layers.pillars}, regions ${
        regionLayer === null ? "n/a" : regionLayer.toFixed(1)
      } × ${profile.layers.regions}.`
    );
  }
  lines.push(
    `${profile.reliabilityWeighting ? "Reliability weighting is on, so low-confidence landmarks count less. " : ""}Coverage of the model is ${pct(coverage)}; ${
      profile.missingData === "penalize"
        ? `missing inputs keep their weight and score ${profile.missingPenalty}/100, as the profile's penalise policy says.`
        : "missing inputs are renormalised away, never imputed."
    }`
  );
  const mixParts = (Object.entries(mix) as [MetricProvenance, number][])
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${k} ${pct(v)}`);
  if (mixParts.length) lines.push(`Provenance mix: ${mixParts.join(", ")}.`);
  lines.push(
    overall === null
      ? "No score could be produced — the profile has no evaluated inputs."
      : `Overall ${formatScaled(overall, profile.scale)} (${overall.toFixed(1)}/100 internal).`
  );
  return lines;
};
