/**
 * What the scoring decisions do to a score — computed outside the engine.
 *
 * `docs/design/scoring-decisions.md` quotes numbers for decision D2 (does `penalize` penalise a
 * missing photograph), decision D5 (the confidence of a landmark a person corrected) and the way
 * coverage is reported. Engine 0.6.0 built the chosen variants; this module still computes every
 * variant, and the 0.5 rule, without touching the engine:
 *
 * - D2 and the score range are a second aggregation of the inputs the engine reports
 *   (`ScoreReport.pillars[].contributions`, `regions[].contributions`), done with the engine's own
 *   `aggregateScores`. `reaggregate` with `ENGINE_RULE` must reproduce the engine's result — the
 *   test asserts that for every case before it trusts any variant.
 * - D5 needs no second aggregation: a variant is the same analysis with other confidence values on
 *   the corrected points, run through the unmodified engine.
 *
 * The faces are synthetic (`fixtures.ts`). The numbers say how the engine behaves, not how any face
 * scores.
 */
import { computeAnalysis, type AnalysisComputation } from "../src/analysis/compute";
import { emptyAnalysis, type Analysis } from "../src/analysis/types";
import { FEATURES } from "../src/features/catalog";
import { LANDMARK_BY_ID } from "../src/landmarks/catalog";
import type { LandmarkPoint, LandmarkSet, ViewType } from "../src/landmarks/types";
import { aggregateScores, scaleScore } from "../src/scoring/aggregate";
import { BUILT_IN_PROFILES, cloneProfile } from "../src/scoring/profiles";
import { plateau } from "./plateau";
import type { Contribution, ScoringProfile } from "../src/scoring/types";
import { frontSet, sideSet } from "./fixtures";

// --------------------------------------------------------------------------------- photographs

export type PhotoSet = "front" | "front+side" | "front+threeQuarter" | "front+threeQuarter+side";

export const PHOTO_SETS: readonly PhotoSet[] = ["front", "front+side", "front+threeQuarter", "front+threeQuarter+side"];

const VIEWS_OF: Record<PhotoSet, ViewType[]> = {
  front: ["front"],
  "front+side": ["front", "side"],
  "front+threeQuarter": ["front", "threeQuarter"],
  "front+threeQuarter+side": ["front", "threeQuarter", "side"],
};

/** Deterministic noise: the same seed gives the same face on every machine. */
const mulberry32 = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * The fixture with every landmark moved by up to `amplitude` pixels each way. The fixtures are
 * near-ideal — nearly every metric scores 100, and re-weighting equal scores moves nothing — so the
 * effect of a weight has to be shown on a face whose metrics differ. On a profile both halves of a
 * pair are the same point and move together.
 */
const moved = (set: LandmarkSet, seed: number, amplitude: number): LandmarkSet => {
  const random = mulberry32(seed);
  const offsets = new Map<string, [number, number]>();
  const points: Record<string, LandmarkPoint> = {};
  for (const id of Object.keys(set.points).sort()) {
    const key = set.view === "side" ? id.replace(/\.[lr]$/, "") : id;
    if (!offsets.has(key)) offsets.set(key, [(random() * 2 - 1) * amplitude, (random() * 2 - 1) * amplitude]);
    const [dx, dy] = offsets.get(key)!;
    points[id] = { ...set.points[id], x: set.points[id].x + dx, y: set.points[id].y + dy };
  }
  return { ...set, points };
};

export type Face = "ideal" | "uneven";

/** `ideal`: the fixtures as they are. `uneven`: every landmark moved by up to 14 px (image 1000 × 1200). */
export const landmarkSet = (face: Face, view: ViewType): LandmarkSet => {
  const base: LandmarkSet = view === "side" ? sideSet() : { ...frontSet(), view };
  if (face === "ideal") return base;
  return moved(base, view === "front" ? 11 : view === "threeQuarter" ? 23 : 37, 14);
};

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

