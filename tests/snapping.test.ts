/**
 * Snapping must be predictable: it pulls within a threshold, reports why, and never moves a point by
 * more than asked. These tests pin the rules rather than the implementation.
 */
import { describe, expect, it } from "vitest";
import { snapKindLabel, snapPoint } from "../src/domain/geometry/snapping";

describe("snapping", () => {
  const neighbours = [
    { id: "a", x: 100, y: 200 },
    { id: "b", x: 300, y: 400 },
  ];

  it("does nothing beyond the threshold", () => {
    const result = snapPoint({ x: 120, y: 260 }, { neighbours, axisX: 400 }, { threshold: 6 });
    expect(result.kind).toBeNull();
    expect(result.guides).toBeNull();
    expect(result.point).toEqual({ x: 120, y: 260 });
    expect(result.distance).toBe(0);
  });

  it("pulls onto the symmetry axis and reports it", () => {
    const result = snapPoint({ x: 496, y: 250 }, { axisX: 500 }, { threshold: 6 });
    expect(result.point).toEqual({ x: 500, y: 250 });
    expect(result.kind).toBe("axis");
    expect(result.guides).toEqual({ axisX: 500, vertical: null, horizontal: null });
    expect(result.distance).toBeCloseTo(4, 6);
  });

  it("prefers the axis over a nearby neighbour's vertical line", () => {
    const result = snapPoint({ x: 498, y: 500 }, { axisX: 500, neighbours: [{ x: 501, y: 900 }] }, { threshold: 6 });
    expect(result.point.x).toBe(500);
    expect(result.kind).toBe("axis");
    expect(result.guides?.vertical).toBeNull();
  });

  it("aligns to the nearest neighbour and can align both axes at once", () => {
    const nearest = snapPoint({ x: 103, y: 50 }, { neighbours }, { threshold: 6 });
    expect(nearest.point.x).toBe(100);
    expect(nearest.kind).toBe("vertical");

    const corner = snapPoint({ x: 302, y: 398 }, { neighbours }, { threshold: 6 });
    expect(corner.point).toEqual({ x: 300, y: 400 });
    expect(corner.kind).toBe("corner");
    expect(corner.guides).toEqual({ axisX: null, vertical: 300, horizontal: 400 });
  });

  it("ignores the point being dragged", () => {
    const result = snapPoint(
      { x: 100, y: 100 },
      { neighbours: [{ id: "self", x: 101, y: 101 }], ignoreId: "self" },
      { threshold: 6 },
    );
    expect(result.kind).toBeNull();
  });

  it("is disabled by the modifier and by a zero threshold", () => {
    expect(snapPoint({ x: 499, y: 10 }, { axisX: 500 }, { disabled: true }).point).toEqual({ x: 499, y: 10 });
    expect(snapPoint({ x: 499, y: 10 }, { axisX: 500 }, { threshold: 0 }).point).toEqual({ x: 499, y: 10 });
  });

  it("snaps horizontally only when the neighbour is within the threshold on that axis", () => {
    const result = snapPoint({ x: 50, y: 403 }, { neighbours }, { threshold: 6 });
    expect(result.point).toEqual({ x: 50, y: 400 });
    expect(result.kind).toBe("horizontal");
  });

  it("provides human labels for the indicator", () => {
    expect(snapKindLabel("axis")).toBe("symmetry axis");
    expect(snapKindLabel("corner")).toBe("aligned both ways");
    expect(snapKindLabel(null)).toBeNull();
  });
});
