/**
 * Calibration: turns region scores into the rating a panel of people would likely give.
 * The model is plain data (fitted offline by services/ml/fit_calibration.py); this file only applies it.
 */
export type CalibrationSex = "male" | "female";

export interface CalibrationModel {
  id: string;
  /** Engine release whose region scores this fit expects. */
  engineVersion: string;
  trainedOn: string;
  n: number;
  /** Scale of the people's ratings the model predicts (London Set: 1–7). */
  scale: { min: number; max: number };
  intercept: number;
  /** Rating points per one point of region score above `referenceScore`. */
  regionWeights: Record<string, number>;
  referenceScore: Record<string, number>;
  sexOffset: Record<CalibrationSex, number>;
  /** Typical miss of the model on faces it has not seen (cross-validated RMSE). */
  residualSd: number;
  /** Spread of the model's own cross-validated predictions per sex: the percentile compares like with like. */
  predictionBySex: Record<CalibrationSex, { mean: number; sd: number }>;
  /** Cross-validated correlation, shown honestly next to the number. */
  cvR: number;
  /** Optional sex-stratified cross-validated correlations produced by fit_calibration.py. */
  cvRBySex?: Partial<Record<CalibrationSex, number | null>>;
}

export interface CalibrationInput {
  regions: Record<string, number | null | undefined>;
  sex: CalibrationSex | null;
}

export interface CalibratedRating {
  rating: number;
  /** 80% interval for a new face. */
  low: number;
  high: number;
  /** 0–100, among training faces of the same sex (by predicted rating). */
  percentile: number;
}

const Z80 = 1.2816;

function normalCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(z * z) / 2);
  return 0.5 * (1 + (z < 0 ? -erf : erf));
}

export function applyCalibration(model: CalibrationModel, input: CalibrationInput): CalibratedRating | null {
  if (!input.sex) return null;
  let raw = model.intercept + model.sexOffset[input.sex];
  for (const [region, weight] of Object.entries(model.regionWeights)) {
    const value = input.regions[region];
    if (value === null || value === undefined || !Number.isFinite(value)) return null;
    raw += weight * (value - (model.referenceScore[region] ?? 0));
  }
  const { min, max } = model.scale;
  const clamp = (x: number) => Math.min(max, Math.max(min, x));
  const rating = clamp(raw);
  const ref = model.predictionBySex[input.sex];
  return {
    rating,
    low: clamp(rating - Z80 * model.residualSd),
    high: clamp(rating + Z80 * model.residualSd),
    percentile: 100 * normalCdf((rating - ref.mean) / ref.sd),
  };
}