export interface CaseOptions {
  profile?: string;
  /** Changes to the profile: the policy under test. */
  policy?: (profile: ScoringProfile) => void;
  /** Changes to a landmark set before it is scored. */
  landmarks?: (set: LandmarkSet, view: ViewType) => LandmarkSet;
  /** Photographs that exist without landmarks. */
  unmarked?: ViewType[];
  /** How many features are rated (in catalogue order), each at this value. */
  rated?: { count: number; value: number };
}

export const buildAnalysis = (face: Face, photos: PhotoSet, options: CaseOptions = {}): Analysis => {
  const profile = plateau(
    cloneProfile(BUILT_IN_PROFILES.find((candidate) => candidate.id === (options.profile ?? "psl"))!),
  );
  options.policy?.(profile);
  // Default settings, as in `docs/design/scoring-semantics.md`: no reference sex chosen.
  const analysis = emptyAnalysis("scoring-variant", profile);
  for (const view of VIEWS_OF[photos]) {
    const set = landmarkSet(face, view);
    analysis.landmarkSets[view] = options.landmarks ? options.landmarks(set, view) : set;
  }
  analysis.images = [...VIEWS_OF[photos], ...(options.unmarked ?? [])].map(image);
  if (options.rated) {
    analysis.featureRatings = FEATURES.slice(0, options.rated.count).map((feature) => ({
      featureId: feature.id,
      value: options.rated!.value,
      source: "manual" as const,
      at: 1,
    }));
  }
  return analysis;
};

export const penalize =
  (penalty: number) =>
  (profile: ScoringProfile): void => {
    profile.missingData = "penalize";
    profile.missingPenalty = penalty;
  };

// ------------------------------------------------------------------------- a second aggregation

/** What an input brings to an aggregate: a score with a weight, or nothing. */
export type Rule = (input: {
  contribution: Contribution;
  layer: "pillar" | "region";
  evaluated: boolean;
  profile: ScoringProfile;
}) => { score: number; weight: number } | null;

const present = (c: Contribution) => c.present && c.score !== null;

/**
 * The engine before 0.6.0 (0.5.x). Under `penalize` a region penalised every absent input; a pillar
 * penalised an absent input only when the metric was evaluated — so not the metrics of a view that
 * has no photograph, and not those of a photograph nobody has marked. Kept to say what D2 changed.
 */
export const RULE_0_5: Rule = ({ contribution: c, layer, evaluated, profile }) => {
  if (present(c)) return { score: c.score as number, weight: c.weight };
  if (profile.missingData !== "penalize") return null;
  if (layer === "pillar" && !evaluated) return null;
  return { score: profile.missingPenalty, weight: c.weight };
};

/** D2, variant B: a photograph that was never added is exempt in both layers; everything else that is absent is penalised in both. */
export const EXEMPT_MISSING_PHOTOGRAPH: Rule = ({ contribution: c, profile }) => {
  if (present(c)) return { score: c.score as number, weight: c.weight };
  if (profile.missingData !== "penalize" || c.state === "no-view") return null;
  return { score: profile.missingPenalty, weight: c.weight };
};

/** D2, variant C: every absent input is penalised in both layers, a missing photograph included. */
export const PENALIZE_MISSING_PHOTOGRAPH: Rule = ({ contribution: c, profile }) => {
  if (present(c)) return { score: c.score as number, weight: c.weight };
  if (profile.missingData !== "penalize") return null;
  return { score: profile.missingPenalty, weight: c.weight };
};

/** The engine since 0.6.0: variant C, or B where the profile exempts a missing photograph. */
export const ENGINE_RULE: Rule = (input) =>
  input.profile.penalizeMissingViews === false ? EXEMPT_MISSING_PHOTOGRAPH(input) : PENALIZE_MISSING_PHOTOGRAPH(input);

/** `penalize`, with a photograph that was never added exempt (`penalizeMissingViews: false`). */
export const penalizeExemptingViews =
  (penalty: number) =>
  (profile: ScoringProfile): void => {
    penalize(penalty)(profile);
    profile.penalizeMissingViews = false;
  };

