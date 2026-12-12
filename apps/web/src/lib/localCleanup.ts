/** Choices for clearing space in this browser. Pure, so the rules can be tested. */
import type { Analysis } from "@facelab/domain/analysis/types";

export const DEFAULT_KEEP_SNAPSHOTS = 5;
export const DEFAULT_STALE_DAYS = 90;

/** Analyses not changed for `days` days at time `now`, oldest first. */
export const staleAnalyses = <T extends Pick<Analysis, "updatedAt">>(library: T[], days: number, now: number): T[] =>
  library.filter((a) => a.updatedAt < now - days * 24 * 60 * 60 * 1000).sort((a, b) => a.updatedAt - b.updatedAt);

/** How many snapshots `trimSnapshots(keep)` would remove. */
export const surplusSnapshots = (library: Pick<Analysis, "snapshots">[], keep: number): number =>
  library.reduce((sum, a) => sum + Math.max(0, a.snapshots.length - keep), 0);
