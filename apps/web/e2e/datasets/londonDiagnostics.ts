/**
 * Pure diagnostic statistics and Markdown report formatter for the London Set evaluation.
 * Separated from `london.exp.ts` so every correlation guard and summary path is unit-testable.
 */

export interface MetricCorrelation {
  readonly column: string;
  readonly r: number;
  readonly n: number;
}

export interface SexCorrelation {
  readonly sex: "male" | "female";
  readonly r: number | null;
  readonly n: number;
}

export interface LondonDiagnosticsReport {
  readonly n: number;
  readonly pearsonR: number | null;
  readonly spearmanRho: number | null;
  readonly bySex: readonly SexCorrelation[];
  readonly topCorrelations: readonly MetricCorrelation[];
  readonly bottomCorrelations: readonly MetricCorrelation[];
}

export interface LondonSummaryMeta {
  readonly faces: number;
  readonly skipped: number;
  readonly delegate: string;
  readonly cropRefined: number;
  readonly mirrorFused: number;
}

/** Average-tie ranking helper used for Spearman's rank correlation. */
const ranks = (values: readonly number[]): number[] => {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const out = new Array<number>(values.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.value === order[i]!.value) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k]!.index] = rank;
    i = j + 1;
  }
  return out;
};

/** Pearson's r; returns `null` when sample size < 3 or either vector has zero variance. */
export function pearson(x: readonly number[], y: readonly number[]): number | null {
  const n = Math.min(x.length, y.length);
  if (n < 3) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    const xi = x[i]!;
    const yi = y[i]!;
    if (!Number.isFinite(xi) || !Number.isFinite(yi)) return null;
    sumX += xi;
    sumY += yi;
  }
  const mx = sumX / n;
  const my = sumY / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i]! - mx;
    const dy = y[i]! - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  const denom = Math.sqrt(sxx * syy);
  if (!Number.isFinite(denom) || denom <= 1e-12) return null;
  return sxy / denom;
}

/** Spearman's rank correlation ρ; returns `null` when sample size < 3 or variance is zero. */
export function spearman(x: readonly number[], y: readonly number[]): number | null {
  const n = Math.min(x.length, y.length);
  if (n < 3) return null;
  return pearson(ranks(x.slice(0, n)), ranks(y.slice(0, n)));
}

const finitePairs = (
  rows: readonly (readonly (string | number | null)[])[],
  xIdx: number,
  yIdx: number,
): { x: number[]; y: number[] } => {
  const x: number[] = [];
  const y: number[] = [];
  if (xIdx < 0 || yIdx < 0) return { x, y };
  for (const row of rows) {
    const xv = row[xIdx];
    const yv = row[yIdx];
    if (typeof xv === "number" && Number.isFinite(xv) && typeof yv === "number" && Number.isFinite(yv)) {
      x.push(xv);
      y.push(yv);
    }
  }
  return { x, y };
};

export function computeLondonDiagnostics(
  header: readonly string[],
  rows: readonly (readonly (string | number | null)[])[],
  options?: { minMetricN?: number; limit?: number },
): LondonDiagnosticsReport {
  const minMetricN = options?.minMetricN ?? 10;
  const limit = options?.limit ?? 8;

  const overallIdx = header.indexOf("engine_overall");
  const ratingIdx = header.indexOf("rating_mean");
  const sexIdx = header.indexOf("sex");

  const overallPairs = finitePairs(rows, overallIdx, ratingIdx);
  const bySex: SexCorrelation[] = (["male", "female"] as const).map((sex) => {
    const sexRows = sexIdx >= 0 ? rows.filter((row) => row[sexIdx] === sex) : [];
    const pairs = finitePairs(sexRows, overallIdx, ratingIdx);
    return { sex, r: pearson(pairs.x, pairs.y), n: pairs.x.length };
  });

  const metricCorrs: MetricCorrelation[] = [];
  for (let i = 0; i < header.length; i++) {
    const column = header[i]!;
    if (!column.startsWith("score.") && !column.startsWith("region.") && !column.startsWith("pillar.")) continue;
    const pairs = finitePairs(rows, i, ratingIdx);
    if (pairs.x.length < minMetricN) continue;
    const r = pearson(pairs.x, pairs.y);
    if (r === null) continue;
    metricCorrs.push({ column, r, n: pairs.x.length });
  }

  const descending = [...metricCorrs].sort((a, b) => b.r - a.r || a.column.localeCompare(b.column));
  const ascending = [...metricCorrs].sort((a, b) => a.r - b.r || a.column.localeCompare(b.column));

  return {
    n: overallPairs.x.length,
    pearsonR: pearson(overallPairs.x, overallPairs.y),
    spearmanRho: spearman(overallPairs.x, overallPairs.y),
    bySex,
    topCorrelations: descending.slice(0, limit),
    bottomCorrelations: ascending.slice(0, limit),
  };
}

const fmtR = (value: number | null): string => (value === null ? "n/a" : value.toFixed(3));

export function formatLondonSummaryMarkdown(report: LondonDiagnosticsReport, meta: LondonSummaryMeta): string {
  const lines = [
    "# London Set — engine score against ratings",
    "",
    `Faces: ${meta.faces} written, ${meta.skipped} without a detection. Delegate ${meta.delegate}.`,
    `Parity passes: ${meta.cropRefined} crop-refined, ${meta.mirrorFused} mirror-TTA fused.`,
    "",
    `Pearson r (engine overall vs mean rating): ${fmtR(report.pearsonR)} · Spearman ρ: ${fmtR(report.spearmanRho)} · n = ${report.n}`,
  ];
  for (const s of report.bySex) {
    if (s.n > 0) lines.push(`${s.sex}: r = ${fmtR(s.r)} (n = ${s.n})`);
  }
  if (report.topCorrelations.length > 0) {
    lines.push("", "## Strongest positive correlations", "");
    for (const item of report.topCorrelations) {
      lines.push(`- \`${item.column}\`: r = ${item.r.toFixed(3)} (n = ${item.n})`);
    }
  }
  if (report.bottomCorrelations.length > 0) {
    lines.push("", "## Weakest / negative correlations", "");
    for (const item of report.bottomCorrelations) {
      lines.push(`- \`${item.column}\`: r = ${item.r.toFixed(3)} (n = ${item.n})`);
    }
  }
  return lines.join("\n") + "\n";
}
