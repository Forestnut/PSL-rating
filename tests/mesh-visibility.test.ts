/**
 * The mesh visibility test of the harness (`e2e/support/mesh-visibility.ts`) on meshes whose
 * visibility is known exactly. This says the *code* does what it claims; whether the detector's
 * mesh is good enough for it is what the experiment in `e2e/visibility` measures.
 */
import { describe, expect, it } from "vitest";
import { FaceLandmarker } from "@mediapipe/tasks-vision";
import {
  DESIGN_RULE,
  addConfusion,
  classifyVertex,
  combineVerdicts,
  describeTopology,
  emptyConfusion,
  frontSignOf,
  measureVisibility,
  rates,
  tally,
  trianglesFromConnections,
  type MeshVertex,
  type Triangle,
} from "../e2e/support/mesh-visibility";

const rad = (degrees: number): number => (degrees * Math.PI) / 180;

/** Turn about the vertical axis; the viewer looks along +z, so smaller z is nearer. */
const turned = (point: MeshVertex, yaw: number): MeshVertex => ({
  x: point.x * Math.cos(rad(yaw)) + point.z * Math.sin(rad(yaw)),
  y: point.y,
  z: -point.x * Math.sin(rad(yaw)) + point.z * Math.cos(rad(yaw)),
});

const grid = (columns: number, rows: number, offset = 0): Triangle[] => {
  const triangles: Triangle[] = [];
  const at = (column: number, row: number) => offset + row * (columns + 1) + column;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      triangles.push([at(column, row), at(column + 1, row), at(column + 1, row + 1)]);
      triangles.push([at(column, row), at(column + 1, row + 1), at(column, row + 1)]);
    }
  }
  return triangles;
};

// ------------------------------------------------------------------------- a convex "face"

/** A cap of an ellipsoid bulging towards the viewer: convex, so a point is visible exactly when it faces the viewer. */
const CAP = { a: 80, b: 110, c: 70, azimuth: 80, elevation: 70, step: 4 };
const capColumns = (2 * CAP.azimuth) / CAP.step;
const capRows = (2 * CAP.elevation) / CAP.step;

const cap = (): { vertices: MeshVertex[]; normals: MeshVertex[]; rim: boolean[]; triangles: Triangle[] } => {
  const vertices: MeshVertex[] = [];
  const normals: MeshVertex[] = [];
  const rim: boolean[] = [];
  for (let row = 0; row <= capRows; row += 1) {
    for (let column = 0; column <= capColumns; column += 1) {
      const u = rad(-CAP.azimuth + column * CAP.step);
      const v = rad(-CAP.elevation + row * CAP.step);
      const point = {
        x: CAP.a * Math.cos(v) * Math.sin(u),
        y: CAP.b * Math.sin(v),
        z: -CAP.c * Math.cos(v) * Math.cos(u),
      };
      const gradient = { x: point.x / CAP.a ** 2, y: point.y / CAP.b ** 2, z: point.z / CAP.c ** 2 };
      const length = Math.hypot(gradient.x, gradient.y, gradient.z);
      vertices.push(point);
      normals.push({ x: gradient.x / length, y: gradient.y / length, z: gradient.z / length });
      rim.push(row === 0 || row === capRows || column === 0 || column === capColumns);
    }
  }
  return { vertices, normals, rim, triangles: grid(capColumns, capRows) };
};

