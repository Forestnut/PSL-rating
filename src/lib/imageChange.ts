/**
 * What changing a photograph takes with it.
 *
 * A view holds one photograph, and everything derived from that photograph — landmarks, the lines
 * drawn between them, the interpretations written about them — describes *that* face. A new
 * photograph is a different face, so none of it can be carried over: a landmark left in place would
 * silently move every metric that uses it.
 *
 * This file is the single place that decides what belongs to a view, so the dialog a person agrees to
 * and the store that carries the change out cannot disagree about what will be deleted.
 */
import type { Analysis, Measurement } from "../domain/analysis/types";
import type { ViewType } from "../domain/landmarks/types";

export const viewLabel = (view: ViewType): string =>
  view === "front" ? "front view" : view === "side" ? "profile view" : "three-quarter view";

/** Every landmark a measurement uses, in either of its two groups. */
export const measurementLandmarkIds = (measurement: Measurement): string[] => [
  ...measurement.landmarkIds,
  ...(measurement.secondaryIds ?? []),
];

export interface ImageChangeImpact {
  /** Landmarks placed on the view. */
  landmarks: number;
  /** Interpretations written about the view or about one of those landmarks. */
  interpretations: number;
  /** Measurements using only landmarks of this view: they cannot survive a different photograph. */
  droppedMeasurements: Measurement[];
  /** Everything else, kept untouched — other views are other photographs. */
  keptMeasurements: Measurement[];
}

/**
 * The whole impact of replacing or removing the photograph of `view`.
 *
 * A measurement that uses no landmark of this view is not about this photograph, whoever drew it; one
 * that uses even a single landmark of this view is, because that landmark is about to disappear.
 */
export const imageChangeImpact = (analysis: Analysis, view: ViewType): ImageChangeImpact => {
  const set = analysis.landmarkSets[view];
  const landmarkIds = set ? Object.keys(set.points) : [];
  const onView = new Set(landmarkIds);

  const droppedMeasurements: Measurement[] = [];
  const keptMeasurements: Measurement[] = [];
  for (const measurement of analysis.measurements) {
    const usesThisView = measurementLandmarkIds(measurement).some((id) => onView.has(id));
    if (usesThisView) droppedMeasurements.push(measurement);
    else keptMeasurements.push(measurement);
  }

  const interpretations = Object.keys(analysis.interpretations).filter(
    (key) => key === view || key === `view:${view}` || onView.has(key)
  );

  return { landmarks: landmarkIds.length, interpretations: interpretations.length, droppedMeasurements, keptMeasurements };
};

/** The interpretations to delete, by key. Separate, because deleting needs the keys themselves. */
export const interpretationsOfView = (analysis: Analysis, view: ViewType): string[] => {
  const set = analysis.landmarkSets[view];
  const onView = new Set(set ? Object.keys(set.points) : []);
  return Object.keys(analysis.interpretations).filter(
    (key) => key === view || key === `view:${view}` || onView.has(key)
  );
};

/** One clause, for a dialog that has to say what is about to go. */
export const impactSummary = (impact: Pick<ImageChangeImpact, "landmarks" | "interpretations"> & { dropped: number }): string => {
  const items: string[] = [];
  if (impact.landmarks > 0) items.push(`${impact.landmarks} landmark${impact.landmarks === 1 ? "" : "s"}`);
  if (impact.dropped > 0) items.push(`${impact.dropped} line measurement${impact.dropped === 1 ? "" : "s"}`);
  if (impact.interpretations > 0)
    items.push(`${impact.interpretations} AI interpretation${impact.interpretations === 1 ? "" : "s"}`);
  return items.join(", ");
};
