import { BUILT_IN_PROFILES } from "./profiles";
import type { ScoringProfile } from "./types";
import london from "./calibration-london.json";
import { applyCalibration, type CalibratedRating, type CalibrationModel, type CalibrationSex } from "./calibration";
import { ENGINE_VERSION } from "../analysis/types";

export const LONDON_MODEL = london as CalibrationModel;

/** Estimate from the engine's region results; null unless every region the model needs has a score. */
export function estimateFromRegions(
  regions: ReadonlyArray<{ id: string; score: number | null }>,
  sex: CalibrationSex | null,
  model: CalibrationModel = LONDON_MODEL,
): CalibratedRating | null {
  if (model.engineVersion !== ENGINE_VERSION) return null;
  const byId: Record<string, number | null> = {};
  for (const r of regions) byId[r.id] = r.score;
  return applyCalibration(model, { regions: byId, sex });
}

const withoutLabels = (p: ScoringProfile) => {
  const { name: _n, description: _d, createdAt: _c, updatedAt: _u, ...rest } = p;
  return JSON.stringify(rest);
};
const CALIBRATED_FINGERPRINT = withoutLabels(BUILT_IN_PROFILES.find((p) => p.id === "psl")!);

/**
 * The London model was fitted on region scores of the built-in PSL profile, so it only applies to
 * analyses scored with exactly that profile (same weights, curves and version). Any edit, copy or
 * later version of the profile needs a new fit first.
 */
export function isCalibratedProfile(profile: ScoringProfile, model: CalibrationModel = LONDON_MODEL): boolean {
  return model.engineVersion === ENGINE_VERSION && withoutLabels(profile) === CALIBRATED_FINGERPRINT;
}
