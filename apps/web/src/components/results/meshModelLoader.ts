/**
 * Pure TypeScript geometry loader for `.ply` (ASCII & binary_little_endian) and binary `.glb` (glTF 2.0).
 *
 * Zero external dependencies: produces GPU-ready typed arrays (`positions`, `normals`, optional `colors`,
 * optional `uvs`, and triangle `indices`) centered at the origin and normalized to a unit bounding radius.
 */

export type MeshModelFormat = "ply" | "glb";

export interface MeshBoundingBox {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  size: readonly [number, number, number];
  center: readonly [number, number, number];
  maxExtent: number;
  diagonal: number;
}

export interface LoadedMeshModel {
  format: MeshModelFormat;
  /** Interleaved XYZ positions centered at origin and scaled to unit radius. */
  positions: Float32Array;
  /** Smooth unit-length vertex normals (computed from triangles if absent in source). */
  normals: Float32Array;
  /** Optional RGB vertex colors in [0, 1] (3 floats per vertex). */
  colors: Float32Array | null;
  /** Optional UV coordinates in [0, 1] (2 floats per vertex). */
  uvs: Float32Array | null;
  /** Triangle indices (empty when source is a pure point cloud). */
  indices: Uint32Array;
  /** Raw unnormalized bounding box computed from source vertex coordinates. */
  bounds: MeshBoundingBox;
  /** Original vertex count before any normalization. */
  vertexCount: number;
  /** Original triangle count. */
  triangleCount: number;
}

const MAX_MESH_VERTICES = 5_000_000;
const MAX_MESH_FACES = 10_000_000;
const MAX_FACE_VERTS = 1024;

const PLY_TYPE_SIZE: Record<string, number> = {
  char: 1,
  int8: 1,
  uchar: 1,
  uint8: 1,
  short: 2,
  int16: 2,
  ushort: 2,
  uint16: 2,
  int: 4,
  int32: 4,
  uint: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

function readPlyScalarChecked(view: DataView, offset: number, type: string, littleEndian: boolean): number {
  const size = PLY_TYPE_SIZE[type];
  if (size === undefined) {
    throw new Error(`Unsupported PLY property type: ${type}`);
  }
  if (offset < 0 || offset + size > view.byteLength) {
    throw new Error("Corrupted or truncated PLY binary payload.");
  }
  switch (type) {
    case "char":
    case "int8":
      return view.getInt8(offset);
    case "uchar":
    case "uint8":
      return view.getUint8(offset);
    case "short":
    case "int16":
      return view.getInt16(offset, littleEndian);
    case "ushort":
    case "uint16":
      return view.getUint16(offset, littleEndian);
    case "int":
    case "int32":
      return view.getInt32(offset, littleEndian);
    case "uint":
    case "uint32":
      return view.getUint32(offset, littleEndian);
    case "double":
    case "float64":
      return view.getFloat64(offset, littleEndian);
    case "float":
    case "float32":
      return view.getFloat32(offset, littleEndian);
    default:
      throw new Error(`Unsupported PLY property type: ${type}`);
  }
}

interface PlyProperty {
  name: string;
  type: string;
  isList: boolean;
  countType?: string;
}

interface PlyElement {
  name: string;
  count: number;
  properties: PlyProperty[];
}

function findHeaderEnd(bytes: Uint8Array): number {
  const decoder = new TextDecoder("ascii");
  const probeLen = Math.min(bytes.length, 64 * 1024);
  const text = decoder.decode(bytes.subarray(0, probeLen));
  const match = /(?:^|\r?\n)end_header(?:\r?\n|$)/.exec(text);
  if (!match) throw new Error("Invalid PLY file: missing end_header.");
  return match.index + match[0].length;
}

function computeBoundsAndNormalize(positions: Float32Array): {
  positions: Float32Array;
  bounds: MeshBoundingBox;
} {
  const count = Math.floor(positions.length / 3);
  if (count === 0) {
    throw new Error("Mesh does not contain any vertices.");
  }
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
  if (!Number.isFinite(minX)) {
    throw new Error("Mesh contains no finite vertex coordinates.");
  }
  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const maxExtent = Math.max(sizeX, sizeY, sizeZ);
  const diagonal = Math.hypot(sizeX, sizeY, sizeZ);
  const scale = 2.0 / Math.max(maxExtent, 1e-6);
  const out = new Float32Array(positions.length);
  for (let i = 0; i < count; i += 1) {
    out[i * 3] = (positions[i * 3]! - cx) * scale;
    out[i * 3 + 1] = (positions[i * 3 + 1]! - cy) * scale;
    out[i * 3 + 2] = (positions[i * 3 + 2]! - cz) * scale;
  }
  return {
    positions: out,
    bounds: {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      size: [sizeX, sizeY, sizeZ],
      center: [cx, cy, cz],
      maxExtent,
      diagonal,
    },
  };
}

export function computeVertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3;
    const b = indices[i + 1]! * 3;
    const c = indices[i + 2]! * 3;
    const ax = positions[a]!;
    const ay = positions[a + 1]!;
    const az = positions[a + 2]!;
    const abx = positions[b]! - ax;
    const aby = positions[b + 1]! - ay;
    const abz = positions[b + 2]! - az;
    const acx = positions[c]! - ax;
    const acy = positions[c + 1]! - ay;
    const acz = positions[c + 2]! - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    normals[a] = normals[a]! + nx;
    normals[a + 1] = normals[a + 1]! + ny;
    normals[a + 2] = normals[a + 2]! + nz;
    normals[b] = normals[b]! + nx;
    normals[b + 1] = normals[b + 1]! + ny;
    normals[b + 2] = normals[b + 2]! + nz;
    normals[c] = normals[c]! + nx;
    normals[c + 1] = normals[c + 1]! + ny;
    normals[c + 2] = normals[c + 2]! + nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const nx = normals[i]!;
    const ny = normals[i + 1]!;
    const nz = normals[i + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      normals[i] = nx / len;
      normals[i + 1] = ny / len;
      normals[i + 2] = nz / len;
    } else {
      normals[i] = 0;
      normals[i + 1] = 0;
      normals[i + 2] = 1;
    }
  }
  return normals;
}

