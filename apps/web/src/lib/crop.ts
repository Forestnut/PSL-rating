/**
 * Pure maths of the photo crop: no canvas, no DOM, so every rule is unit-tested.
 *
 * Coordinates live in the "oriented" space: the photograph after the 90° turns, before the small
 * straightening angle. A crop rectangle is in pixels of that space. Straightening rotates the photograph
 * about the centre of that space, so the crop is kept inside `inscribedBounds` and never shows an empty corner.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AspectChoice = "free" | "4:5" | "1:1";

export const ASPECT_VALUES: Record<AspectChoice, number | null> = { free: null, "4:5": 4 / 5, "1:1": 1 };

export const MAX_STRAIGHTEN_DEG = 15;
export const MIN_CROP_EDGE = 64;

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Size of the photograph after `quarterTurns` × 90° (any integer, also negative). */
export const orientedSize = (width: number, height: number, quarterTurns: number) =>
  ((quarterTurns % 2) + 2) % 2 === 0 ? { width, height } : { width: height, height: width };

export const normaliseTurns = (turns: number) => ((turns % 4) + 4) % 4;

/**
 * Largest axis-aligned rectangle, centred, that fits inside a `width × height` rectangle rotated by
 * `angleDeg`. With no rotation it is the whole image. Standard result for a rotated rectangle.
 */
export const inscribedBounds = (width: number, height: number, angleDeg: number): Rect => {
  const angle = Math.abs((angleDeg * Math.PI) / 180);
  if (angle < 1e-6) return { x: 0, y: 0, width, height };
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const widthIsLong = width >= height;
  let w: number;
  let h: number;
  if (short <= 2 * sin * cos * long || Math.abs(sin - cos) < 1e-9) {
    // Two corners touch the long side: the half-constrained case.
    const half = short / 2;
    if (widthIsLong) {
      w = half / sin;
      h = half / cos;
    } else {
      w = half / cos;
      h = half / sin;
    }
  } else {
    const cos2 = cos * cos - sin * sin;
    w = (width * cos - height * sin) / cos2;
    h = (height * cos - width * sin) / cos2;
  }
  w = Math.min(w, width);
  h = Math.min(h, height);
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
};

/** Keeps `rect` inside `bounds` (moving it first, shrinking only when it cannot fit) and above the minimum edge. */
export const clampRect = (rect: Rect, bounds: Rect, aspect: number | null = null): Rect => {
  const minEdge = Math.min(MIN_CROP_EDGE, bounds.width, bounds.height);
  let width = clamp(rect.width, minEdge, bounds.width);
  let height = clamp(rect.height, minEdge, bounds.height);
  if (aspect) {
    // Shrink to the aspect ratio, never grow beyond the bounds.
    if (width / height > aspect) width = height * aspect;
    else height = width / aspect;
    if (width > bounds.width) {
      width = bounds.width;
      height = width / aspect;
    }
    if (height > bounds.height) {
      height = bounds.height;
      width = height * aspect;
    }
  }
  return {
    x: clamp(rect.x, bounds.x, bounds.x + bounds.width - width),
    y: clamp(rect.y, bounds.y, bounds.y + bounds.height - height),
    width,
    height,
  };
};

/** Largest centred rectangle of the given aspect inside `bounds` (the whole bounds when free). */
export const fullRect = (bounds: Rect, aspect: number | null): Rect => {
  if (!aspect) return { ...bounds };
  let width = bounds.width;
  let height = width / aspect;
  if (height > bounds.height) {
    height = bounds.height;
    width = height * aspect;
  }
  return {
    x: bounds.x + (bounds.width - width) / 2,
    y: bounds.y + (bounds.height - height) / 2,
    width,
    height,
  };
};

/**
 * A crop that frames a face: the face box grown by `margin` (a fraction of its size on each side, more
 * above for the hair), shaped to the aspect, centred on the face and kept inside the bounds.
 */
