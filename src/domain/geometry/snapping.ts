/**
 * Landmark snapping.
 *
 * Snapping is a *precision aid*, not a correction: it pulls a dragged point onto an axis that already
 * exists in the construction (the estimated facial axis, or the vertical/horizontal through another
 * landmark), and it reports exactly what it did so the canvas can draw the alignment and the user can
 * see why the point moved.
 *
 * The threshold is passed in image pixels by the caller, which scales it by the viewport zoom — a
 * 6-px pull at 1× must stay a 6-px pull on screen at 4×, or snapping becomes unpredictable.
 */

export type SnapAxis = "vertical" | "horizontal";

export interface SnapContext {
  /** x of the facial symmetry axis, when the current view has one. */
  axisX?: number | null;
  /** Other landmarks to align with. */
  neighbours?: readonly { id?: string; x: number; y: number }[];
  /** Id of the point being dragged, so it never snaps to itself. */
  ignoreId?: string;
}

export interface SnapOptions {
  /** Maximum pull distance in image pixels. Defaults to 6. */
  threshold?: number;
  /** Disable snapping entirely (modifier key). */
  disabled?: boolean;
}

export interface SnapResult {
  point: { x: number; y: number };
  /** Alignment guides to draw, in image pixels. Null when nothing snapped. */
  guides: { axisX: number | null; vertical: number | null; horizontal: number | null } | null;
  /** Distance absorbed in image pixels, for diagnostics and the snap badge. */
  distance: number;
  /** Which rule won, for the UI label. */
  kind: "axis" | "vertical" | "horizontal" | "corner" | null;
}

const SNAP_KIND_LABEL: Record<NonNullable<SnapResult["kind"]>, string> = {
  axis: "symmetry axis",
  vertical: "vertical alignment",
  horizontal: "horizontal alignment",
  corner: "aligned both ways",
};

export const snapKindLabel = (kind: SnapResult["kind"]): string | null => (kind ? SNAP_KIND_LABEL[kind] : null);

/** Pure snap: returns the adjusted point plus the guides that should be drawn. */
export const snapPoint = (
  point: { x: number; y: number },
  context: SnapContext,
  options: SnapOptions = {},
): SnapResult => {
  const threshold = options.threshold ?? 6;
  const unchanged: SnapResult = { point, guides: null, distance: 0, kind: null };
  if (options.disabled || threshold <= 0) return unchanged;

  let x = point.x;
  let y = point.y;
  let axisX: number | null = null;
  let vertical: number | null = null;
  let horizontal: number | null = null;
  let distance = 0;

  const axis = context.axisX;
  if (axis !== null && axis !== undefined && Number.isFinite(axis)) {
    const pull = Math.abs(point.x - axis);
    if (pull <= threshold) {
      x = axis;
      axisX = axis;
      distance = pull;
    }
  }

  // Nearest neighbour wins when several are within the threshold: the closest line is the intended one.
  let bestVertical: { x: number; pull: number } | null = null;
  let bestHorizontal: { y: number; pull: number } | null = null;
  for (const neighbour of context.neighbours ?? []) {
    if (context.ignoreId && neighbour.id === context.ignoreId) continue;
    const pullX = Math.abs(neighbour.x - point.x);
    if (pullX <= threshold && (!bestVertical || pullX < bestVertical.pull)) {
      bestVertical = { x: neighbour.x, pull: pullX };
    }
    const pullY = Math.abs(neighbour.y - point.y);
    if (pullY <= threshold && (!bestHorizontal || pullY < bestHorizontal.pull)) {
      bestHorizontal = { y: neighbour.y, pull: pullY };
    }
  }

  // The symmetry axis outranks a neighbour's vertical line: it is the construction the whole view is
  // judged against, and the two are usually a few pixels apart.
  if (axisX === null && bestVertical) {
    x = bestVertical.x;
    vertical = bestVertical.x;
    distance = Math.max(distance, bestVertical.pull);
  }
  if (bestHorizontal) {
    y = bestHorizontal.y;
    horizontal = bestHorizontal.y;
    distance = Math.max(distance, bestHorizontal.pull);
  }

  if (axisX === null && vertical === null && horizontal === null) return unchanged;

  const kind: SnapResult["kind"] =
    vertical !== null && horizontal !== null
      ? "corner"
      : axisX !== null
        ? "axis"
        : vertical !== null
          ? "vertical"
          : "horizontal";

  return { point: { x, y }, guides: { axisX, vertical, horizontal }, distance, kind };
};
