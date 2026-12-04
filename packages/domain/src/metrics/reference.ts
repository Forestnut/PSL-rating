/**
 * Reference ranges and the value→score transform.
 *
 * Design rules:
 *  - A reference range is *evidence-tagged*. We never present a heuristic band as if it were
 *    anthropometric consensus. The UI surfaces the tag next to every range.
 *  - The score is a smooth, monotonic function of the distance from the band, so a metric that
 *    is 0.01 outside its range cannot collapse to zero. That keeps aggregates meaningful.
 *  - Everything here is pure and unit-tested; no AI participates in scoring.
 */

export type EvidenceLevel = "established" | "contested" | "heuristic";

export const EVIDENCE_LABEL: Record<EvidenceLevel, string> = {
  established: "Established",
  contested: "Contested",
  heuristic: "Heuristic",
};

export const EVIDENCE_HINT: Record<EvidenceLevel, string> = {
  established: "Widely used range in clinical anthropometry or cephalometric literature for adults.",
  contested: "Plausible and commonly cited, but the literature does not agree on a single normative range.",
  heuristic: "Derived from the platform's own modelling of typical proportions. Treat as a guide, not a norm.",
};

export type ReferenceKind = "band" | "minimum" | "maximum" | "target";

export interface ReferenceRange {
  kind: ReferenceKind;
  /** Inclusive bounds for `band`; lower bound for `minimum`; upper bound for `maximum`. */
  min?: number;
  max?: number;
  /** Centre of the ideal value for `target`. */
  target?: number;
  /**
   * Distance from the reference at which the score has fallen to ~61 % (one Gaussian sigma).
   * When omitted, 15 % of the reference width is used, which keeps falloff proportional.
   */
  tolerance?: number;
  evidence: EvidenceLevel;
  /** Short human-readable provenance, e.g. "Ricketts 1968; Powell & Humphreys". */
  source?: string;
  /** Shown in the metric detail panel under the range. */
  note?: string;
  /** Ranges can differ by the assessed biological sex; keys are lowercase. */
  bySex?: Record<string, Omit<ReferenceRange, "bySex">>;
}

export const referenceForSex = (ref: ReferenceRange | undefined, sex?: string | null): ReferenceRange | undefined => {
  if (!ref?.bySex || !sex) return ref;
  const key = sex.toLowerCase();
  const override = ref.bySex[key];
  if (!override) return ref;
  const { bySex: _ignored, ...base } = ref;
  return { ...base, ...override };
};

export const referenceWidth = (ref: ReferenceRange): number => {
  if (ref.kind === "band" && ref.min !== undefined && ref.max !== undefined) {
    return Math.max(1e-6, ref.max - ref.min);
  }
  if (ref.kind === "target") return Math.max(1e-6, (ref.tolerance ?? 0.1) * 2);
  if (ref.kind === "minimum" && ref.min !== undefined) return Math.max(1e-6, Math.abs(ref.min) * 0.15);
  if (ref.kind === "maximum" && ref.max !== undefined) return Math.max(1e-6, Math.abs(ref.max) * 0.15);
  return 1;
};

export const defaultSigma = (ref: ReferenceRange): number => {
  if (ref.tolerance !== undefined && ref.tolerance > 0) return ref.tolerance;
  const w = referenceWidth(ref);
  return Math.max(w * 0.5, 1e-6);
};

/** Signed distance outside the accepted region; 0 when inside. */
export const outOfRangeDistance = (value: number, ref: ReferenceRange): number => {
  switch (ref.kind) {
    case "band": {
      const { min, max } = ref;
      if (min !== undefined && value < min) return value - min;
      if (max !== undefined && value > max) return value - max;
      return 0;
    }
    case "minimum":
      return ref.min !== undefined && value < ref.min ? value - ref.min : 0;
    case "maximum":
      return ref.max !== undefined && value > ref.max ? value - ref.max : 0;
    case "target": {
      const t = ref.target ?? (ref.min !== undefined && ref.max !== undefined ? (ref.min + ref.max) / 2 : value);
      const lo = ref.min ?? t;
      const hi = ref.max ?? t;
      if (value < lo) return value - lo;
      if (value > hi) return value - hi;
      return 0;
    }
    default:
      return 0;
  }
};

