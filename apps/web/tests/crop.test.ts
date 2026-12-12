import { describe, expect, it } from "vitest";
import {
  clampRect,
  dragRect,
  faceCrop,
  fitEdge,
  fullRect,
  inscribedBounds,
  orientedSize,
  pointsBox,
  rotateRectToOriented,
  type Rect,
} from "../src/lib/crop";

const bounds: Rect = { x: 0, y: 0, width: 1000, height: 800 };

describe("orientedSize", () => {
  it("swaps edges on odd quarter turns, also negative", () => {
    expect(orientedSize(400, 300, 0)).toEqual({ width: 400, height: 300 });
    expect(orientedSize(400, 300, 1)).toEqual({ width: 300, height: 400 });
    expect(orientedSize(400, 300, -1)).toEqual({ width: 300, height: 400 });
    expect(orientedSize(400, 300, 2)).toEqual({ width: 400, height: 300 });
  });
});

describe("inscribedBounds", () => {
  it("is the whole image without rotation", () => {
    expect(inscribedBounds(1000, 800, 0)).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
  });
  it("shrinks, stays centred and fits inside the rotated image", () => {
    for (const angle of [3, 8, 15, -12]) {
      const r = inscribedBounds(1000, 800, angle);
      expect(r.width).toBeLessThan(1000);
      expect(r.x + r.width / 2).toBeCloseTo(500, 3);
      expect(r.y + r.height / 2).toBeCloseTo(400, 3);
      // All four corners, rotated back by the angle, must lie inside the original image.
      const a = (angle * Math.PI) / 180;
      for (const [cx, cy] of [
        [r.x, r.y],
        [r.x + r.width, r.y],
        [r.x, r.y + r.height],
        [r.x + r.width, r.y + r.height],
      ] as const) {
        const dx = cx - 500;
        const dy = cy - 400;
        const bx = dx * Math.cos(a) + dy * Math.sin(a);
        const by = -dx * Math.sin(a) + dy * Math.cos(a);
        expect(Math.abs(bx)).toBeLessThanOrEqual(500 + 1e-6);
        expect(Math.abs(by)).toBeLessThanOrEqual(400 + 1e-6);
      }
    }
  });
});

describe("clampRect and fullRect", () => {
  it("moves a rectangle back inside before shrinking it", () => {
    expect(clampRect({ x: 900, y: -50, width: 300, height: 200 }, bounds)).toEqual({
      x: 700,
      y: 0,
      width: 300,
      height: 200,
    });
  });
  it("never goes below the minimum edge or beyond the bounds", () => {
    const small = clampRect({ x: 0, y: 0, width: 5, height: 5 }, bounds);
    expect(small.width).toBe(64);
    const huge = clampRect({ x: 0, y: 0, width: 5000, height: 5000 }, bounds);
    expect(huge).toEqual({ x: 0, y: 0, width: 1000, height: 800 });
  });
  it("keeps the aspect ratio", () => {
    const r = clampRect({ x: 0, y: 0, width: 600, height: 600 }, bounds, 4 / 5);
    expect(r.width / r.height).toBeCloseTo(0.8, 6);
    const full = fullRect(bounds, 1);
    expect(full).toEqual({ x: 100, y: 0, width: 800, height: 800 });
    expect(fullRect(bounds, null)).toEqual(bounds);
  });
});

describe("faceCrop", () => {
  const face: Rect = { x: 400, y: 300, width: 200, height: 260 };
  it("contains the face with a margin and honours the aspect", () => {
    const r = faceCrop(face, bounds, 4 / 5);
    expect(r.width / r.height).toBeCloseTo(0.8, 5);
    expect(r.x).toBeLessThan(face.x);
    expect(r.x + r.width).toBeGreaterThan(face.x + face.width);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.y + r.height).toBeLessThanOrEqual(800);
  });
  it("stays inside the bounds for a face at the edge", () => {
    const r = faceCrop({ x: 0, y: 0, width: 200, height: 250 }, bounds, null);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
  });
});

describe("dragRect", () => {
  const rect: Rect = { x: 200, y: 200, width: 400, height: 400 };
  it("moves within bounds", () => {
    expect(dragRect(rect, "move", 5000, 0, bounds, null).x).toBe(600);
  });
  it("resizes a free corner", () => {
    const r = dragRect(rect, "se", 100, 50, bounds, null);
    expect(r).toEqual({ x: 200, y: 200, width: 500, height: 450 });
  });
  it("keeps the aspect while dragging a corner and keeps the opposite corner fixed", () => {
    const r = dragRect(rect, "nw", -100, -20, bounds, 1);
    expect(r.width / r.height).toBeCloseTo(1, 6);
    expect(r.x + r.width).toBeCloseTo(600, 6);
    expect(r.y + r.height).toBeCloseTo(600, 6);
  });
  it("does not shrink below the minimum edge", () => {
    const r = dragRect(rect, "se", -5000, -5000, bounds, null);
    expect(r.width).toBe(64);
    expect(r.height).toBe(64);
  });
  it("never leaves the bounds when growing with an aspect", () => {
    const r = dragRect(rect, "se", 5000, 5000, bounds, 4 / 5);
    expect(r.x + r.width).toBeLessThanOrEqual(1000 + 1e-6);
    expect(r.y + r.height).toBeLessThanOrEqual(800 + 1e-6);
    expect(r.width / r.height).toBeCloseTo(0.8, 6);
  });
});

describe("rotateRectToOriented", () => {
  it("is identity for 0 turns", () => {
    const r = { x: 10, y: 20, width: 30, height: 40 };
    expect(rotateRectToOriented(r, 100, 200, 0)).toEqual(r);
  });
  it("maps the top-left corner to the top-right after one clockwise turn", () => {
    expect(rotateRectToOriented({ x: 0, y: 0, width: 10, height: 20 }, 100, 200, 1)).toEqual({
      x: 180,
      y: 0,
      width: 20,
      height: 10,
    });
  });
  it("four turns return to the start", () => {
    const r = { x: 10, y: 20, width: 30, height: 40 };
    expect(rotateRectToOriented(r, 100, 200, 4)).toEqual(r);
  });
});

describe("misc", () => {
  it("pointsBox needs two points", () => {
    expect(pointsBox([{ x: 1, y: 1 }])).toBeNull();
    expect(
      pointsBox([
        { x: 1, y: 5 },
        { x: 4, y: 9 },
      ]),
    ).toEqual({ x: 1, y: 5, width: 3, height: 4 });
  });
  it("fitEdge never upscales", () => {
    expect(fitEdge(800, 600, 1800)).toMatchObject({ width: 800, height: 600, scale: 1 });
    expect(fitEdge(3600, 1800, 1800)).toMatchObject({ width: 1800, height: 900 });
  });
});
