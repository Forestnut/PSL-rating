/**
 * The improvement plan: the weakest measurements of an analysis, what a person can realistically do
 * about each, and what that would be worth to the score.
 *
 * Honest by construction. A measurement the person cannot change is listed as such, with no advice and
 * no promised gain. The gain of a changeable one is what the score would be if the value moved by the
 * modest `reach` of its lever towards its reference and nothing else changed — a size of the effect,
 * not a forecast. The plan never recommends surgery, injectables, devices or supplements.
 */
import type { ScoreReport, ScoreRequest } from "../scoring/types";
import type { MetricResult } from "../metrics/types";
import { referenceCentre, outOfRangeDistance } from "../metrics/reference";
import { leverFor, type Changeability, type ImprovementArea } from "./levers";
import { reachBasis, simulate } from "./simulate";

/** Below this metric score a measurement is worth a place in the plan. */
export const PLAN_BELOW = 90;
export const PLAN_MIN_ITEMS = 3;
export const PLAN_MAX_ITEMS = 5;

export const PLAN_DISCLAIMER =
  "This plan is a size-of-effect estimate from the measurements on your photographs, not a promise. " +
  "It covers everyday things only and is not medical advice. For anything structural, or if you are " +
  "worried about how you look, talk to a qualified professional.";

export interface PlanItem {
  metricId: string;
  label: string;
  group: string;
  formatted: string;
  value: number;
  score: number;
  changeability: Changeability;
  /** Where the value would be after a realistic change, in metric units; `null` for a fixed measurement. */
  target: number | null;
  targetScore: number | null;
  /** Change of the overall score, on the profile's display scale, if only this one moved. 0 for a fixed one. */
  overallGain: number;
  areas: readonly ImprovementArea[];
  note?: string;
}

export interface Plan {
  /** The weakest measurements a person can do something about, biggest effect on the score first. */
  items: PlanItem[];
  /** The weakest measurements that are mostly fixed: named so the plan does not pretend they are absent. */
  fixed: PlanItem[];
  /** Overall score now and with every item at its target, display scale. */
  overall: { now: number | null; projected: number | null };
  /** True when the score is partial: measurements still to come may change which ones are weakest. */
  partial: boolean;
  disclaimer: string;
}

/** One step from `value` towards the reference, at most `maxStep` long and never past the best value. */
export const stepTowardsReference = (value: number, result: MetricResult, maxStep: number): number => {
  const ref = result.reference!;
  const shape = referenceCentre(ref);
  if (shape && shape.halfWidth > 0) {
    // Two-sided: head for the centre, where the smooth curve peaks.
    const toCentre = shape.centre - value;
    return value + Math.sign(toCentre) * Math.min(Math.abs(toCentre), maxStep);
  }
  const d = outOfRangeDistance(value, ref);
  // Outside a one-sided or target reference: back to its edge. Inside: already as good as it asks.
  if (d === 0) return value;
  return value - Math.sign(d) * Math.min(Math.abs(d), maxStep);
};

const round = (n: number): number => Number(n.toPrecision(6));

/** A real, scored, present measurement with something to improve. */
const eligible = (r: MetricResult): r is MetricResult & { value: number; score: number } =>
  r.value !== null && r.score !== null && !!r.reference && r.score < PLAN_BELOW;

const toItem = (r: MetricResult & { value: number; score: number }, request: ScoreRequest): PlanItem => {
  const lever = leverFor(r.metricId);
  const base = {
    metricId: r.metricId,
    label: r.label,
    group: r.group,
    formatted: r.formatted,
    value: r.value,
    score: r.score,
    note: lever.note,
  };
  if (lever.changeability === "fixed") {
    return { ...base, changeability: "fixed", target: null, targetScore: null, overallGain: 0, areas: [] };
  }
  const target = round(stepTowardsReference(r.value, r, lever.reach * reachBasis(r.reference!)));
  const outcome = simulate(request, { [r.metricId]: target });
  return {
    ...base,
    changeability: lever.changeability,
    target,
    targetScore: outcome.changed[0]?.scoreAfter ?? r.score,
    overallGain: Math.max(0, outcome.overallDelta ?? 0),
    areas: lever.areas,
  };
};

export const buildPlan = (request: ScoreRequest, max: number = PLAN_MAX_ITEMS): Plan => {
  const weights = request.profile.metricWeights;
  // A measurement the profile gives no weight cannot move the score, so it has no place in a plan.
  const candidates = request.results
    .filter(eligible)
    .filter((r) => (weights[r.metricId] ?? 1) > 0)
    .sort((a, b) => a.score - b.score);

  // The same measurement can appear under two ids ("Nasal index" in harmony and in dimorphism).
  const seen = new Set<string>();
  const changeable: (MetricResult & { value: number; score: number })[] = [];
  const fixed: (MetricResult & { value: number; score: number })[] = [];
  for (const r of candidates) {
    if (seen.has(r.label)) continue;
    seen.add(r.label);
    const list = leverFor(r.metricId).changeability === "fixed" ? fixed : changeable;
    list.push(r);
  }

  // A measurement so far outside its range that a realistic change does not move its score is no plan
  // item; it is reported with the fixed ones, with that reason. Look a little past `max` for such cases.
  const considered = changeable.slice(0, max * 3).map((r) => toItem(r, request));
  const withEffect = considered.filter((i) => i.overallGain > 0 || (i.targetScore ?? 0) > i.score + 1);
  const items = withEffect.slice(0, max);
  const tooFar = considered
    .filter((i) => !withEffect.includes(i))
    .map((i) => ({
      ...i,
      areas: [],
      target: null,
      targetScore: null,
      note: "Too far from its range for everyday changes to move its score. If it matters to you, a qualified professional can say what is possible.",
    }));
  items.sort((a, b) => b.overallGain - a.overallGain || a.score - b.score);

  const targets = Object.fromEntries(items.filter((i) => i.target !== null).map((i) => [i.metricId, i.target!]));
  const combined = simulate(request, targets);
  const report: ScoreReport = combined.before;
  return {
    items,
    fixed: [...tooFar.slice(0, 2), ...fixed.slice(0, 3).map((r) => toItem(r, request))].slice(0, 4),
    overall: { now: report.display, projected: combined.after.display },
    partial: !!report.partial,
    disclaimer: PLAN_DISCLAIMER,
  };
};