/**
 * - `smooth` (built-in profiles since engine 0.7.0): 100 only at the centre of a two-sided reference,
 *   90 at its edges, then a falloff with no kink. See `smoothScore`.
 * - `gaussian`: 100 anywhere inside the reference (a plateau), Gaussian falloff outside. The curve of
 *   engines up to 0.6.0; analyses scored with it keep it, because a profile is frozen per analysis.
 * - `linear`, `step`: simple alternatives for hand-written profiles.
 */
export type CurveKind = "smooth" | "gaussian" | "linear" | "step";

export interface CurveOptions {
  kind?: CurveKind;
  /** Multiplies the default sigma (i.e. how forgiving the metric is). */
  sigmaScale?: number;
  /** Absolute sigma override in metric units. */
  sigma?: number;
}

/** Score at the edge of a two-sided reference under the `smooth` curve; 90 is also where "Within reference" ends (`scoreBand`). */
export const SMOOTH_EDGE_SCORE = 90;

/** Centre and half-width of a two-sided reference, or null for a one-sided one (`minimum`, `maximum`). */
export const referenceCentre = (ref: ReferenceRange): { centre: number; halfWidth: number } | null => {
  if (ref.kind === "band") {
    if (ref.min === undefined || ref.max === undefined) return null;
    return { centre: (ref.min + ref.max) / 2, halfWidth: Math.max(0, (ref.max - ref.min) / 2) };
  }
  if (ref.kind === "target") {
    const lo = ref.min;
    const hi = ref.max;
    const centre = ref.target ?? (lo !== undefined && hi !== undefined ? (lo + hi) / 2 : undefined);
    if (centre === undefined) return null;
    const halfWidth = Math.max(0, centre - (lo ?? centre), (hi ?? centre) - centre);
    return { centre, halfWidth };
  }
  return null;
};

/**
 * The `smooth` curve, 0–1. Inside the reference it is a Gaussian around the centre that reaches
 * `SMOOTH_EDGE_SCORE` at the edges; outside, the logarithm of the score keeps the slope it had at the
 * edge and adds the usual Gaussian falloff with `sigma`. So the score is highest at the centre, falls
 * a little towards the edges, and its slope never jumps — there is no plateau and no kink.
 *
 * A one-sided reference ("at least", "at most") has no optimum to be centred on, and keeps the
 * Gaussian falloff of `gaussian`; so does a target without a band.
 */
export const smoothScore = (value: number, ref: ReferenceRange, sigma: number): number => {
  const shape = referenceCentre(ref);
  if (!shape || shape.halfWidth <= 0) {
    const d = Math.abs(shape ? value - shape.centre : outOfRangeDistance(value, ref));
    return Math.exp(-0.5 * (d / sigma) ** 2);
  }
  const { centre, halfWidth } = shape;
  const u = Math.abs(value - centre);
  // ln(score) = -a·u² inside, with a chosen so the edge scores SMOOTH_EDGE_SCORE.
  const a = -Math.log(SMOOTH_EDGE_SCORE / 100) / halfWidth ** 2;
  if (u <= halfWidth) return Math.exp(-a * u * u);
  const d = u - halfWidth;
  // Continue with the edge's slope of ln(score), −2a·h, plus the Gaussian falloff.
  return (SMOOTH_EDGE_SCORE / 100) * Math.exp(-2 * a * halfWidth * d - 0.5 * (d / sigma) ** 2);
};

/**
 * Convert a measured value into a 0–100 score.
 * `gaussian` is the default when no kind is given (engines up to 0.6.0); built-in profiles use `smooth`.
 */
export const scoreValue = (value: number, ref: ReferenceRange, options: CurveOptions = {}): number => {
  if (!Number.isFinite(value)) return 0;
  const kind = options.kind ?? "gaussian";
  const sigma = Math.max(1e-6, options.sigma ?? defaultSigma(ref) * (options.sigmaScale ?? 1));
  if (kind === "smooth") return Math.round(Math.max(0, Math.min(1, smoothScore(value, ref, sigma))) * 1000) / 10;
  const d = Math.abs(outOfRangeDistance(value, ref));
  if (d === 0) return 100;
  let raw: number;
  if (kind === "step") {
    raw = sigma > 0 && d <= sigma ? 0.72 : d <= sigma * 2 ? 0.38 : 0.12;
  } else if (kind === "linear") {
    raw = Math.max(0, 1 - d / (sigma * 2.5));
  } else {
    raw = Math.exp(-0.5 * (d / sigma) ** 2);
  }
  return Math.round(Math.max(0, Math.min(1, raw)) * 1000) / 10;
};

