/**
 * What moving a landmark does to its provenance (decision D5, variant F, engine 0.6.0).
 *
 * A point the detector placed that a person then moves becomes `adjusted`, and its confidence becomes
 * at least `CORRECTED_CONFIDENCE_FLOOR`: a person looked at it and put it where it belongs, so it must
 * not weigh less than a point the detector was unsure about. A point that already had a higher
 * confidence keeps it, and a point that was not detected (`manual`, `custom`, already `adjusted`) is
 * left as it was. Points that are stored are not rewritten; the rule applies when a point is next moved.
 */
import type { LandmarkPoint } from "./types";

export const CORRECTED_CONFIDENCE_FLOOR = 0.92;

export const afterCorrection = (point: Pick<LandmarkPoint, "source" | "confidence">) =>
  point.source === "detected"
    ? { source: "adjusted" as const, confidence: Math.max(point.confidence, CORRECTED_CONFIDENCE_FLOOR) }
    : { source: point.source, confidence: point.confidence };
