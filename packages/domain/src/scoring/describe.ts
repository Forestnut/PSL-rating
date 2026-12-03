/**
 * How a score report describes its own completeness — in one place, so the Scoring page, the
 * overview, the printed report, the AI grounding and the exports say the same thing.
 *
 * Works on stored reports too. A snapshot made before engine 0.5.2 has one coverage figure and no
 * states; what it cannot say is left out rather than reconstructed.
 */
import { describeGaps } from "./engine";
import { PARTIAL_MODEL_THRESHOLD, type CoverageGap, type ScoreReport } from "./types";

const pct = (value: number): string => `${Math.round(value * 100)}%`;

export interface CoverageDescription {
  /** Model coverage: how much of the scoring model was evaluated. */
  model: string;
  /** Photo coverage: how much of what the supplied photographs allow is done. `null`: not recorded. */
  photo: string | null;
  /** There is a score, and it rests on less than `PARTIAL_MODEL_THRESHOLD` of the model. */
  partial: boolean;
  /** "Partial model: 55% of it was evaluated — 30 inputs need a side photograph, 32 features are not rated." */
  note: string | null;
  /** What would complete the model, one sentence per kind of gap. */
  actions: string[];
  gaps: readonly CoverageGap[];
}

type CoverageFields = Pick<ScoreReport, "coverage" | "raw"> &
  Partial<Pick<ScoreReport, "photoCoverage" | "partial" | "gaps">>;

export const describeCoverage = (report: CoverageFields): CoverageDescription => {
  const gaps = report.gaps ?? [];
  // A report stored before 0.5.2 has no flag. Its coverage figure was defined differently and read
  // higher, so calling it partial below the same threshold errs on the side of saying so.
  const partial = report.partial ?? (report.raw !== null && report.coverage < PARTIAL_MODEL_THRESHOLD);
  const why = gaps.length > 0 ? ` — ${describeGaps(gaps)}` : "";
  return {
    model: pct(report.coverage),
    photo: report.photoCoverage === undefined ? null : pct(report.photoCoverage),
    partial,
    note: partial ? `Partial model: ${pct(report.coverage)} of it was evaluated${why}.` : null,
    actions: gaps.map((gap) => gap.action),
    gaps,
  };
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