export const faceCrop = (face: Rect, bounds: Rect, aspect: number | null, margin = 0.4): Rect => {
  const grownWidth = face.width * (1 + 2 * margin);
  const grownHeight = face.height * (1 + 2 * margin);
  let width = grownWidth;
  let height = grownHeight;
  if (aspect) {
    if (width / height > aspect) height = width / aspect;
    else width = height * aspect;
  }
  const centreX = face.x + face.width / 2;
  const centreY = face.y + face.height / 2 - face.height * 0.04;
  return clampRect({ x: centreX - width / 2, y: centreY - height / 2, width, height }, bounds, aspect);
};

/** Bounding box of detected points (pixels), or null with fewer than two points. */
export const pointsBox = (points: readonly { x: number; y: number }[]): Rect | null => {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

/** Maps a rect from the photograph's own pixels to oriented space after `quarterTurns` clockwise turns. */
export const rotateRectToOriented = (rect: Rect, width: number, height: number, quarterTurns: number): Rect => {
  let { x, y, width: w, height: h } = rect;
  let currentWidth = width;
  let currentHeight = height;
  for (let turn = 0; turn < normaliseTurns(quarterTurns); turn += 1) {
    // One clockwise turn: (x, y) -> (currentHeight - y - h, x), width and height swap.
    const nextX = currentHeight - y - h;
    const nextY = x;
    x = nextX;
    y = nextY;
    [w, h] = [h, w];
    [currentWidth, currentHeight] = [currentHeight, currentWidth];
  }
  return { x, y, width: w, height: h };
};

export type Handle = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Applies a pointer drag of (dx, dy) in oriented pixels to `rect` through `handle`. */
export const dragRect = (
  rect: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  bounds: Rect,
  aspect: number | null,
): Rect => {
  if (handle === "move") return clampRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, bounds, aspect);
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;
  if (handle.includes("w")) left += dx;
  if (handle.includes("e")) right += dx;
  if (handle.includes("n")) top += dy;
  if (handle.includes("s")) bottom += dy;
  left = clamp(left, bounds.x, right - MIN_CROP_EDGE);
  right = clamp(right, left + MIN_CROP_EDGE, bounds.x + bounds.width);
  top = clamp(top, bounds.y, bottom - MIN_CROP_EDGE);
  bottom = clamp(bottom, top + MIN_CROP_EDGE, bounds.y + bounds.height);
  let next: Rect = { x: left, y: top, width: right - left, height: bottom - top };
  if (aspect) {
    // The opposite corner or edge stays put; the dragged side follows the aspect.
    const anchorsRight = handle.includes("w");
    const anchorsBottom = handle.includes("n");
    const byWidth = handle === "e" || handle === "w" || Math.abs(dx) >= Math.abs(dy);
    let width = next.width;
    let height = next.height;
    if (byWidth) height = width / aspect;
    else width = height * aspect;
    // Too large for the bounds from this anchor: shrink along the aspect.
    const maxWidth = anchorsRight ? next.x + next.width - bounds.x : bounds.x + bounds.width - next.x;
    const maxHeight = anchorsBottom ? next.y + next.height - bounds.y : bounds.y + bounds.height - next.y;
    const scale = Math.min(1, maxWidth / width, maxHeight / height);
    width *= scale;
    height *= scale;
    const edgeOnly = handle === "n" || handle === "s" || handle === "e" || handle === "w";
    const x = anchorsRight ? next.x + next.width - width : next.x;
    const y = anchorsBottom ? next.y + next.height - height : next.y;
    next = edgeOnly
      ? {
          x: handle === "n" || handle === "s" ? next.x + (next.width - width) / 2 : x,
          y: handle === "e" || handle === "w" ? next.y + (next.height - height) / 2 : y,
          width,
          height,
        }
      : { x, y, width, height };
  }
  return clampRect(next, bounds, aspect);
};

/** Scales `{width, height}` down so the longer edge is at most `maxEdge`. Never scales up. */
export const fitEdge = (width: number, height: number, maxEdge: number) => {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
};