/** Every absent input counted as if it had this score — the two ends of what the score could be. */
export const absentScoredAt =
  (score: number): Rule =>
  ({ contribution: c }) =>
    present(c) ? { score: c.score as number, weight: c.weight } : { score, weight: c.weight };

export interface Aggregate {
  raw: number | null;
  display: number | null;
  layers: { pillars: number | null; regions: number | null };
  pillars: { id: string; score: number | null }[];
  regions: { id: string; score: number | null }[];
}

/** The engine's layers, pillars and regions, aggregated again from the inputs it reports, under `rule`. */
export const reaggregate = (analysis: Analysis, computation: AnalysisComputation, rule: Rule): Aggregate => {
  const profile = analysis.profile;
  const report = computation.scores;
  const evaluatedIds = new Set(computation.scoringResults.map((result) => result.metricId));
  const inputs = (contributions: readonly Contribution[], layer: "pillar" | "region") =>
    contributions
      .filter((c) => c.weight > 0)
      .map((contribution) =>
        rule({
          contribution,
          layer,
          evaluated: contribution.kind !== "metric" || evaluatedIds.has(contribution.id),
          profile,
        }),
      )
      .filter((item): item is { score: number; weight: number } => item !== null);

  const pillars = report.pillars.map((pillar) => ({
    id: pillar.id,
    weight: pillar.weight,
    score: aggregateScores(
      inputs(pillar.contributions, "pillar"),
      profile.categories.find((category) => category.id === pillar.id)!.aggregation,
    ),
  }));
  const regions = report.regions.map((region) => ({
    id: region.id,
    weight: region.weight,
    score: aggregateScores(inputs(region.contributions, "region"), profile.aggregation),
  }));
  const layer = (owners: { weight: number; score: number | null }[]) =>
    aggregateScores(
      owners
        .filter((owner) => owner.score !== null)
        .map((owner) => ({ score: owner.score as number, weight: owner.weight })),
      profile.aggregation,
    );
  const layers = { pillars: layer(pillars), regions: layer(regions) };
  const blend: { score: number; weight: number }[] = [];
  if (layers.pillars !== null && profile.layers.pillars > 0)
    blend.push({ score: layers.pillars, weight: profile.layers.pillars });
  if (layers.regions !== null && profile.layers.regions > 0)
    blend.push({ score: layers.regions, weight: profile.layers.regions });
  const raw = aggregateScores(blend, profile.aggregation);
  return {
    raw,
    display: scaleScore(raw, profile.scale),
    layers,
    pillars: pillars.map(({ id, score }) => ({ id, score })),
    regions: regions.map(({ id, score }) => ({ id, score })),
  };
};

// ------------------------------------------------------------------------------ D5: confidence

/**
 * The confidence the app gives a point the detector returned. It is a table, not a measurement:
 * `mapMeshToLandmarks` (`src/lib/detection.ts`) assigns it by landmark group and view, the same for
 * every photograph. The test holds this copy against that function.
 */
export const detectorConfidence = (id: string, view: ViewType): number => {
  const def = LANDMARK_BY_ID[id];
  let confidence = 0.92;
  if (view === "side") {
    if (def?.group === "eye" || def?.group === "brow") confidence = 0.45;
    if (def?.group === "ear") confidence = 0.6;
  }
  if (view === "threeQuarter") confidence *= 0.95;
  if (id.startsWith("trichion")) confidence = 0.7;
  return confidence;
};

/**
 * A set as it is after detection: a landmark the mesh supplies is `detected` with the table's
 * confidence; one the mesh cannot supply was placed by a person (`manual`, 1). `sideByHand`: the
 * detector found no face on the profile — the usual case on a true side view — and every point of
 * it was placed by hand.
 */