describe("mesh visibility on a convex surface", () => {
  const shape = cap();
  const frontSign = frontSignOf(shape.vertices, shape.triangles);

  it("calls every vertex of the frontal cap visible", () => {
    const verdicts = measureVisibility(shape.vertices, shape.triangles, frontSign).map((measure) =>
      classifyVertex(measure, DESIGN_RULE),
    );
    expect(verdicts.filter((verdict) => verdict !== "visible")).toEqual([]);
  });

  it.each([-70, -45, -20, 20, 45, 70])("agrees with the true facing at a yaw of %i°", (yaw) => {
    const vertices = shape.vertices.map((point) => turned(point, yaw));
    const measures = measureVisibility(vertices, shape.triangles, frontSign);
    let judged = 0;
    let hidden = 0;
    shape.normals.forEach((normal, index) => {
      // Cosine between the true surface normal and the direction to the viewer (−z).
      const facing = -turned(normal, yaw).z;
      const verdict = classifyVertex(measures[index], DESIGN_RULE);
      // Inside the cap a vertex whose surface faces away is never called visible, however close to the edge-on line.
      if (facing < 0 && !shape.rim[index])
        expect(verdict, `vertex ${index}, facing ${facing.toFixed(3)}`).toBe("hidden");
      // Further than one grid cell from the edge-on line the answer is exact, both ways.
      if (Math.abs(facing) > 0.12) {
        judged += 1;
        if (facing < 0) hidden += 1;
        expect(verdict, `vertex ${index}, facing ${facing.toFixed(3)}`).toBe(facing > 0 ? "visible" : "hidden");
      }
    });
    expect(judged).toBeGreaterThan(shape.vertices.length * 0.8);
    // The turn really hides part of the cap; otherwise the comparison above would prove nothing.
    expect(hidden).toBeGreaterThan(Math.abs(yaw) >= 45 ? 100 : 20);
  });

  it("reports the facing of the vertex normal as a cosine", () => {
    const yaw = 30;
    const measures = measureVisibility(
      shape.vertices.map((point) => turned(point, yaw)),
      shape.triangles,
      frontSign,
    );
    shape.normals.forEach((normal, index) => {
      if (shape.rim[index]) return;
      expect(measures[index].facing!).toBeCloseTo(-turned(normal, yaw).z, 1);
      expect(measures[index].leastFacing!).toBeLessThanOrEqual(measures[index].facing! + 1e-9);
    });
  });

  it("as written, depends on which of two depths is nearer — not on the scale of the depth", () => {
    // A triangle faces the viewer or not by its outline in the picture alone, and "in front" is a
    // comparison. So a detector whose depth is off by a factor gives the same answers; one whose
    // depth runs the other way does not.
    const yaw = 50;
    const vertices = shape.vertices.map((point) => turned(point, yaw));
    const verdicts = (factor: number) =>
      measureVisibility(
        vertices.map((vertex) => ({ ...vertex, z: vertex.z * factor })),
        shape.triangles,
        frontSign,
      ).map((measure) => classifyVertex(measure, DESIGN_RULE));
    const asIs = verdicts(1);
    expect(verdicts(0.25)).toEqual(asIs);
    expect(verdicts(4)).toEqual(asIs);
    // Reversed depth: the half of the cap that is in front now counts as covered by the half behind it.
    expect(verdicts(-1)).not.toEqual(asIs);
    // A rule with a threshold on the cosine does depend on the scale.
    const withThreshold = (factor: number) =>
      measureVisibility(
        vertices.map((vertex) => ({ ...vertex, z: vertex.z * factor })),
        shape.triangles,
        frontSign,
      ).map((measure) => classifyVertex(measure, { leastFacing: 0.3 }));
    expect(withThreshold(4)).not.toEqual(withThreshold(1));
  });

  it("gives the same answers when the mesh is mirrored and the sign is taken from the mirrored frontal mesh", () => {
    // An image with y pointing up instead of down flips every winding; the sign must absorb that.
    const mirrored = shape.vertices.map((point) => ({ ...point, y: -point.y }));
    const sign = frontSignOf(mirrored, shape.triangles);
    expect(sign).toBe(-frontSign);
    const yaw = 50;
    const a = measureVisibility(
      shape.vertices.map((point) => turned(point, yaw)),
      shape.triangles,
      frontSign,
    );
    const b = measureVisibility(
      mirrored.map((point) => turned(point, yaw)),
      shape.triangles,
      sign,
    );
    expect(b.map((measure) => classifyVertex(measure, DESIGN_RULE))).toEqual(
      a.map((measure) => classifyVertex(measure, DESIGN_RULE)),
    );
  });
});

// ------------------------------------------------------------- something standing in front

/**
 * A flat sheet facing the viewer with a wall standing on it at x = 0 (|y| ≤ 4, height 3 towards the
 * viewer). After a turn by θ the wall covers the sheet where −3·tan θ < x < 0 and |y| < 4, and a
 * covered point lies −x / sin θ behind the wall. Every triangle of the sheet faces the viewer, so
 * only the depth comparison can find those points.
 */
const SHEET = { half: 10, wallHalf: 4, wallHeight: 3 };
const sheetWithWall = (): { vertices: MeshVertex[]; triangles: Triangle[]; sheetVertices: number } => {
  const vertices: MeshVertex[] = [];
  for (let y = -SHEET.half; y <= SHEET.half; y += 1)
    for (let x = -SHEET.half; x <= SHEET.half; x += 1) vertices.push({ x, y, z: 0 });
  const sheetVertices = vertices.length;
  for (const z of [0, -SHEET.wallHeight])
    for (let y = -SHEET.wallHalf; y <= SHEET.wallHalf; y += 1) vertices.push({ x: 0, y, z });
  return {
    vertices,
    sheetVertices,
    triangles: [...grid(2 * SHEET.half, 2 * SHEET.half), ...grid(2 * SHEET.wallHalf, 1, sheetVertices)],
  };
};

