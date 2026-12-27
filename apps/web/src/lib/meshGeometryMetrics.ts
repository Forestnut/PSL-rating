/**
 * Pure TypeScript 3D mesh geometry metrics helper.
 *
 * Computes scale-free bounding proportions (`W/H`, `D/W`, `D/H`) and an estimated
 * bilateral left-right mesh symmetry index purely from normalized vertex positions
 * using an O(N) spatial hash grid for fast mirror nearest-neighbor lookup.
 */
import type { LoadedMeshModel } from "@/components/results/meshModelLoader";

export interface MeshGeometryMetrics {
  /** Width / Height ratio (`sizeX / sizeY`) from raw bounding box. */
  whRatio: number | null;
  /** Depth / Width ratio (`sizeZ / sizeX`) from raw bounding box. */
  dwRatio: number | null;
  /** Depth / Height ratio (`sizeZ / sizeY`) from raw bounding box. */
  dhRatio: number | null;
  /** Estimated bilateral L-R symmetry score (`0..100`, 1 decimal place). */
  symmetryIndex: number | null;
  /** Mean distance between mirrored vertex and nearest mesh vertex as % of diagonal. */
  meanMirrorDeviationPct: number | null;
  /** Estimated symmetry plane X coordinate in normalized model space. */
  symmetryPlaneX: number;
  /** Number of sampled vertices evaluated for the symmetry index. */
  evaluatedVertices: number;
}

const MAX_SYMMETRY_SAMPLES = 2000;
const CELL_SIZE = 0.08;
const SYMMETRY_EXP_DECAY = 9.5;

function safeRatio(num: number, den: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 1e-6) return null;
  const r = num / den;
  return Number.isFinite(r) ? Math.round(r * 1000) / 1000 : null;
}

function cellCoord(val: number): number {
  return Math.floor(val / CELL_SIZE);
}

function cellKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

function estimateMedianX(positions: Float32Array, vertexCount: number): number {
  const xs: number[] = [];
  const step = Math.max(1, Math.floor(vertexCount / 2048));
  for (let i = 0; i < vertexCount; i += step) {
    const x = positions[i * 3]!;
    if (Number.isFinite(x)) xs.push(x);
  }
  if (xs.length === 0) return 0;
  xs.sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) * 0.5;
}

/**
 * Computes pure-geometry proportions and estimated L-R symmetry index for a loaded mesh.
 * Never fabricates anatomical landmarks; returns `null` for degenerate dimensions.
 */
export function computeMeshGeometryMetrics(model: LoadedMeshModel): MeshGeometryMetrics {
  const [sizeX, sizeY, sizeZ] = model.bounds.size;
  const whRatio = safeRatio(sizeX, sizeY);
  const dwRatio = safeRatio(sizeZ, sizeX);
  const dhRatio = safeRatio(sizeZ, sizeY);

  const count = model.vertexCount;
  const positions = model.positions;

  if (count < 2 || positions.length < count * 3 || model.bounds.diagonal <= 1e-6) {
    return {
      whRatio,
      dwRatio,
      dhRatio,
      symmetryIndex: null,
      meanMirrorDeviationPct: null,
      symmetryPlaneX: 0,
      evaluatedVertices: 0,
    };
  }

  // Normalized bounding diagonal (computed in normalized model space so score is strictly scale-invariant).
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const x = positions[i * 3]!;
    const y = positions[i * 3 + 1]!;
    const z = positions[i * 3 + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const normDiag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  if (!Number.isFinite(normDiag) || normDiag <= 1e-6) {
    return {
      whRatio,
      dwRatio,
      dhRatio,
      symmetryIndex: null,
      meanMirrorDeviationPct: null,
      symmetryPlaneX: 0,
      evaluatedVertices: 0,
    };
  }

  const xSym = estimateMedianX(positions, count);
  const useGrid = count >= 200;
  const grid = new Map<string, number[]>();

  if (useGrid) {
    for (let i = 0; i < count; i += 1) {
      const x = positions[i * 3]!;
      const y = positions[i * 3 + 1]!;
      const z = positions[i * 3 + 2]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      const key = cellKey(cellCoord(x), cellCoord(y), cellCoord(z));
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(i);
    }
  }

  const sampleStep = Math.max(1, Math.floor(count / MAX_SYMMETRY_SAMPLES));
  let totalDist = 0;
  let evaluated = 0;

  const nearestDist = (mx: number, my: number, mz: number): number => {
    if (useGrid) {
      const baseX = cellCoord(mx);
      const baseY = cellCoord(my);
      const baseZ = cellCoord(mz);
      let bestSq = Infinity;
      let foundInRadius = false;

      for (let radius = 0; radius <= 3; radius += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          for (let dy = -radius; dy <= radius; dy += 1) {
            for (let dz = -radius; dz <= radius; dz += 1) {
              if (radius > 0 && Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < radius) continue;
              const bucket = grid.get(cellKey(baseX + dx, baseY + dy, baseZ + dz));
              if (!bucket) continue;
              for (const j of bucket) {
                const vx = positions[j * 3]!;
                const vy = positions[j * 3 + 1]!;
                const vz = positions[j * 3 + 2]!;
                const ddx = vx - mx;
                const ddy = vy - my;
                const ddz = vz - mz;
                const sq = ddx * ddx + ddy * ddy + ddz * ddz;
                if (sq < bestSq) bestSq = sq;
              }
            }
          }
        }
        // Once we found a point strictly closer than the next outer shell boundary, stop expanding.
        if (bestSq < (radius + 1) * (radius + 1) * CELL_SIZE * CELL_SIZE) {
          foundInRadius = true;
          break;
        }
      }

      if (foundInRadius && Number.isFinite(bestSq)) {
        return Math.sqrt(bestSq);
      }
    }

    // Exact linear fallback for tiny meshes or isolated outlier reflections.
    let bestSq = Infinity;
    for (let j = 0; j < count; j += 1) {
      const vx = positions[j * 3]!;
      const vy = positions[j * 3 + 1]!;
      const vz = positions[j * 3 + 2]!;
      if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) continue;
      const ddx = vx - mx;
      const ddy = vy - my;
      const ddz = vz - mz;
      const sq = ddx * ddx + ddy * ddy + ddz * ddz;
      if (sq < bestSq) bestSq = sq;
    }
    return Number.isFinite(bestSq) ? Math.sqrt(bestSq) : 0;
  };

  for (let i = 0; i < count; i += sampleStep) {
    const x = positions[i * 3]!;
    const y = positions[i * 3 + 1]!;
    const z = positions[i * 3 + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const mirroredX = 2 * xSym - x;
    totalDist += nearestDist(mirroredX, y, z);
    evaluated += 1;
  }

  if (evaluated === 0) {
    return {
      whRatio,
      dwRatio,
      dhRatio,
      symmetryIndex: null,
      meanMirrorDeviationPct: null,
      symmetryPlaneX: 0,
      evaluatedVertices: 0,
    };
  }

  const meanRatio = totalDist / evaluated / normDiag;
  const symmetryIndex =
    Math.round(Math.max(0, Math.min(100, 100 * Math.exp(-meanRatio * SYMMETRY_EXP_DECAY))) * 10) / 10;
  const meanMirrorDeviationPct = Math.round(meanRatio * 10000) / 100;

  return {
    whRatio,
    dwRatio,
    dhRatio,
    symmetryIndex,
    meanMirrorDeviationPct,
    symmetryPlaneX: Math.round(xSym * 10000) / 10000,
    evaluatedVertices: evaluated,
  };
}