export const asDetected =
  (options: { sideByHand?: boolean } = {}) =>
  (set: LandmarkSet, view: ViewType): LandmarkSet => {
    const points: Record<string, LandmarkPoint> = {};
    for (const [id, point] of Object.entries(set.points)) {
      const fromMesh = !!LANDMARK_BY_ID[id]?.mesh && !(view === "side" && options.sideByHand);
      points[id] = fromMesh
        ? { ...point, source: "detected", confidence: detectorConfidence(id, view) }
        : { ...point, source: "manual", confidence: 1 };
    }
    return { ...set, points };
  };

export type Corrected = "none" | "all" | "uncertain" | "trichion";

/** Which detected points a person moved. `uncertain`: those the table gives 0.7 or less — the hairline everywhere, the ears on a profile. */
const isCorrected = (which: Corrected, id: string, point: LandmarkPoint): boolean => {
  if (point.source !== "detected") return false;
  if (which === "all") return true;
  if (which === "uncertain") return point.confidence <= 0.7;
  if (which === "trichion") return id === "trichion";
  return false;
};

export type ConfidenceRule = "keep" | "one" | "at-least-detected";

/** The confidence a corrected point carries under each variant of D5. */
export const correctedConfidence = (rule: ConfidenceRule, detector: number): number =>
  rule === "keep" ? detector : rule === "one" ? 1 : Math.max(detector, 0.92);

export const withCorrections =
  (which: Corrected, rule: ConfidenceRule, base = asDetected()) =>
  (set: LandmarkSet, view: ViewType): LandmarkSet => {
    const detected = base(set, view);
    const points: Record<string, LandmarkPoint> = {};
    for (const [id, point] of Object.entries(detected.points)) {
      points[id] = isCorrected(which, id, point)
        ? { ...point, source: "adjusted", confidence: correctedConfidence(rule, point.confidence) }
        : point;
    }
    return { ...detected, points };
  };

/** Every detected point given the same confidence: what the value does on its own. */
export const withUniformConfidence =
  (confidence: number, only?: (id: string) => boolean) =>
  (set: LandmarkSet, view: ViewType): LandmarkSet => {
    const detected = asDetected()(set, view);
    const points: Record<string, LandmarkPoint> = {};
    for (const [id, point] of Object.entries(detected.points)) {
      points[id] = point.source === "detected" && (!only || only(id)) ? { ...point, confidence } : point;
    }
    return { ...detected, points };
  };

// ------------------------------------------------------------------------------------ coverage

export interface Basis {
  score: number | null;
  /** Distinct inputs of the model, and how many of them have a score. */
  inputs: { scored: number; asked: number };
  metrics: { scored: number; asked: number };
  features: { rated: number; asked: number };
  coverage: number;
  photoCoverage: number;
  partial: boolean;
  /** The score with every absent input at 0 and at 100. */
  range: { low: number | null; high: number | null };
  gaps: string[];
}

export const basisOf = (analysis: Analysis): Basis => {
  const computation = computeAnalysis(analysis);
  const report = computation.scores;
  const seen = new Map<string, Contribution>();
  for (const owner of [...report.pillars, ...report.regions])
    for (const c of owner.contributions)
      if (!seen.has(`${c.kind}:${c.id}`) || c.present) seen.set(`${c.kind}:${c.id}`, c);
  const all = [...seen.values()];
  const count = (kind: string, scored: boolean) => all.filter((c) => c.kind === kind && (!scored || c.present)).length;
  return {
    score: report.display,
    inputs: { scored: all.filter((c) => c.present).length, asked: all.length },
    metrics: { scored: count("metric", true), asked: count("metric", false) },
    features: { rated: count("feature", true), asked: count("feature", false) },
    coverage: report.coverage,
    photoCoverage: report.photoCoverage ?? 0,
    partial: report.partial ?? false,
    range: {
      low: reaggregate(analysis, computation, absentScoredAt(0)).display,
      high: reaggregate(analysis, computation, absentScoredAt(100)).display,
    },
    gaps: (report.gaps ?? []).map((gap) => gap.action),
  };
};
