/**
 * How a score report describes its own completeness — in one place, so the Scoring page, the
 * overview, the printed report, the AI grounding and the exports say the same thing.
 *
 * Works on stored reports too. A snapshot made before engine 0.5.2 has one coverage figure and no
 * states; what it cannot say is left out rather than reconstructed.
 */
import { describeGaps, viewList } from "./engine";
import { PARTIAL_MODEL_THRESHOLD, type CoverageGap, type ScoreReport } from "./types";

const pct = (value: number): string => `${Math.round(value * 100)}%`;

export interface CoverageDescription {
  /** Model coverage: how much of the scoring model was evaluated. */
  model: string;
  /** Photo coverage: how much of what the supplied photographs allow is done. `null`: not recorded. */
  photo: string | null;
  /**
   * There is a score, and some input it asks for is missing (0.6.0). A report stored before 0.6.0
   * has no `basis`: there, the score rests on less than `PARTIAL_MODEL_THRESHOLD` of the model.
   */
  partial: boolean;
  /**
   * What the score rests on, in one line (decision P1): "from 61 of 123 inputs · 30 need a side
   * photograph · 32 features not rated", or "complete · all 123 inputs". `null` for a report stored
   * before 0.6.0, which did not count its inputs.
   */
  headline: string | null;
  /** The headline as a sentence for a partial score; for an older report, the coverage it rests on. */
  note: string | null;
  /** What would complete the model, one sentence per kind of gap. */
  actions: string[];
  gaps: readonly CoverageGap[];
}

type CoverageFields = Pick<ScoreReport, "coverage" | "raw"> &
  Partial<Pick<ScoreReport, "photoCoverage" | "partial" | "gaps" | "basis">>;

/** A gap in the headline's short form: "30 need a side photograph", "32 features not rated". */
const shortGap = (gap: CoverageGap): string => {
  if (gap.state === "no-view")
    return `${gap.count} ${gap.count === 1 ? "needs" : "need"} ${articleFor(viewList(gap.views ?? []))} photograph`;
  if (gap.state === "missing-landmark") return `${gap.count} ${gap.count === 1 ? "lacks" : "lack"} landmarks`;
  if (gap.state === "unrated") return `${gap.count} ${gap.count === 1 ? "feature" : "features"} not rated`;
  return `${gap.count} without a reference`;
};
const articleFor = (names: string): string => `${/^[aeiou]/i.test(names) ? "an" : "a"} ${names}`;

/** "from 61 of 123 inputs · 30 need a side photograph · 32 features not rated" — or "complete · all 123 inputs". */
export const basisHeadline = (basis: { scored: number; asked: number }, gaps: readonly CoverageGap[]): string => {
  if (basis.scored >= basis.asked) return `complete · all ${basis.asked} inputs`;
  return [`from ${basis.scored} of ${basis.asked} inputs`, ...gaps.map(shortGap)].join(" · ");
};

export const describeCoverage = (report: CoverageFields): CoverageDescription => {
  const gaps = report.gaps ?? [];
  const basis = report.basis;
  // A report stored before 0.6.0 counted no inputs. Before 0.5.2 it had no flag either, and its
  // coverage figure read higher, so calling it partial below the threshold errs on the side of saying so.
  const partial = basis
    ? report.raw !== null && basis.scored < basis.asked
    : (report.partial ?? (report.raw !== null && report.coverage < PARTIAL_MODEL_THRESHOLD));
  const headline = basis ? basisHeadline(basis, gaps) : null;
  const why = gaps.length > 0 ? ` — ${describeGaps(gaps)}` : "";
  return {
    model: pct(report.coverage),
    photo: report.photoCoverage === undefined ? null : pct(report.photoCoverage),
    partial,
    headline,
    note: !partial
      ? null
      : basis
        ? `Partial: the score rests on ${basis.scored} of the ${basis.asked} inputs the profile asks for${why}.`
        : `Partial model: ${pct(report.coverage)} of it was evaluated${why}.`,
    actions: gaps.map((gap) => gap.action),
    gaps,
  };
};

/**
 * Where the score could lie (decision P2, shown on the Scoring page only): "between 50 and 95 —
 * every missing input at 0, and every one at 100". `null` when nothing is missing, there is no score,
 * or the report predates 0.6.0. Raw 0–100 values; the caller formats them on the profile's scale.
 */
export const describeRange = (
  report: Pick<ScoreReport, "raw"> & Partial<Pick<ScoreReport, "range" | "basis">>,
): { low: number; high: number } | null => {
  if (report.raw === null || !report.range || !report.basis) return null;
  if (report.basis.scored >= report.basis.asked) return null;
  const { low, high } = report.range;
  return low === null || high === null ? null : { low, high };
};

/**
 * Whether a stored coverage figure means what `ScoreReport.coverage` means now: the share of the
 * whole scoring model, every input a profile asks for counted. Engines before 0.5.2 left out the
 * metrics a pillar could not evaluate, so their figure reads higher (0.61 against 0.55 for a
 * front-only analysis) and the two cannot be compared or averaged.
 *
 * Read from the report, not from a version string: a report that carries photo coverage was made by
 * an engine that counts this way.
 */
export const hasModelCoverage = (report: { photoCoverage?: number } | undefined | null): boolean =>
  report?.photoCoverage !== undefined;

/** What to say next to a coverage figure that was counted the old way. */
export const LEGACY_COVERAGE_NOTE =
  "Counted by an engine before 0.5.2, which left out the inputs a pillar could not evaluate. It reads higher than a figure from 0.5.2 or later and cannot be compared with one.";

/** "55% of the model · 71% of the supplied photographs" — both figures on one line. */
export const coverageLine = (report: CoverageFields): string => {
  const described = describeCoverage(report);
  return described.photo === null
    ? `${described.model} of the model`
    : `${described.model} of the model · ${described.photo} of the supplied photographs`;
};
