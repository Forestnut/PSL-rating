import { useCallback, useEffect, useState } from "react";
import { readSetting, writeSetting } from "@/lib/persistence";
import {
  emptyProgress,
  parseProgress,
  startArea,
  stopArea,
  type PlanProgress,
} from "@facelab/domain/planning/progress";
import type { AreaId } from "@facelab/domain/planning/levers";

const keyOf = (analysisId: string) => `plan-progress:${analysisId}`;

/**
 * The areas of the plan a person is working on, kept per analysis in the user's settings. It travels
 * with a backup, stays on this device, and never touches the analysis record or its scores.
 */
export const usePlanProgress = (analysisId: string) => {
  const [progress, setProgress] = useState<PlanProgress>(emptyProgress);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    void readSetting<unknown>(keyOf(analysisId), "user")
      .then((stored) => !cancelled && setProgress(parseProgress(stored)))
      .catch(() => !cancelled && setProgress(emptyProgress()))
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [analysisId]);

  const commit = useCallback(
    (next: PlanProgress) => {
      setProgress(next);
      void writeSetting(keyOf(analysisId), next, "user").catch(() => undefined);
    },
    [analysisId],
  );

  const start = useCallback((id: AreaId) => commit(startArea(progress, id, Date.now())), [commit, progress]);
  const stop = useCallback((id: AreaId) => commit(stopArea(progress, id)), [commit, progress]);
  return { progress, loaded, start, stop };
};