export function parsePly(buffer: ArrayBuffer): LoadedMeshModel {
  if (buffer.byteLength === 0) {
    throw new Error("Invalid PLY file: file is empty (0 bytes).");
  }
  const bytes = new Uint8Array(buffer);
  const headerEnd = findHeaderEnd(bytes);
  const headerText = new TextDecoder("ascii").decode(bytes.subarray(0, headerEnd));
  const lines = headerText.split(/\r?\n/);

  if (lines[0]?.trim() !== "ply") {
    throw new Error("Invalid PLY header: file does not start with 'ply'.");
  }

  let format: "ascii" | "binary_little_endian" | "binary_big_endian" | null = null;
  const elements: PlyElement[] = [];
  let current: PlyElement | null = null;

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("comment ") || line.startsWith("obj_info ")) continue;
    if (line === "end_header") break;
    const parts = line.split(/\s+/);
    if (parts[0] === "format") {
      if (parts[1] === "ascii" || parts[1] === "binary_little_endian" || parts[1] === "binary_big_endian") {
        format = parts[1];
      } else {
        throw new Error(`Unsupported PLY format: ${parts[1] ?? "unknown"}`);
      }
    } else if (parts[0] === "element" && parts[1] && parts[2]) {
      const count = Number.parseInt(parts[2], 10);
      if (!Number.isInteger(count) || count < 0 || !/^\d+$/.test(parts[2])) {
        throw new Error(`Invalid PLY element count for '${parts[1]}': ${parts[2]}`);
      }
      if (parts[1] === "vertex" && count > MAX_MESH_VERTICES) {
        throw new Error(`PLY vertex count exceeds supported limit (${MAX_MESH_VERTICES.toLocaleString()}).`);
      }
      if (parts[1] === "face" && count > MAX_MESH_FACES) {
        throw new Error(`PLY face count exceeds supported limit (${MAX_MESH_FACES.toLocaleString()}).`);
      }
      current = { name: parts[1], count, properties: [] };
      elements.push(current);
    } else if (parts[0] === "property" && current) {
      if (parts[1] === "list" && parts[2] && parts[3] && parts[4]) {
        current.properties.push({ name: parts[4], type: parts[3], isList: true, countType: parts[2] });
      } else if (parts[1] && parts[2]) {
        current.properties.push({ name: parts[2], type: parts[1], isList: false });
      }
    }
  }

  if (!format) throw new Error("Invalid PLY header: missing format declaration.");

  const vertexEl = elements.find((el) => el.name === "vertex");
  if (!vertexEl || vertexEl.count <= 0) {
    throw new Error("PLY file does not contain any vertices.");
  }

  const vProps = vertexEl.properties;
  const propIdx = (names: readonly string[]) => vProps.findIndex((p) => names.includes(p.name.toLowerCase()));
  const ix = propIdx(["x"]);
  const iy = propIdx(["y"]);
  const iz = propIdx(["z"]);
  if (ix === -1 || iy === -1 || iz === -1) {
    throw new Error("PLY vertex element is missing x/y/z coordinates.");
  }
  const inx = propIdx(["nx"]);
  const iny = propIdx(["ny"]);
  const inz = propIdx(["nz"]);
  const ir = propIdx(["red", "r"]);
  const ig = propIdx(["green", "g"]);
  const ib = propIdx(["blue", "b"]);
  const iu = propIdx(["s", "u", "texture_u"]);
  const iv = propIdx(["t", "v", "texture_v"]);

  const hasNormals = inx !== -1 && iny !== -1 && inz !== -1;
  const hasColors = ir !== -1 && ig !== -1 && ib !== -1;
  const hasUvs = iu !== -1 && iv !== -1;

  const colorIsByte = hasColors && ["uchar", "uint8"].includes(vProps[ir]!.type);

  const positions = new Float32Array(vertexEl.count * 3);
  const rawNormals = hasNormals ? new Float32Array(vertexEl.count * 3) : null;
  const colors = hasColors ? new Float32Array(vertexEl.count * 3) : null;
  const uvs = hasUvs ? new Float32Array(vertexEl.count * 2) : null;
  const faceIndices: number[] = [];

  const isValidVertexIndex = (idx: number) => Number.isInteger(idx) && idx >= 0 && idx < vertexEl.count;

  if (format === "ascii") {
    const body = new TextDecoder("ascii").decode(bytes.subarray(headerEnd));
    const bodyLines = body.split(/\r?\n/);
    let cursor = 0;
    const minCoordCol = Math.max(ix, iy, iz);

    for (const el of elements) {
      if (el.name === "vertex") {
        for (let i = 0; i < el.count; i += 1) {
          while (cursor < bodyLines.length && !bodyLines[cursor]!.trim()) cursor += 1;
          if (cursor >= bodyLines.length) {
            throw new Error("Truncated PLY file: unexpected end of vertex data.");
          }
          const cols = bodyLines[cursor]!.trim().split(/\s+/);
          cursor += 1;
          if (cols.length <= minCoordCol) {
            throw new Error(`Truncated PLY file: vertex row ${i} is missing coordinates.`);
          }
          const vx = Number.parseFloat(cols[ix] ?? "");
          const vy = Number.parseFloat(cols[iy] ?? "");
          const vz = Number.parseFloat(cols[iz] ?? "");
          if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) {
            throw new Error(`Corrupted PLY file: vertex row ${i} contains non-finite coordinates.`);
          }
          positions[i * 3] = vx;
          positions[i * 3 + 1] = vy;
          positions[i * 3 + 2] = vz;
          if (rawNormals) {
            rawNormals[i * 3] = Number.parseFloat(cols[inx] ?? "0") || 0;
            rawNormals[i * 3 + 1] = Number.parseFloat(cols[iny] ?? "0") || 0;
            rawNormals[i * 3 + 2] = Number.parseFloat(cols[inz] ?? "1") || 0;
          }
          if (colors) {
            const div = colorIsByte ? 255 : 1;
            const r = Number.parseFloat(cols[ir] ?? "0");
            const g = Number.parseFloat(cols[ig] ?? "0");
            const b = Number.parseFloat(cols[ib] ?? "0");
            colors[i * 3] = Math.min(1, Math.max(0, (Number.isFinite(r) ? r : 0) / div));
            colors[i * 3 + 1] = Math.min(1, Math.max(0, (Number.isFinite(g) ? g : 0) / div));
            colors[i * 3 + 2] = Math.min(1, Math.max(0, (Number.isFinite(b) ? b : 0) / div));
          }
          if (uvs) {
            uvs[i * 2] = Number.parseFloat(cols[iu] ?? "0") || 0;
            uvs[i * 2 + 1] = Number.parseFloat(cols[iv] ?? "0") || 0;
          }
        }
      } else if (el.name === "face") {
        for (let i = 0; i < el.count; i += 1) {
          while (cursor < bodyLines.length && !bodyLines[cursor]!.trim()) cursor += 1;
          if (cursor >= bodyLines.length) break;
          const cols = bodyLines[cursor]!.trim().split(/\s+/);
          cursor += 1;
          const n = Number.parseInt(cols[0] ?? "0", 10);
          if (n >= 3 && n <= MAX_FACE_VERTS && cols.length >= n + 1) {
            const v0 = Number.parseInt(cols[1] ?? "-1", 10);
            for (let k = 2; k < n; k += 1) {
              const v1 = Number.parseInt(cols[k] ?? "-1", 10);
              const v2 = Number.parseInt(cols[k + 1] ?? "-1", 10);
              if (isValidVertexIndex(v0) && isValidVertexIndex(v1) && isValidVertexIndex(v2)) {
                faceIndices.push(v0, v1, v2);
              }
            }
          }
        }
      } else {
        for (let i = 0; i < el.count; i += 1) {
          while (cursor < bodyLines.length && !bodyLines[cursor]!.trim()) cursor += 1;
          if (cursor >= bodyLines.length) break;
          cursor += 1;
        }
      }
    }
  } else {
    const littleEndian = format === "binary_little_endian";
    const view = new DataView(buffer, headerEnd);
    let offset = 0;

    for (const el of elements) {
      if (el.name === "vertex") {
        for (let i = 0; i < el.count; i += 1) {
          for (let p = 0; p < el.properties.length; p += 1) {
            const prop = el.properties[p]!;
            if (prop.isList) {
              const countType = prop.countType ?? "uchar";
              const countSize = PLY_TYPE_SIZE[countType];
              const elemSize = PLY_TYPE_SIZE[prop.type];
              if (countSize === undefined || elemSize === undefined) {
                throw new Error(`Unsupported PLY property type: ${prop.type}`);
              }
              const count = readPlyScalarChecked(view, offset, countType, littleEndian);
              if (!Number.isInteger(count) || count < 0 || count > MAX_FACE_VERTS) {
                throw new Error("Corrupted or truncated PLY binary payload.");
              }
              offset += countSize;
              const listBytes = count * elemSize;
              if (offset + listBytes > view.byteLength) {
                throw new Error("Corrupted or truncated PLY binary payload.");
              }
              offset += listBytes;
              continue;
            }
            const val = readPlyScalarChecked(view, offset, prop.type, littleEndian);
            offset += PLY_TYPE_SIZE[prop.type]!;
            if (p === ix) positions[i * 3] = val;
            else if (p === iy) positions[i * 3 + 1] = val;
            else if (p === iz) positions[i * 3 + 2] = val;
            else if (rawNormals && p === inx) rawNormals[i * 3] = val;
            else if (rawNormals && p === iny) rawNormals[i * 3 + 1] = val;
            else if (rawNormals && p === inz) rawNormals[i * 3 + 2] = val;
            else if (colors && p === ir) colors[i * 3] = Math.min(1, Math.max(0, colorIsByte ? val / 255 : val));
            else if (colors && p === ig) colors[i * 3 + 1] = Math.min(1, Math.max(0, colorIsByte ? val / 255 : val));
            else if (colors && p === ib) colors[i * 3 + 2] = Math.min(1, Math.max(0, colorIsByte ? val / 255 : val));
            else if (uvs && p === iu) uvs[i * 2] = val;
            else if (uvs && p === iv) uvs[i * 2 + 1] = val;
          }
        }
      } else if (el.name === "face") {
        for (let i = 0; i < el.count; i += 1) {
          for (const prop of el.properties) {
            if (prop.isList) {
              const countType = prop.countType ?? "uchar";
              const countSize = PLY_TYPE_SIZE[countType];
              const elemSize = PLY_TYPE_SIZE[prop.type];
              if (countSize === undefined || elemSize === undefined) {
                throw new Error(`Unsupported PLY face property type: ${prop.type}`);
              }
              const count = readPlyScalarChecked(view, offset, countType, littleEndian);
              if (!Number.isInteger(count) || count < 0 || count > MAX_FACE_VERTS) {
                throw new Error("Corrupted PLY face vertex count.");
              }
              offset += countSize;
              const listBytes = count * elemSize;
              if (offset + listBytes > view.byteLength) {
                throw new Error("Corrupted or truncated PLY binary payload.");
              }
              if (count >= 3 && (prop.name === "vertex_indices" || prop.name === "vertex_index")) {
                const v0 = readPlyScalarChecked(view, offset, prop.type, littleEndian);
                for (let k = 2; k < count; k += 1) {
                  const v1 = readPlyScalarChecked(view, offset + (k - 1) * elemSize, prop.type, littleEndian);
                  const v2 = readPlyScalarChecked(view, offset + k * elemSize, prop.type, littleEndian);
                  if (isValidVertexIndex(v0) && isValidVertexIndex(v1) && isValidVertexIndex(v2)) {
                    faceIndices.push(v0, v1, v2);
                  }
                }
              }
              offset += listBytes;
            } else {
              const elemSize = PLY_TYPE_SIZE[prop.type];
              if (elemSize === undefined || offset + elemSize > view.byteLength) {
                throw new Error("Corrupted or truncated PLY binary payload.");
              }
              offset += elemSize;
            }
          }
        }
      } else {
        for (let i = 0; i < el.count; i += 1) {
          for (const prop of el.properties) {
            if (prop.isList) {
              const countType = prop.countType ?? "uchar";
              const countSize = PLY_TYPE_SIZE[countType];
              const elemSize = PLY_TYPE_SIZE[prop.type];
              if (countSize === undefined || elemSize === undefined) {
                throw new Error(`Unsupported PLY property type: ${prop.type}`);
              }
              const count = readPlyScalarChecked(view, offset, countType, littleEndian);
              if (!Number.isInteger(count) || count < 0 || count > MAX_FACE_VERTS) {
                throw new Error("Corrupted or truncated PLY binary payload.");
              }
              offset += countSize;
              const listBytes = count * elemSize;
              if (offset + listBytes > view.byteLength) {
                throw new Error("Corrupted or truncated PLY binary payload.");
              }
              offset += listBytes;
            } else {
              const elemSize = PLY_TYPE_SIZE[prop.type];
              if (elemSize === undefined || offset + elemSize > view.byteLength) {
                throw new Error("Corrupted or truncated PLY binary payload.");
              }
              offset += elemSize;
            }
          }
        }
      }
    }
  }

  const { positions: normalized, bounds } = computeBoundsAndNormalize(positions);
  const indices = new Uint32Array(faceIndices);
  const normals = rawNormals ?? computeVertexNormals(normalized, indices);

  return {
    format: "ply",
    positions: normalized,
    normals,
    colors,
    uvs,
    indices,
    bounds,
    vertexCount: vertexEl.count,
    triangleCount: Math.floor(indices.length / 3),
  };
}

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: "SCALAR" | "VEC2" | "VEC3" | "VEC4";
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GltfPrimitive {
  attributes?: Record<string, number>;
  indices?: number;
}

