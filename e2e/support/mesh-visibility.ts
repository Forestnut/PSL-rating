/**
 * The "mesh test" proposed in `docs/design/landmark-visibility.md` §5.2 — as an experiment.
 *
 * Question it tries to answer for one image: of the vertices the detector returned, which face the
 * camera and have nothing in front of them? The only input is the regressed mesh itself (x, y in
 * image pixels, z in the same unit and growing away from the camera) and its fixed triangulation.
 *
 * NOT part of the product. Nothing under `src/` imports this file, and it decides nothing a user
 * sees. `e2e/visibility/mesh-visibility.exp.ts` compares its answers with the occlusion the renderer
 * knows; `docs/research/mesh-visibility-experiment.md` has the outcome. Pure functions, unit-tested on meshes
 * whose visibility is known exactly (`tests/mesh-visibility.test.ts`).
 */
export interface MeshVertex {
  x: number;
  y: number;
  /** Depth in the unit of x and y; smaller is nearer the camera. */
  z: number;
}

export type Triangle = readonly [number, number, number];

/**
 * MediaPipe publishes its triangulation as an edge list, three edges per triangle (a→b, b→c, c→a).
 * Throws when a triple does not close, because every later step relies on the winding.
 */
export const trianglesFromConnections = (connections: readonly { start: number; end: number }[]): Triangle[] => {
  if (connections.length % 3 !== 0) throw new Error(`${connections.length} connections do not group into triangles.`);
  const triangles: Triangle[] = [];
  for (let index = 0; index < connections.length; index += 3) {
    const [a, b, c] = [connections[index], connections[index + 1], connections[index + 2]];
    if (a.end !== b.start || b.end !== c.start || c.end !== a.start) {
      throw new Error(`Connections ${index}…${index + 2} do not form a closed triangle.`);
    }
    triangles.push([a.start, b.start, c.start]);
  }
  return triangles;
};

export interface Topology {
  triangles: number;
  vertices: number;
  /** Edges that belong to one triangle only: the rim of the mesh and of its holes. */
  boundaryEdges: number;
  /**
   * Edges two triangles run along in the same direction. Zero means the winding is consistent, which
   * is what lets one sign decide "faces the viewer" for every triangle.
   */
  inconsistentEdges: number;
}

export const describeTopology = (triangles: readonly Triangle[]): Topology => {
  const directed = new Map<string, number>();
  const vertices = new Set<number>();
  for (const [a, b, c] of triangles) {
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      directed.set(`${from}>${to}`, (directed.get(`${from}>${to}`) ?? 0) + 1);
    }
    vertices.add(a).add(b).add(c);
  }
  let boundaryEdges = 0;
  let inconsistentEdges = 0;
  for (const [key, count] of directed) {
    const [from, to] = key.split(">");
    if (count > 1) inconsistentEdges += count - 1;
    if (!directed.has(`${to}>${from}`)) boundaryEdges += 1;
  }
  return { triangles: triangles.length, vertices: vertices.size, boundaryEdges, inconsistentEdges };
};

export interface VertexMeasure {
  /** Triangles around the vertex that have an area. 0: the triangulation does not use this vertex. */
  triangles: number;
  /**
   * Cosine between the area-weighted normal of those triangles and the direction to the viewer:
   * 1 faces the camera, 0 is edge-on, below 0 faces away. `null` without triangles.
   */
  facing: number | null;
  /** The same cosine for the one triangle around the vertex that faces the viewer least. */
  leastFacing: number | null;
  /**
   * How far the vertex lies behind the nearest surface that covers it in the image, in the unit of
   * the input. 0 when no triangle (other than its own) lies in front of it.
   */
  depthBehind: number;
}

/**
 * +1 or −1: the sign under which a triangle of this triangulation, wound as published, faces the
 * viewer. It is a property of the triangulation and of the coordinate convention, so it is taken
 * once from a mesh where the answer is known — a frontal face — and then held fixed.
 */
