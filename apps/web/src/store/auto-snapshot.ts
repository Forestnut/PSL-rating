import { newestScoredSnapshot } from "@facelab/domain/analysis/snapshots";
import { CORE_LANDMARKS_BY_VIEW } from "@facelab/domain/landmarks/catalog";
import type { Analysis, AnalysisSnapshot } from "@facelab/domain/analysis/types";
import type { ViewType } from "@facelab/domain/landmarks/types";

/**
 * Optional automatic snapshot after a save of the open analysis (`docs/design/first-snapshot.md`,
 * "D with B"). Nothing is recorded before there is a score. The first snapshot with a score is the
 * baseline: the state detection returned (`origin: "detection"`), or — for points placed by hand — the
 * first state in which one view has every core landmark. After that, at most one every ten minutes,
 * so repeated saves do not flood the history. An empty snapshot stored by an earlier build is not a
 * baseline. The snapshot is itself a mutation, so it goes back through `patch` and the queue.
 */
export const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;

const hasDetectedPoints = (analysis: Analysis): boolean =>
  Object.values(analysis.landmarkSets ?? {}).some((set) =>
    Object.values(set?.points ?? {}).some((point) => point.source === "detected" || point.source === "adjusted"),
  );

const hasCompleteCoreSet = (analysis: Analysis): boolean =>
  (Object.entries(analysis.landmarkSets ?? {}) as [ViewType, Analysis["landmarkSets"][ViewType]][]).some(
    ([view, set]) => !!set && CORE_LANDMARKS_BY_VIEW[view].every((id) => !!set.points[id]),
  );

/**
 * Which snapshot, if any, to take after a save of `analysis`. `scored` says whether the analysis has a
 * score at all; without one nothing is recorded.
 */
export const autoSnapshotOrigin = (
  analysis: Analysis,
  scored: boolean,
  now: number,
): NonNullable<AnalysisSnapshot["origin"]> | null => {
  if (!scored) return null;
  const lastScored = newestScoredSnapshot(analysis);
  if (!lastScored) {
    if (hasDetectedPoints(analysis)) return "detection";
    if (hasCompleteCoreSet(analysis)) return "auto";
    return null;
  }
  return now - lastScored.createdAt > AUTO_SNAPSHOT_INTERVAL_MS ? "auto" : null;
};
