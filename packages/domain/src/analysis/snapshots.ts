/**
 * Which snapshots say something (decision "D with B" of `docs/design/first-snapshot.md`).
 *
 * Before 0.6.0 the first save of a new analysis stored a snapshot with no landmarks and no score.
 * Those stay stored, untouched; they are recognised by what they hold and shown as "Created — no
 * landmarks yet", skipped as a baseline, and never read as the newest state of an analysis.
 */
import type { Analysis, AnalysisSnapshot } from "./types";

export const isEmptySnapshot = (snapshot: Pick<AnalysisSnapshot, "scores">): boolean => snapshot.scores.raw === null;

/** The newest snapshot that has a score, or undefined: what cards and the dashboard show. */
export const newestScoredSnapshot = (
  analysis: Pick<Analysis, "snapshots" | "snapshot">,
): AnalysisSnapshot | undefined => {
  if (analysis.snapshot && !isEmptySnapshot(analysis.snapshot)) return analysis.snapshot;
  return [...(analysis.snapshots ?? [])]
    .filter((snapshot) => !isEmptySnapshot(snapshot))
    .sort((a, b) => b.createdAt - a.createdAt)[0];
};