export const frontSignOf = (vertices: readonly MeshVertex[], triangles: readonly Triangle[]): 1 | -1 => {
  let towardsViewer = 0;
  for (const [ia, ib, ic] of triangles) {
    const [a, b, c] = [vertices[ia], vertices[ib], vertices[ic]];
    if (!a || !b || !c) continue;
    // z component of (b − a) × (c − a); the viewer sits at −z.
    towardsViewer -= (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  }
  return towardsViewer >= 0 ? 1 : -1;
};

/**
 * Measures every vertex against every triangle. The design speaks of a coarse depth raster; with 478
 * vertices and 852 triangles the exact test — is the vertex inside the triangle's outline, and how
 * far behind its plane — costs nothing and has no resolution to argue about.
 */
export const measureVisibility = (
  vertices: readonly MeshVertex[],
  triangles: readonly Triangle[],
  frontSign: 1 | -1,
): VertexMeasure[] => {
  const count = vertices.length;
  const normalX = new Float64Array(count);
  const normalY = new Float64Array(count);
  const normalZ = new Float64Array(count);
  const around = new Int32Array(count);
  const least = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
  const depthBehind = new Float64Array(count);

  interface Flat {
    ia: number;
    ib: number;
    ic: number;
    a: MeshVertex;
    b: MeshVertex;
    c: MeshVertex;
    /** Twice the signed area of the triangle in the image. */
    area2: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }
  const flat: Flat[] = [];

  for (const [ia, ib, ic] of triangles) {
    const [a, b, c] = [vertices[ia], vertices[ib], vertices[ic]];
    if (!a || !b || !c) continue;
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 0)) continue;
    const cosine = (frontSign * -nz) / length;
    for (const index of [ia, ib, ic]) {
      normalX[index] += nx;
      normalY[index] += ny;
      normalZ[index] += nz;
      around[index] += 1;
      if (cosine < least[index]) least[index] = cosine;
    }
    // A triangle seen exactly edge-on covers no point of the image.
    if (nz !== 0) {
      flat.push({
        ia,
        ib,
        ic,
        a,
        b,
        c,
        area2: nz,
        minX: Math.min(a.x, b.x, c.x),
        maxX: Math.max(a.x, b.x, c.x),
        minY: Math.min(a.y, b.y, c.y),
        maxY: Math.max(a.y, b.y, c.y),
      });
    }
  }

  for (let index = 0; index < count; index += 1) {
    const p = vertices[index];
    if (!p) continue;
    let behind = 0;
    for (const t of flat) {
      if (t.ia === index || t.ib === index || t.ic === index) continue;
      if (p.x < t.minX || p.x > t.maxX || p.y < t.minY || p.y > t.maxY) continue;
      // Barycentric weights of p in the triangle's image; all of one sign as the area ⇒ inside.
      const wa = ((t.b.x - p.x) * (t.c.y - p.y) - (t.b.y - p.y) * (t.c.x - p.x)) / t.area2;
      const wb = ((t.c.x - p.x) * (t.a.y - p.y) - (t.c.y - p.y) * (t.a.x - p.x)) / t.area2;
      const wc = 1 - wa - wb;
      if (wa < 0 || wb < 0 || wc < 0) continue;
      const surface = wa * t.a.z + wb * t.b.z + wc * t.c.z;
      if (p.z - surface > behind) behind = p.z - surface;
    }
    depthBehind[index] = behind;
  }

  return Array.from({ length: count }, (_, index): VertexMeasure => {
    if (around[index] === 0) return { triangles: 0, facing: null, leastFacing: null, depthBehind: depthBehind[index] };
    const length = Math.hypot(normalX[index], normalY[index], normalZ[index]);
    return {
      triangles: around[index],
      facing: length > 0 ? (frontSign * -normalZ[index]) / length : 0,
      leastFacing: least[index],
      depthBehind: depthBehind[index],
    };
  });
};