/** Signed deviation from the reference, in metric units and as a fraction of the band width. */
export interface Deviation {
  signed: number;
  absolute: number;
  /** Units of the reference width (or sigma for target metrics). */
  relative: number;
  direction: "inside" | "below" | "above";
}

export const deviationFromReference = (value: number, ref: ReferenceRange): Deviation => {
  const signed = outOfRangeDistance(value, ref);
  const scale = referenceWidth(ref);
  return {
    signed,
    absolute: Math.abs(signed),
    relative: Math.abs(signed) / scale,
    direction: signed === 0 ? "inside" : signed < 0 ? "below" : "above",
  };
};

/** 0–1 position of a value on a display axis that spans the reference plus soft margins. */
export const positionOnRange = (value: number, ref: ReferenceRange): number => {
  const sigma = defaultSigma(ref);
  let lo: number;
  let hi: number;
  switch (ref.kind) {
    case "band":
      lo = (ref.min ?? 0) - sigma * 3;
      hi = (ref.max ?? 1) + sigma * 3;
      break;
    case "minimum":
      lo = (ref.min ?? 0) - sigma * 6;
      hi = (ref.min ?? 0) + sigma * 6;
      break;
    case "maximum":
      lo = (ref.max ?? 0) - sigma * 6;
      hi = (ref.max ?? 0) + sigma * 6;
      break;
    case "target":
      lo = (ref.target ?? 0) - sigma * 6;
      hi = (ref.target ?? 0) + sigma * 6;
      break;
    default:
      lo = 0;
      hi = 1;
  }
  if (hi - lo < 1e-9) return 0.5;
  return Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
};

export type ScoreBand = "optimal" | "near" | "off" | "far";

export const scoreBand = (score: number): ScoreBand =>
  score >= 90 ? "optimal" : score >= 70 ? "near" : score >= 40 ? "off" : "far";

export const SCORE_BAND_LABEL: Record<ScoreBand, string> = {
  optimal: "Within reference",
  near: "Slightly off",
  off: "Notably off",
  far: "Far out",
};

/** Meaningful display precision per unit. */
export const formatValue = (value: number | null, unit: string): string => {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (unit) {
    case "deg":
      return `${value.toFixed(1)}°`;
    case "percent":
      return `${(value * 100).toFixed(1)}%`;
    case "ratio":
      return value.toFixed(3);
    case "mm":
      return `${value.toFixed(1)} mm`;
    default:
      return value.toFixed(2);
  }
};

/**
 * A bound of a reference range as it was declared, without the noise of binary arithmetic: a band
 * derived by adding or averaging two declared bands can come out as 0.33999999999999997, and a
 * table cell that prints it is twenty characters wide. Six significant digits is more than any
 * declared bound has; a bound that is already short is returned unchanged.
 */
export const tidyBound = (value: number | undefined): string => {
  if (value === undefined || !Number.isFinite(value)) return "—";
  return String(Number(value.toPrecision(6)));
};

/** The range in the numbers it was declared in — no unit, no padding: `0.3–0.37`, `≥ 90`, `≈ 1.618`. */
export const plainReference = (ref: ReferenceRange | undefined): string => {
  if (!ref) return "—";
  switch (ref.kind) {
    case "band":
      return `${tidyBound(ref.min)}–${tidyBound(ref.max)}`;
    case "minimum":
      return `≥ ${tidyBound(ref.min)}`;
    case "maximum":
      return `≤ ${tidyBound(ref.max)}`;
    default:
      return `≈ ${tidyBound(ref.target)}`;
  }
};

export const formatReference = (ref: ReferenceRange | undefined, unit: string): string => {
  if (!ref) return "No reference";
  const f = (v: number) => formatValue(v, unit);
  switch (ref.kind) {
    case "band":
      if (ref.min !== undefined && ref.max !== undefined) return `${f(ref.min)} – ${f(ref.max)}`;
      if (ref.min !== undefined) return `≥ ${f(ref.min)}`;
      if (ref.max !== undefined) return `≤ ${f(ref.max)}`;
      return "—";
    case "minimum":
      return `≥ ${f(ref.min ?? 0)}`;
    case "maximum":
      return `≤ ${f(ref.max ?? 0)}`;
    case "target":
      return `≈ ${f(ref.target ?? 0)}`;
    default:
      return "—";
  }
};
