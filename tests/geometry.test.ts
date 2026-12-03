import { describe, expect, it } from "vitest";
import {
  angleAt,
  centroid,
  distance,
  intersectLines,
  mirrorPoint,
  pointAlong,
  projectPointOnLine,
  rotateAround,
  symmetryAxis,
  weightedCentroid,
} from "../src/domain/geometry";

describe("point helpers", () => {
  it("measures distance", () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });

  it("computes a centroid, ignoring nothing", () => {
    const c = centroid([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 5, y: 6 },
    ]);
    expect(c).not.toBeNull();
    expect(c!.x).toBeCloseTo(5);
    expect(c!.y).toBeCloseTo(2);
  });

  it("weights the centroid by confidence", () => {
    const c = weightedCentroid(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      [3, 1],
    );
    expect(c!.x).toBeCloseTo(2.5);
  });

  it("rotates around an origin", () => {
    const r = rotateAround({ x: 1, y: 0 }, { x: 0, y: 0 }, 90);
    expect(r.x).toBeCloseTo(0);
    expect(r.y).toBeCloseTo(1);
  });
});

describe("angles", () => {
  it("returns the interior angle at a vertex", () => {
    expect(angleAt({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(90);
    expect(angleAt({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: -1, y: 0 })).toBeCloseTo(180);
    const cos60 = Math.cos(Math.PI / 3);
    expect(angleAt({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: cos60, y: Math.sin(Math.PI / 3) })).toBeCloseTo(60);
  });

  it("returns NaN for a degenerate vertex", () => {
    expect(Number.isNaN(angleAt({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }))).toBe(true);
  });
});

describe("projection", () => {
  it("projects onto a line and reports signed distance", () => {
    const proj = projectPointOnLine({ x: 2, y: 3 }, { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } });
    expect(proj.point.x).toBeCloseTo(2);
    expect(proj.point.y).toBeCloseTo(0);
    expect(proj.t).toBeCloseTo(0.2);
    expect(proj.distance).toBeCloseTo(3);
    expect(Math.abs(proj.signedDistance)).toBeCloseTo(3);
  });

  it("mirrors a point across an axis", () => {
    const mirrored = mirrorPoint({ x: 3, y: 4 }, { a: { x: 0, y: 0 }, b: { x: 0, y: 10 } });
    expect(mirrored.x).toBeCloseTo(-3);
    expect(mirrored.y).toBeCloseTo(4);
  });

  it("interpolates along a segment", () => {
    const p = pointAlong({ x: 0, y: 0 }, { x: 10, y: 20 }, 0.25);
    expect(p).toEqual({ x: 2.5, y: 5 });
  });

  it("intersects lines and refuses parallel ones", () => {
    const hit = intersectLines({ a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }, { a: { x: 5, y: -5 }, b: { x: 5, y: 5 } });
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeCloseTo(5);
    expect(hit!.y).toBeCloseTo(0);
    const parallel = intersectLines(
      { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } },
      { a: { x: 0, y: 2 }, b: { x: 10, y: 2 } },
    );
    expect(parallel).toBeNull();
  });
});

describe("symmetry axis", () => {
  it("recovers a vertical midline from mirrored pairs", () => {
    const axis = symmetryAxis([
      [
        { x: 40, y: 100 },
        { x: 60, y: 100 },
      ],
      [
        { x: 35, y: 200 },
        { x: 65, y: 200 },
      ],
      [
        { x: 45, y: 300 },
        { x: 55, y: 300 },
      ],
    ]);
    expect(axis).not.toBeNull();
    // Both endpoints should sit at x ≈ 50.
    expect(axis!.a.x).toBeCloseTo(50, 6);
    expect(axis!.b.x).toBeCloseTo(50, 6);
  });

  it("handles a single pair without crashing", () => {
    const axis = symmetryAxis([
      [
        { x: 10, y: 50 },
        { x: 30, y: 50 },
      ],
    ]);
    expect(axis).not.toBeNull();
    expect(axis!.a.x).toBeCloseTo(20);
  });

  it("returns null with no pairs", () => {
    expect(symmetryAxis([])).toBeNull();
  });
});