/** Each field that is set is one reason to call a vertex hidden; any one of them is enough. */
export interface VisibilityRule {
  /** Hidden when the triangle around it that faces the viewer least has a cosine at or below this. */
  leastFacing?: number;
  /** Hidden when the vertex normal has a cosine at or below this. */
  facing?: number;
  /** Hidden when it lies more than this behind a covering surface (unit of the input). */
  depthBehind?: number;
}

/**
 * §5.2 as written: "a vertex faces the camera when the triangles around it do and no other triangle
 * lies in front of it" — every triangle, any depth. Fixed before the experiment was run.
 */
export const DESIGN_RULE: VisibilityRule = { leastFacing: 0, depthBehind: 0 };

export type MeshVerdict = "visible" | "hidden" | "not-judged";

export const classifyVertex = (measure: VertexMeasure, rule: VisibilityRule): MeshVerdict => {
  // The iris vertices are not part of the triangulation: there is no surface around them to ask.
  if (measure.triangles === 0 || measure.facing === null || measure.leastFacing === null) return "not-judged";
  if (rule.leastFacing !== undefined && measure.leastFacing <= rule.leastFacing) return "hidden";
  if (rule.facing !== undefined && measure.facing <= rule.facing) return "hidden";
  if (rule.depthBehind !== undefined && measure.depthBehind > rule.depthBehind) return "hidden";
  return "visible";
};

/** A landmark built from several vertices is visible only if each of them is; one hidden vertex hides it. */
export const combineVerdicts = (verdicts: readonly MeshVerdict[]): MeshVerdict => {
  if (verdicts.length === 0 || verdicts.includes("not-judged")) return "not-judged";
  return verdicts.includes("hidden") ? "hidden" : "visible";
};

// ------------------------------------------------------------------------------------ scoring

export type Truth = "visible" | "occluded" | "borderline";

export interface Confusion {
  /** Truly visible, called visible. */
  visibleCorrect: number;
  /** Truly visible, called hidden: the cost is a point withheld that could have been used. */
  falseOccluded: number;
  /** Truly occluded, called hidden. */
  occludedCorrect: number;
  /** Truly occluded, called visible: the cost is an invented point presented as seen. */
  falseVisible: number;
  /** Left out: the truth depends on where exactly the point sits on the surface. */
  borderline: number;
  /** Left out: the test has no answer (no triangles around the vertex). */
  notJudged: number;
}

export const emptyConfusion = (): Confusion => ({
  visibleCorrect: 0,
  falseOccluded: 0,
  occludedCorrect: 0,
  falseVisible: 0,
  borderline: 0,
  notJudged: 0,
});

export const tally = (confusion: Confusion, truth: Truth, verdict: MeshVerdict): Confusion => {
  if (verdict === "not-judged") confusion.notJudged += 1;
  else if (truth === "borderline") confusion.borderline += 1;
  else if (truth === "visible") confusion[verdict === "visible" ? "visibleCorrect" : "falseOccluded"] += 1;
  else confusion[verdict === "hidden" ? "occludedCorrect" : "falseVisible"] += 1;
  return confusion;
};

export const addConfusion = (into: Confusion, other: Confusion): Confusion => {
  for (const key of Object.keys(into) as (keyof Confusion)[]) into[key] += other[key];
  return into;
};

/** Share of truly occluded points called visible, and of truly visible points called hidden; `null` when the class is empty. */
export const rates = (confusion: Confusion): { falseVisible: number | null; falseOccluded: number | null } => {
  const occluded = confusion.occludedCorrect + confusion.falseVisible;
  const visible = confusion.visibleCorrect + confusion.falseOccluded;
  return {
    falseVisible: occluded > 0 ? confusion.falseVisible / occluded : null,
    falseOccluded: visible > 0 ? confusion.falseOccluded / visible : null,
  };
};