describe("mesh visibility behind another part of the mesh", () => {
  const scene = sheetWithWall();
  const frontSign = frontSignOf(scene.vertices, scene.triangles);

  it.each([25, 40, 55])("finds exactly the sheet vertices the wall covers at a yaw of %i°", (yaw) => {
    const measures = measureVisibility(
      scene.vertices.map((point) => turned(point, yaw)),
      scene.triangles,
      frontSign,
    );
    const reach = SHEET.wallHeight * Math.tan(rad(yaw));
    let covered = 0;
    for (let index = 0; index < scene.sheetVertices; index += 1) {
      const { x, y } = scene.vertices[index];
      // On the wall's foot or on its ends the answer depends on rounding; those are left out.
      if (x === 0 || Math.abs(y) === SHEET.wallHalf || Math.abs(-x - reach) < 1e-6) continue;
      const behindWall = x < 0 && -x < reach && Math.abs(y) < SHEET.wallHalf;
      const verdict = classifyVertex(measures[index], DESIGN_RULE);
      expect(verdict, `sheet vertex (${x}, ${y})`).toBe(behindWall ? "hidden" : "visible");
      // The facing part of the rule alone cannot see it: the sheet faces the viewer everywhere.
      expect(classifyVertex(measures[index], { leastFacing: 0 })).toBe("visible");
      if (behindWall) {
        covered += 1;
        expect(measures[index].depthBehind).toBeCloseTo(-x / Math.sin(rad(yaw)), 9);
      } else {
        expect(measures[index].depthBehind).toBe(0);
      }
    }
    expect(covered).toBe(Math.floor(reach - 1e-9) * (2 * SHEET.wallHalf - 1));
  });

  it("does not call anything covered when the wall is seen edge-on", () => {
    const measures = measureVisibility(scene.vertices, scene.triangles, frontSign);
    expect(measures.slice(0, scene.sheetVertices).every((measure) => measure.depthBehind === 0)).toBe(true);
  });

  it("lets a tolerance decide how far behind counts", () => {
    const yaw = 40;
    const measures = measureVisibility(
      scene.vertices.map((point) => turned(point, yaw)),
      scene.triangles,
      frontSign,
    );
    const at = (x: number, y: number) => measures[(y + SHEET.half) * (2 * SHEET.half + 1) + (x + SHEET.half)];
    const near = at(-1, 0).depthBehind; // 1 / sin 40° ≈ 1.556
    const far = at(-2, 0).depthBehind; // 2 / sin 40° ≈ 3.111
    expect(classifyVertex(at(-1, 0), { depthBehind: near + 0.01 })).toBe("visible");
    expect(classifyVertex(at(-2, 0), { depthBehind: near + 0.01 })).toBe("hidden");
    expect(classifyVertex(at(-2, 0), { depthBehind: far + 0.01 })).toBe("visible");
  });
});

// ----------------------------------------------------------------------------- small cases