interface GltfJson {
  meshes?: { primitives?: GltfPrimitive[] }[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
}

const GLTF_COMPONENTS: Record<GltfAccessor["type"], number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
};

function readGltfFloatArray(
  json: GltfJson,
  bin: ArrayBuffer,
  accessorIndex: number,
  targetComponents: number,
): Float32Array {
  const accessor = json.accessors?.[accessorIndex];
  if (!accessor || accessor.bufferView === undefined) {
    throw new Error("Invalid GLB accessor.");
  }
  const bv = json.bufferViews?.[accessor.bufferView];
  if (!bv) throw new Error("Invalid GLB bufferView.");
  const compCount = GLTF_COMPONENTS[accessor.type];
  if (!compCount) throw new Error(`Unsupported GLB accessor type: ${String(accessor.type)}`);
  if (!Number.isInteger(accessor.count) || accessor.count < 0 || accessor.count > MAX_MESH_VERTICES * 3) {
    throw new Error("GLB accessor count exceeds supported limit.");
  }
  const bvOffset = bv.byteOffset ?? 0;
  const accOffset = accessor.byteOffset ?? 0;
  if (bvOffset < 0 || accOffset < 0) {
    throw new Error("Invalid negative GLB buffer offset.");
  }
  const baseOffset = bvOffset + accOffset;
  const compSize =
    accessor.componentType === 5126 ? 4 : accessor.componentType === 5123 ? 2 : accessor.componentType === 5121 ? 1 : 0;
  if (compSize === 0) {
    throw new Error(`Unsupported GLB componentType: ${accessor.componentType}`);
  }
  const stride = bv.byteStride ?? compCount * compSize;
  if (stride < compCount * compSize) {
    throw new Error("Invalid GLB bufferView byteStride.");
  }
  if (accessor.count > 0) {
    const requiredEnd = baseOffset + (accessor.count - 1) * stride + compCount * compSize;
    if (requiredEnd > bin.byteLength) {
      throw new Error("Corrupted or truncated GLB binary buffer.");
    }
  }
  const view = new DataView(bin);
  const out = new Float32Array(accessor.count * targetComponents);

  for (let i = 0; i < accessor.count; i += 1) {
    for (let c = 0; c < Math.min(compCount, targetComponents); c += 1) {
      const off = baseOffset + i * stride + c * compSize;
      if (accessor.componentType === 5126) {
        out[i * targetComponents + c] = view.getFloat32(off, true);
      } else if (accessor.componentType === 5123) {
        out[i * targetComponents + c] = view.getUint16(off, true) / 65535;
      } else {
        out[i * targetComponents + c] = view.getUint8(off) / 255;
      }
    }
  }
  return out;
}

