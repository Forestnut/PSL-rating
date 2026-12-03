/**
 * Editor viewport maths — zoom and pan as pure functions.
 *
 * The viewport is a display transform only: `scale` plus a translation in screen pixels. Landmarks are
 * stored in image pixels and measurements are computed from them, so zooming can never change a value
 * — it only changes what the user sees. Keeping the arithmetic here (instead of inside a React effect)
 * makes the "the point under the cursor must not move" property testable.
 */

export interface Viewport {
  /** 1 = fit. Clamped to [MIN_SCALE, MAX_SCALE]. */
  scale: number;
  /** Translation in screen pixels from the centred, unscaled position. */
  x: number;
  y: number;
}

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 6;

export const DEFAULT_VIEWPORT: Viewport = { scale: 1, x: 0, y: 0 };

export const clampScale = (scale: number): number => {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
};

/**
 * Zooms around a screen point given relative to the container centre.
 *
 * The content coordinate under that point before the zoom is `(p - x) / scale`; the new translation
 * solves `p = newX + content * newScale`, so the geometry under the cursor stays put.
 */
export const zoomViewportAt = (viewport: Viewport, nextScale: number, px = 0, py = 0): Viewport => {
  const scale = clampScale(nextScale);
  if (scale === viewport.scale) return viewport;
  const toContentX = (px - viewport.x) / viewport.scale;
  const toContentY = (py - viewport.y) / viewport.scale;
  return { scale, x: px - toContentX * scale, y: py - toContentY * scale };
};

/** Multiplies the current zoom by `factor`, keeping the given screen point fixed. */
export const zoomBy = (viewport: Viewport, factor: number, px = 0, py = 0): Viewport =>
  zoomViewportAt(viewport, viewport.scale * factor, px, py);

export interface ViewportBounds {
  containerWidth: number;
  containerHeight: number;
  /**
   * Extra slack beyond the content edge, as a fraction of the container. Users must be able to pan a
   * little past the edge (to inspect a boundary) but never lose the image.
   */
  slack?: number;
}

/**
 * Bounds the translation so at least part of the image always stays on screen.
 *
 * The transform is applied around the container centre, so the content spans ±container*scale/2. The
 * maximum translation is therefore the overhang plus a small slack; at scale 1 that leaves a gentle
 * nudge rather than free-floating panning.
 */
export const clampViewport = (viewport: Viewport, bounds: ViewportBounds): Viewport => {
  const { containerWidth: width, containerHeight: height, slack = 0.15 } = bounds;
  if (!width || !height) return viewport;
  const scale = clampScale(viewport.scale);
  const limitX = Math.max(0, (width * scale - width) / 2) + width * slack;
  const limitY = Math.max(0, (height * scale - height) / 2) + height * slack;
  const x = Math.min(limitX, Math.max(-limitX, viewport.x));
  const y = Math.min(limitY, Math.max(-limitY, viewport.y));
  if (x === viewport.x && y === viewport.y && scale === viewport.scale) return viewport;
  return { scale, x, y };
};

/**
 * Pans (and optionally zooms) so a point currently `offset` screen pixels away from the container
 * centre ends up exactly in the middle.
 *
 * `offset` is measured by the caller through the live screen CTM, so rotation and the current zoom are
 * already baked into it. The zoom step is anchored at the centre, which means the offset scales with
 * the ratio between the two scales.
 */
export const centreOnOffset = (
  viewport: Viewport,
  offset: { dx: number; dy: number },
  targetScale: number = viewport.scale,
): Viewport => {
  const scale = clampScale(targetScale);
  const ratio = scale / (viewport.scale || 1);
  const anchored = zoomViewportAt(viewport, scale, 0, 0);
  return { scale: anchored.scale, x: anchored.x - offset.dx * ratio, y: anchored.y - offset.dy * ratio };
};

/** True when the viewport is at its default (used to enable/disable a reset affordance). */
export const isDefaultViewport = (viewport: Viewport): boolean =>
  viewport.scale === DEFAULT_VIEWPORT.scale && viewport.x === 0 && viewport.y === 0;
