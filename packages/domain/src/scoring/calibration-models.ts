import london from "./calibration-london.json";
import { applyCalibration, type CalibratedRating, type CalibrationModel, type CalibrationSex } from "./calibration";

export const LONDON_MODEL = london as CalibrationModel;

/** Estimate from the engine's region results; null unless every region the model needs has a score. */
export function estimateFromRegions(
  regions: ReadonlyArray<{ id: string; score: number | null }>,
  sex: CalibrationSex | null,
  model: CalibrationModel = LONDON_MODEL,
): CalibratedRating | null {
  const byId: Record<string, number | null> = {};
  for (const r of regions) byId[r.id] = r.score;
  return applyCalibration(model, { regions: byId, sex });
}
