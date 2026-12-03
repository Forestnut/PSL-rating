/**
 * Removing a landmark on purpose, and what follows from it.
 *
 * A landmark set used to know two states per landmark: it has a point, or it has none. "None" could
 * mean that nobody had placed it yet or that a person had deleted it — and a repeated detection,
 * which fills what is missing, put a deleted detector point straight back.
 *
 * A removal is therefore written down (`LandmarkSet.removed`). The rules:
 *
 * - Removing a catalogue landmark that has a point takes the point away and records the removal,
 *   with the point as it was.
 * - Removing a custom landmark deletes its point and its definition, as before; there is nothing to
 *   record, because no detector produces it.
 * - Placing a landmark — by hand, from a template, by restoring it — ends the removal.
 * - A detector run never ends it (`mergeDetection`).
 * - The record is part of the set, so the editor's undo and redo, which keep whole sets, carry it,
 *   and so do saving, snapshots, duplicates and exports.
 *
 * Pure functions: the given set is never modified.
 */
import type { LandmarkPoint, LandmarkSet, RemovedLandmark } from "./types";

const without = <T>(record: Record<string, T> | undefined, id: string): Record<string, T> | undefined => {
  if (!record || !(id in record)) return record;
  const { [id]: _dropped, ...rest } = record;
  return Object.keys(rest).length ? rest : undefined;
};

/** A copy of the set with `removed` set, or absent when nothing is removed (no empty object is stored). */
const withRemoved = (set: LandmarkSet, removed: Record<string, RemovedLandmark> | undefined): LandmarkSet => {
  const { removed: _previous, ...rest } = set;
  return removed && Object.keys(removed).length ? { ...rest, removed } : rest;
};

/** Whether a person removed this landmark and has not placed it again since. */
export const isRemoved = (set: Pick<LandmarkSet, "removed"> | null | undefined, id: string): boolean =>
  Boolean(set?.removed && id in set.removed);

/** Ids of the landmarks a person removed, oldest removal first. */
export const removedIds = (set: Pick<LandmarkSet, "removed"> | null | undefined): string[] =>
  Object.entries(set?.removed ?? {})
    .sort(([, a], [, b]) => a.at - b.at)
    .map(([id]) => id);

/**
 * Takes a landmark out of the set because a person asked for it.
 *
 * A custom landmark goes together with its definition. A catalogue landmark leaves a record behind,
 * whatever its source was: a point somebody deleted is not to come back by itself, whether the
 * detector had put it there or a person had.
 */
export const removeLandmarkFromSet = (set: LandmarkSet, id: string, at: number = Date.now()): LandmarkSet => {
  const point = set.points[id];
  const custom = set.customDefs.some((definition) => definition.id === id) || point?.source === "custom";
  if (!point && !custom) return set;
  const { [id]: _taken, ...points } = set.points;
  if (custom) {
    return {
      ...withRemoved(set, without(set.removed, id)),
      points,
      customDefs: set.customDefs.filter((definition) => definition.id !== id),
    };
  }
  return {
    ...withRemoved(set, { ...set.removed, [id]: { at, point: point! } }),
    points,
    customDefs: [...set.customDefs],
  };
};

/**
 * Puts a landmark into the set because a person placed it (or a template did on their behalf). The
 * removal, if there was one, is over: the landmark has a point again.
 */
export const placeLandmarkInSet = (set: LandmarkSet, id: string, point: LandmarkPoint): LandmarkSet => ({
  ...withRemoved(set, without(set.removed, id)),
  points: { ...set.points, [id]: point },
  customDefs: [...set.customDefs],
});

/**
 * Puts a removed landmark back exactly as it was removed — same position, confidence and source.
 * If the landmark has a point again by now, only the record is dropped: the newer point wins.
 */
export const restoreRemovedLandmark = (set: LandmarkSet, id: string): LandmarkSet => {
  const record = set.removed?.[id];
  if (!record) return set;
  return {
    ...withRemoved(set, without(set.removed, id)),
    points: set.points[id] ? { ...set.points } : { ...set.points, [id]: record.point },
    customDefs: [...set.customDefs],
  };
};

/**
 * Ends a removal without putting a point back: the landmark is "not placed" again, and the next
 * detector run may fill it.
 */
export const forgetRemoval = (set: LandmarkSet, id: string): LandmarkSet =>
  isRemoved(set, id)
    ? { ...withRemoved(set, without(set.removed, id)), points: { ...set.points }, customDefs: [...set.customDefs] }
    : set;

/**
 * The removal records as they must be stored next to these points: an id that has a point is not
 * removed. Used where a set is put together from parts (a detector run).
 */
export const removalsBeside = (
  points: Record<string, LandmarkPoint>,
  removed: Record<string, RemovedLandmark> | undefined,
): Record<string, RemovedLandmark> | undefined => {
  const kept = Object.fromEntries(Object.entries(removed ?? {}).filter(([id]) => !(id in points)));
  return Object.keys(kept).length ? kept : undefined;
};
