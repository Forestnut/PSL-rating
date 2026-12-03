/**
 * Viewport maths.
 *
 * The invariant that matters for the geometry instrument: zooming must not move the geometry under the
 * cursor, and panning must never lose the image. Both are properties, not snapshots, so they are
 * asserted directly.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIEWPORT,
  MAX_SCALE,
  MIN_SCALE,
  centreOnOffset,
  clampScale,
  clampViewport,
  isDefaultViewport,
  zoomBy,
  zoomViewportAt,
  type Viewport,
} from "../src/domain/geometry/viewport";

const contentUnder = (viewport: Viewport, px: number, py: number) => ({
  x: (px - viewport.x) / viewport.scale,
  y: (py - viewport.y) / viewport.scale,
});

describe("zoom", () => {
  it("keeps the geometry under the cursor fixed", () => {
    let viewport: Viewport = { scale: 1, x: 0, y: 0 };
    const cursor = { x: 120, y: -80 };
    const before = contentUnder(viewport, cursor.x, cursor.y);

    viewport = zoomViewportAt(viewport, 2.4, cursor.x, cursor.y);
    const after = contentUnder(viewport, cursor.x, cursor.y);

    expect(after.x).toBeCloseTo(before.x, 10);
    expect(after.y).toBeCloseTo(before.y, 10);
    expect(viewport.scale).toBe(2.4);
  });

  it("stays anchored across repeated zooms in both directions", () => {
    let viewport: Viewport = { scale: 1, x: 0, y: 0 };
    const cursor = { x: -40, y: 30 };
    const before = contentUnder(viewport, cursor.x, cursor.y);
    for (let step = 0; step < 8; step++) {
      viewport = zoomBy(viewport, step % 3 === 0 ? 0.8 : 1.15, cursor.x, cursor.y);
    }
    const after = contentUnder(viewport, cursor.x, cursor.y);
    expect(after.x).toBeCloseTo(before.x, 8);
    expect(after.y).toBeCloseTo(before.y, 8);
  });

  it("clamps the scale into the supported range", () => {
    expect(clampScale(100)).toBe(MAX_SCALE);
    expect(clampScale(0.01)).toBe(MIN_SCALE);
    expect(clampScale(Number.NaN)).toBe(1);
    expect(zoomViewportAt(DEFAULT_VIEWPORT, 1).scale).toBe(1);
    expect(zoomViewportAt(DEFAULT_VIEWPORT, 99).scale).toBe(MAX_SCALE);
  });

  it("returns the same object when the zoom does not change", () => {
    const viewport = { scale: 2, x: 10, y: 10 };
    expect(zoomViewportAt(viewport, 2)).toBe(viewport);
  });
});

describe("pan bounds", () => {
  const bounds = { containerWidth: 600, containerHeight: 400 };

  it("allows only a small nudge at fit scale", () => {
    const clamped = clampViewport({ scale: 1, x: 5000, y: -5000 }, bounds);
    expect(clamped.x).toBeLessThanOrEqual(bounds.containerWidth * 0.15 + 0.001);
    expect(clamped.y).toBeGreaterThanOrEqual(-bounds.containerHeight * 0.15 - 0.001);
  });

  it("keeps the image reachable when zoomed in", () => {
    const scale = 4;
    const clamped = clampViewport({ scale, x: 99999, y: 99999 }, bounds);
    // Half of the overhang may be panned away per side, plus the slack.
    expect(clamped.x).toBeCloseTo(
      (bounds.containerWidth * scale - bounds.containerWidth) / 2 + bounds.containerWidth * 0.15,
      5,
    );
    expect(clamped.x).toBeLessThan(bounds.containerWidth * scale);
  });

  it("does not clamp when the container has no size yet", () => {
    const viewport = { scale: 2, x: 999, y: 999 };
    expect(clampViewport(viewport, { containerWidth: 0, containerHeight: 0 })).toBe(viewport);
  });

  it("reports the default viewport", () => {
    expect(isDefaultViewport(DEFAULT_VIEWPORT)).toBe(true);
    expect(isDefaultViewport({ scale: 1, x: 1, y: 0 })).toBe(false);
    expect(isDefaultViewport({ scale: 1.5, x: 0, y: 0 })).toBe(false);
  });
});

describe("centring on a landmark", () => {
  it("moves the point to the centre of the container", () => {
    const viewport: Viewport = { scale: 1.5, x: 40, y: -20 };
    const offset = { dx: 120, dy: -75 };
    const centred = centreOnOffset(viewport, offset);
    // The point's content offset was (offset - pan) / scale; after centring pan must cancel it.
    expect(centred.x + ((offset.dx - viewport.x) / viewport.scale) * centred.scale).toBeCloseTo(0, 9);
    expect(centred.y + ((offset.dy - viewport.y) / viewport.scale) * centred.scale).toBeCloseTo(0, 9);
  });

  it("zooms towards the requested scale while keeping the point centred", () => {
    const centred = centreOnOffset({ scale: 1, x: 0, y: 0 }, { dx: 200, dy: 100 }, 2.5);
    expect(centred.scale).toBe(2.5);
    expect(centred.x).toBeCloseTo(-200 * 2.5, 9);
    expect(centred.y).toBeCloseTo(-100 * 2.5, 9);
  });

  it("respects the zoom limits", () => {
    expect(centreOnOffset(DEFAULT_VIEWPORT, { dx: 0, dy: 0 }, 99).scale).toBe(MAX_SCALE);
  });
});
