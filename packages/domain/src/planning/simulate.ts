/**
 * "What if" scoring.
 *
 * A simulation takes the results of an analysis, replaces the value of a few measurements, scores
 * those values against the same references and curve the analysis uses, and runs the one scoring
 * engine again (`computeScores`). Nothing here has a scoring rule of its own, so the simulated and the
 * real score can never disagree about how a value is judged.
 *
 * Deterministic and pure: no photographs, no AI, no clock.
 */
import { computeScores } from "../scoring/engine";
import type { ScoreReport, ScoreRequest, ScoringProfile } from "../scoring/types";
import type { MetricResult } from "../metrics/types";
import {
  deviationFromReference,
  formatValue,
  referenceCentre,
  scoreValue,
  referenceWidth,
  type ReferenceRange,
} from "../metrics/reference";
import { leverFor, type Changeability, type ImprovementArea } from "./levers";

/** A value outside what a person could plausibly measure never reaches the engine. */
const finite = (n: number): boolean => Number.isFinite(n);

/**
 * The distance a measurement can realistically move is a fraction (`reach`) of this. Two-sided
 * references use their width; a one-sided one ("at most 0.012") has no width, so its bound is used.
 */
export const reachBasis = (ref: ReferenceRange): number => {
  if (ref.kind === "minimum" && ref.min !== undefined) return Math.max(Math.abs(ref.min), 1e-6);
  if (ref.kind === "maximum" && ref.max !== undefined) return Math.max(Math.abs(ref.max), 1e-6);
  return referenceWidth(ref);
};

/** The same measurement with another value, scored as the analysis scores it. */
export const withValue = (result: MetricResult, value: number, profile: ScoringProfile): MetricResult => {
  if (!result.reference || !finite(value)) return result;
  const score = scoreValue(value, result.reference, {
    kind: profile.curve.kind,
    sigmaScale: profile.curve.sigmaScale,
  });
  return {
    ...result,
    value,
    formatted: formatValue(value, result.unit),
    score,
    baseScore: score,
    deviation: deviationFromReference(value, result.reference),
    // A hand-set score or value no longer describes the simulated one.
    override: undefined,
  };
};

export interface SimulationLever {
  metricId: string;
  label: string;
  unit: MetricResult["unit"];
  /** The measured value and its score now. */
  current: number;
  currentScore: number | null;
  /** The best score the slider can reach inside its range; equal to `currentScore` when moving it is worth nothing. */
  reachableScore: number | null;
  /** Realistic range of the slider, in metric units; `min < max` always. */
  min: number;
  max: number;
  step: number;
  /** Where the reference's best value is, when it has one (centre of a band or a target). */
  ideal: number | null;
  reference: ReferenceRange;
  changeability: Exclude<Changeability, "fixed">;
  areas: readonly ImprovementArea[];
  note?: string;
}

const niceStep = (span: number): number => {
  const raw = span / 100;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  const nice = unit < 1.5 ? 1 : unit < 3.5 ? 2 : unit < 7.5 ? 5 : 10;
  return nice * power;
};

/** Decimal places a step needs, so a displayed value never carries float noise. */
export const decimalsOf = (step: number): number => Math.max(0, Math.min(6, Math.ceil(-Math.log10(step) - 1e-9)));

/**
 * The measurements a person can try values on: scored, with a value, not fixed, and close enough to their range that moving them within it changes the score. Fixed ones stay out
 * on purpose — a slider on a jaw angle would suggest it is something to work on.
 */
export const simulationLevers = (results: readonly MetricResult[], profile: ScoringProfile): SimulationLever[] => {
  const out: SimulationLever[] = [];
  for (const result of results) {
    if (result.value === null || !result.reference || !finite(result.value)) continue;
    const lever = leverFor(result.metricId);
    if (lever.changeability === "fixed") continue;
    const half = lever.reach * reachBasis(result.reference);
    if (!(half > 0)) continue;
    const step = niceStep(half * 2);
    const decimals = decimalsOf(step);
    const round = (n: number) => Number(n.toFixed(decimals));
    const shape = referenceCentre(result.reference);
    const lo = round(result.value - half);
    const hi = round(result.value + half);
    const reachable = Math.max(withValue(result, lo, profile).score ?? 0, withValue(result, hi, profile).score ?? 0);
    // Too far outside its range for the slider's reach to matter: a slider there would only do nothing.
    if ((result.score ?? 0) < 70 && reachable < (result.score ?? 0) + 3) continue;
    out.push({
      metricId: result.metricId,
      label: result.label,
      unit: result.unit,
      current: result.value,
      currentScore: result.score,
      min: lo,
      max: hi,
      reachableScore: reachable,
      step,
      ideal: shape ? shape.centre : null,
      reference: result.reference,
      changeability: lever.changeability,
      areas: lever.areas,
      note: lever.note,
    });
  }
  return out;
};

export interface SimulationOutcome {
  before: ScoreReport;
  after: ScoreReport;
  /** After minus before, on the profile's display scale; `null` when either side has no score. */
  overallDelta: number | null;
  pillars: { id: string; label: string; before: number | null; after: number | null; delta: number | null }[];
  regions: { id: string; label: string; before: number | null; after: number | null; delta: number | null }[];
  /** The measurements that were changed, each with its score before and after. */
  changed: {
    metricId: string;
    label: string;
    from: number | null;
    to: number;
    scoreBefore: number | null;
    scoreAfter: number | null;
  }[];
}

const diff = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : b - a);

/**
 * Score the analysis as it is and with the given values in place. Unknown or valueless metrics are
 * ignored, and a value equal to the measured one changes nothing. Values are not clamped here — the UI
 * keeps sliders in range, and a test may want to ask for an extreme.
 */
export const simulate = (request: ScoreRequest, adjustments: Readonly<Record<string, number>>): SimulationOutcome => {
  const before = computeScores(request);
  const changed: SimulationOutcome["changed"] = [];
  const results = request.results.map((result) => {
    const next = adjustments[result.metricId];
    if (next === undefined || result.value === null || !result.reference || next === result.value) return result;
    const rescored = withValue(result, next, request.profile);
    if (rescored === result) return result;
    changed.push({
      metricId: result.metricId,
      label: result.label,
      from: result.value,
      to: next,
      scoreBefore: result.score,
      scoreAfter: rescored.score,
    });
    return rescored;
  });
  const after = changed.length === 0 ? before : computeScores({ ...request, results });
  return {
    before,
    after,
    overallDelta: diff(before.display, after.display),
    pillars: before.pillars.map((p) => {
      const q = after.pillars.find((x) => x.id === p.id);
      return {
        id: p.id,
        label: p.label,
        before: p.score,
        after: q?.score ?? null,
        delta: diff(p.score, q?.score ?? null),
      };
    }),
    regions: before.regions.map((r) => {
      const q = after.regions.find((x) => x.id === r.id);
      return {
        id: r.id,
        label: r.label,
        before: r.score,
        after: q?.score ?? null,
        delta: diff(r.score, q?.score ?? null),
      };
    }),
    changed,
  };
};