describe("mesh visibility: single triangles", () => {
  const triangle: Triangle[] = [[0, 1, 2]];
  const facing: MeshVertex[] = [
    { x: 0, y: 0, z: 0 },
    { x: 10, y: 0, z: 0 },
    { x: 0, y: 10, z: 0 },
  ];

  it("takes the sign from a mesh that is known to face the viewer and holds it", () => {
    const sign = frontSignOf(facing, triangle);
    expect(measureVisibility(facing, triangle, sign).map((m) => m.facing)).toEqual([1, 1, 1]);
    // The same triangle seen from behind: swap two corners.
    const flipped = [facing[0], facing[2], facing[1]];
    expect(measureVisibility(flipped, triangle, sign).map((m) => m.facing)).toEqual([-1, -1, -1]);
    expect(measureVisibility(flipped, triangle, sign).map((m) => classifyVertex(m, DESIGN_RULE))).toEqual([
      "hidden",
      "hidden",
      "hidden",
    ]);
  });

  it("measures how far a vertex lies behind a triangle that is not its own", () => {
    const vertices = [...facing, { x: 2, y: 2, z: 7 }, { x: 2, y: 2, z: -7 }, { x: 20, y: 20, z: 7 }];
    const measures = measureVisibility(vertices, triangle, frontSignOf(facing, triangle));
    expect(measures[3].depthBehind).toBe(7); // behind the triangle
    expect(measures[4].depthBehind).toBe(0); // in front of it
    expect(measures[5].depthBehind).toBe(0); // beside it
    // None of the three is part of a triangle: the test has no opinion about them.
    expect([3, 4, 5].map((index) => classifyVertex(measures[index], DESIGN_RULE))).toEqual([
      "not-judged",
      "not-judged",
      "not-judged",
    ]);
  });

  it("interpolates the covering surface's depth at the vertex", () => {
    const sloped: MeshVertex[] = [
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 10 },
      { x: 0, y: 10, z: 0 },
    ];
    const measures = measureVisibility([...sloped, { x: 4, y: 2, z: 9 }], triangle, 1);
    expect(measures[3].depthBehind).toBeCloseTo(5, 12); // the surface is at depth 4 there
  });

  it("ignores a triangle without an area and a triangle that names a missing vertex", () => {
    const vertices: MeshVertex[] = [...facing, { x: 5, y: 5, z: 3 }];
    const withJunk: Triangle[] = [
      [0, 1, 2],
      [0, 0, 1],
      [0, 1, 99],
    ];
    const sign = frontSignOf(vertices, withJunk);
    const measures = measureVisibility(vertices, withJunk, sign);
    expect(measures[0].triangles).toBe(1);
    expect(measures[0].facing).toBe(1);
  });

  it("hides a landmark as soon as one of its vertices is hidden, and has no answer when one has none", () => {
    expect(combineVerdicts(["visible", "visible"])).toBe("visible");
    expect(combineVerdicts(["visible", "hidden"])).toBe("hidden");
    expect(combineVerdicts(["hidden", "not-judged"])).toBe("not-judged");
    expect(combineVerdicts([])).toBe("not-judged");
  });
});

describe("mesh visibility: counting agreement", () => {
  it("separates a hidden point called visible from a visible point called hidden", () => {
    const confusion = emptyConfusion();
    tally(confusion, "visible", "visible");
    tally(confusion, "visible", "hidden");
    tally(confusion, "occluded", "hidden");
    tally(confusion, "occluded", "hidden");
    tally(confusion, "occluded", "visible");
    tally(confusion, "borderline", "visible");
    tally(confusion, "occluded", "not-judged");
    expect(confusion).toEqual({
      visibleCorrect: 1,
      falseOccluded: 1,
      occludedCorrect: 2,
      falseVisible: 1,
      borderline: 1,
      notJudged: 1,
    });
    expect(rates(confusion)).toEqual({ falseVisible: 1 / 3, falseOccluded: 1 / 2 });
    expect(addConfusion(emptyConfusion(), confusion)).toEqual(confusion);
  });

  it("has no rate for a class without members", () => {
    expect(rates(emptyConfusion())).toEqual({ falseVisible: null, falseOccluded: null });
  });
});

// ------------------------------------------------------------------ the real triangulation

describe("the triangulation MediaPipe publishes", () => {
  const triangles = trianglesFromConnections(FaceLandmarker.FACE_LANDMARKS_TESSELATION);

  it("is 852 consistently wound triangles over the 468 face vertices", () => {
    // The facing test needs one winding for the whole mesh. If an update of the library changes
    // this, the experiment's sign and everything built on it has to be looked at again.
    expect(describeTopology(triangles)).toEqual({
      triangles: 852,
      vertices: 468,
      boundaryEdges: 88,
      inconsistentEdges: 0,
    });
    expect(Math.max(...triangles.flat())).toBe(467);
  });

  it("does not contain the iris vertices, so they cannot be judged", () => {
    const used = new Set(triangles.flat());
    for (let vertex = 468; vertex < 478; vertex += 1) expect(used.has(vertex)).toBe(false);
  });

  it("refuses an edge list that is not three closed edges per triangle", () => {
    expect(() =>
      trianglesFromConnections([
        { start: 0, end: 1 },
        { start: 1, end: 2 },
      ]),
    ).toThrow(/do not group/);
    expect(() =>
      trianglesFromConnections([
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 },
      ]),
    ).toThrow(/closed triangle/);
  });

  it("reports an inconsistent winding", () => {
    // Two triangles sharing the edge 1–2, both running along it in the same direction.
    expect(
      describeTopology([
        [0, 1, 2],
        [1, 2, 3],
      ]).inconsistentEdges,
    ).toBe(1);
    expect(
      describeTopology([
        [0, 1, 2],
        [2, 1, 3],
      ]).inconsistentEdges,
    ).toBe(0);
  });
});
