/**
 * Touch input on the editor canvas — the decisions as pure functions.
 *
 * A fingertip is not a mouse pointer: it covers what it touches, it lands a few millimetres from
 * where it was aimed, and two of them mean "zoom". The canvas therefore treats a touch contact
 * differently from a mouse press, and the rules are kept here so that they can be tested without a
 * browser:
 *
 *  - a landmark is hit when the contact is within `TOUCH_SLOP_PX` of it, the nearest one winning —
 *    the marker itself is about 7 px wide, which a finger cannot aim at;
 *  - a contact only becomes a drag after `TOUCH_MOVE_THRESHOLD_PX` of travel, so a tap stays a tap;
 *  - two contacts scale and move the view together (`pinchViewport`).
 */
import { zoomViewportAt, type Viewport } from "./viewport";

/** Radius, in screen pixels, within which a touch counts as a touch on a landmark (a 44 px target). */
export const TOUCH_SLOP_PX = 22;
/** Travel, in screen pixels, after which a touch contact is a drag and no longer a tap. */
export const TOUCH_MOVE_THRESHOLD_PX = 8;

export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * The id of the candidate nearest to `at`, if it is within `radius`. Distances are compared in the
 * unit the coordinates are given in (screen pixels for a touch). Of two candidates at the same
 * distance the earlier one is returned, so the answer does not depend on floating-point noise in a
 * later one. A radius of zero or less never hits.
 */
export const nearestWithin = (
  candidates: readonly (ScreenPoint & { id: string })[],
  at: ScreenPoint,
  radius: number,
): string | null => {
  if (!(radius > 0)) return null;
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = Math.hypot(candidate.x - at.x, candidate.y - at.y);
    if (!Number.isFinite(distance) || distance > radius) continue;
    if (distance < bestDistance) {
      best = candidate.id;
      bestDistance = distance;
    }
  }
  return best;
};

/** Whether a contact that started at `from` and is now at `to` has travelled far enough to be a drag. */
export const isTouchDrag = (from: ScreenPoint, to: ScreenPoint, threshold: number = TOUCH_MOVE_THRESHOLD_PX): boolean =>
  Math.hypot(to.x - from.x, to.y - from.y) >= threshold;

const midpoint = (a: ScreenPoint, b: ScreenPoint): ScreenPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: ScreenPoint, b: ScreenPoint): number => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * The viewport of a two-finger gesture.
 *
 * `origin` is the viewport when the second finger came down, `start` the two contacts at that
 * moment and `now` the same two contacts as they are; all in screen pixels relative to the centre
 * of the container, like `zoomViewportAt`. The view is scaled by the ratio of the finger distances
 * around the point that was between the fingers, then moved by as much as that point has moved: what
 * was under each finger stays under it (until the scale reaches its limit).
 *
 * Fingers that start on one spot give no ratio to work with: the view is only moved.
 */
export const pinchViewport = (
  origin: Viewport,
  start: readonly [ScreenPoint, ScreenPoint],
  now: readonly [ScreenPoint, ScreenPoint],
): Viewport => {
  const from = midpoint(start[0], start[1]);
  const to = midpoint(now[0], now[1]);
  const before = distance(start[0], start[1]);
  const after = distance(now[0], now[1]);
  const ratio = before > 1 && Number.isFinite(after / before) ? after / before : 1;
  const zoomed = zoomViewportAt(origin, origin.scale * ratio, from.x, from.y);
  return { scale: zoomed.scale, x: zoomed.x + (to.x - from.x), y: zoomed.y + (to.y - from.y) };
};
