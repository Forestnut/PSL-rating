import { useMemo } from "react";
import type { ScoreRequest } from "@facelab/domain/scoring/types";
import type { ViewType } from "@facelab/domain/landmarks/types";
import { useActiveAnalysis, useAnalysisComputation } from "@/hooks/useAnalysisData";

const VIEWS: readonly ViewType[] = ["front", "threeQuarter", "side"];

/**
 * The scoring request behind the active analysis, exactly as `computeAnalysis` builds it, so Plan and
 * Simulate start from the very numbers the Results screen shows.
 */
export const useScoreRequest = (): ScoreRequest | null => {
  const analysis = useActiveAnalysis();
  const computation = useAnalysisComputation();
  return useMemo(() => {
    if (!analysis || !computation) return null;
    return {
      profile: analysis.profile,
      results: computation.scoringResults,
      features: analysis.featureRatings,
      regionOverrides: analysis.regionOverrides ?? {},
      pillarOverrides: analysis.pillarOverrides ?? {},
      availableViews: VIEWS.filter(
        (view) => !!computation.resolvers[view] || analysis.images.some((i) => i.role === view),
      ),
    };
  }, [analysis, computation]);
};