function readGltfIndices(json: GltfJson, bin: ArrayBuffer, accessorIndex: number, vertexCount: number): Uint32Array {
  const accessor = json.accessors?.[accessorIndex];
  if (!accessor || accessor.bufferView === undefined) return new Uint32Array(0);
  const bv = json.bufferViews?.[accessor.bufferView];
  if (!bv) return new Uint32Array(0);
  if (!Number.isInteger(accessor.count) || accessor.count < 0 || accessor.count > MAX_MESH_FACES * 3) {
    throw new Error("GLB index count exceeds supported limit.");
  }
  const bvOffset = bv.byteOffset ?? 0;
  const accOffset = accessor.byteOffset ?? 0;
  if (bvOffset < 0 || accOffset < 0) {
    throw new Error("Invalid negative GLB index offset.");
  }
  const baseOffset = bvOffset + accOffset;
  const compSize =
    accessor.componentType === 5125 ? 4 : accessor.componentType === 5123 ? 2 : accessor.componentType === 5121 ? 1 : 0;
  if (compSize === 0) {
    throw new Error(`Unsupported GLB index componentType: ${accessor.componentType}`);
  }
  if (baseOffset + accessor.count * compSize > bin.byteLength) {
    throw new Error("Corrupted or truncated GLB index buffer.");
  }
  const view = new DataView(bin);
  const triIndices: number[] = [];
  const usableCount = Math.floor(accessor.count / 3) * 3;
  for (let i = 0; i < usableCount; i += 3) {
    const readAt = (idx: number) => {
      if (accessor.componentType === 5125) return view.getUint32(baseOffset + idx * 4, true);
      if (accessor.componentType === 5123) return view.getUint16(baseOffset + idx * 2, true);
      return view.getUint8(baseOffset + idx);
    };
    const a = readAt(i);
    const b = readAt(i + 1);
    const c = readAt(i + 2);
    if (a < vertexCount && b < vertexCount && c < vertexCount) {
      triIndices.push(a, b, c);
    }
  }
  return new Uint32Array(triIndices);
}

