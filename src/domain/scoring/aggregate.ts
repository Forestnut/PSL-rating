/** Pure aggregation primitives for the scoring engine. All functions are deterministic. */
import type { AggregationMethod, ScaleConfig } from "./types";

export interface WeightedScore {
  score: number;
  weight: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Combine scores with the requested method. Zero/negative weights are ignored.
 * Returns null when there is nothing to combine — callers decide what missing means.
 */
export const aggregateScores = (items: readonly WeightedScore[], method: AggregationMethod): number | null => {
  const usable = items.filter((i) => Number.isFinite(i.score) && i.weight > 0);
  if (usable.length === 0) return null;
  if (method === "mean") {
    return usable.reduce((a, b) => a + b.score, 0) / usable.length;
  }
  if (method === "geometric") {
    // Floor at 1 so a single zero cannot annihilate the whole pillar; documented in the UI.
    const totalWeight = usable.reduce((a, b) => a + b.weight, 0);
    const logSum = usable.reduce((a, b) => a + b.weight * Math.log(Math.max(1, b.score)), 0);
    return Math.exp(logSum / totalWeight);
  }
  if (method === "trimmed-mean") {
    const sorted = [...usable].sort((a, b) => a.score - b.score);
    const trim = sorted.length >= 5 ? Math.max(1, Math.floor(sorted.length * 0.1)) : 0;
    const kept = sorted.slice(trim, sorted.length - trim);
    const tw = kept.reduce((a, b) => a + b.weight, 0);
    return kept.reduce((a, b) => a + b.score * b.weight, 0) / (tw || 1);
  }
  const totalWeight = usable.reduce((a, b) => a + b.weight, 0);
  return usable.reduce((a, b) => a + b.score * b.weight, 0) / totalWeight;
};

/** Map an internal 0–100 score onto a user-facing scale. */
export const scaleScore = (raw: number | null, scale: ScaleConfig): number | null => {
  if (raw === null || !Number.isFinite(raw)) return null;
  const mapped = scale.min + (clamp01(raw / 100) * (scale.max - scale.min));
  const f = 10 ** scale.decimals;
  return Math.round(mapped * f) / f;
};

export const formatScaled = (raw: number | null, scale: ScaleConfig): string => {
  const v = scaleScore(raw, scale);
  if (v === null) return "—";
  return scale.suffix ? `${v} ${scale.suffix}` : `${v}`;
};

export const TIERS: readonly { min: number; label: string }[] = [
  { min: 92, label: "Exceptional" },
  { min: 82, label: "Very high" },
  { min: 68, label: "High" },
  { min: 52, label: "Above average" },
  { min: 38, label: "Average" },
  { min: 24, label: "Below average" },
  { min: 0, label: "Low" },
];

export const tierFor = (raw: number | null): string => {
  if (raw === null) return "Incomplete";
  for (const tier of TIERS) if (raw >= tier.min) return tier.label;
  return "Low";
};

/** Weighted coverage of present inputs, 0–1. */
export const coverageOf = (items: readonly { weight: number; present: boolean }[]): number => {
  const total = items.reduce((a, b) => a + (b.weight > 0 ? b.weight : 0), 0);
  if (total <= 0) return 0;
  const present = items.reduce((a, b) => a + (b.present && b.weight > 0 ? b.weight : 0), 0);
  return clamp01(present / total);
};

/** Normalise a provenance accumulator into shares that sum to 1. */
export const normalizeMix = <T extends string>(mix: Partial<Record<T, number>>): Partial<Record<T, number>> => {
  const entries = Object.entries(mix) as [T, number][];
  const total = entries.reduce((a, [, v]) => a + (v ?? 0), 0);
  if (!total) return {};
  const out: Partial<Record<T, number>> = {};
  for (const [k, v] of entries) {
    out[k] = Math.round(((v ?? 0) / total) * 1000) / 1000;
  }
  return out;
};