export function parseGlb(buffer: ArrayBuffer): LoadedMeshModel {
  if (buffer.byteLength === 0) throw new Error("Invalid GLB file: file is empty (0 bytes).");
  if (buffer.byteLength < 12) throw new Error("Invalid GLB file: too short.");
  const header = new DataView(buffer, 0, 12);
  const magic = header.getUint32(0, true);
  if (magic !== 0x46546c67) throw new Error("Invalid GLB header magic.");
  const version = header.getUint32(4, true);
  if (version !== 2) throw new Error(`Unsupported GLB version: ${version}`);

  let offset = 12;
  let json: GltfJson | null = null;
  let bin: ArrayBuffer | null = null;

  while (offset + 8 <= buffer.byteLength) {
    const chunkView = new DataView(buffer, offset, 8);
    const chunkLength = chunkView.getUint32(0, true);
    const chunkType = chunkView.getUint32(4, true);
    offset += 8;
    if (chunkLength < 0 || offset + chunkLength > buffer.byteLength) {
      throw new Error("Truncated GLB chunk.");
    }
    const chunkData = buffer.slice(offset, offset + chunkLength);
    if (chunkType === 0x4e4f534a) {
      try {
        json = JSON.parse(new TextDecoder("utf-8").decode(chunkData)) as GltfJson;
      } catch {
        throw new Error("Invalid GLB JSON chunk.");
      }
    } else if (chunkType === 0x004e4942) {
      bin = chunkData;
    }
    offset += chunkLength;
  }

  if (!json || !bin) throw new Error("Invalid GLB file: missing JSON or BIN chunk.");
  const primitive = json.meshes?.[0]?.primitives?.[0];
  const posIdx = primitive?.attributes?.POSITION;
  if (!primitive || posIdx === undefined) {
    throw new Error("GLB mesh does not contain POSITION attributes.");
  }

  const rawPos = readGltfFloatArray(json, bin, posIdx, 3);
  const vertexCount = Math.floor(rawPos.length / 3);
  if (vertexCount === 0) {
    throw new Error("GLB mesh does not contain any vertices.");
  }
  const { positions, bounds } = computeBoundsAndNormalize(rawPos);
  const indices =
    primitive.indices !== undefined ? readGltfIndices(json, bin, primitive.indices, vertexCount) : new Uint32Array(0);
  const normals =
    primitive.attributes?.NORMAL !== undefined
      ? readGltfFloatArray(json, bin, primitive.attributes.NORMAL, 3)
      : computeVertexNormals(positions, indices);
  const colors =
    primitive.attributes?.COLOR_0 !== undefined ? readGltfFloatArray(json, bin, primitive.attributes.COLOR_0, 3) : null;
  const uvs =
    primitive.attributes?.TEXCOORD_0 !== undefined
      ? readGltfFloatArray(json, bin, primitive.attributes.TEXCOORD_0, 2)
      : null;

  return {
    format: "glb",
    positions,
    normals,
    colors,
    uvs,
    indices,
    bounds,
    vertexCount,
    triangleCount: Math.floor(indices.length / 3),
  };
}

export function detectMeshFormat(buffer: ArrayBuffer, hint?: MeshModelFormat): MeshModelFormat {
  if (hint) return hint;
  if (buffer.byteLength >= 4) {
    const magic = new DataView(buffer, 0, 4).getUint32(0, true);
    if (magic === 0x46546c67) return "glb";
  }
  return "ply";
}

export function parseMeshModel(buffer: ArrayBuffer, format?: MeshModelFormat): LoadedMeshModel {
  const detected = detectMeshFormat(buffer, format);
  return detected === "glb" ? parseGlb(buffer) : parsePly(buffer);
}
