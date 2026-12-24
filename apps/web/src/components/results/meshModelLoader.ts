/**
 * Pure TypeScript geometry loader for `.ply` (ASCII & binary_little_endian) and binary `.glb` (glTF 2.0).
 *
 * Zero external dependencies: produces GPU-ready typed arrays (`positions`, `normals`, optional `colors`,
 * optional `uvs`, and triangle `indices`) centered at the origin and normalized to a unit bounding radius.
 */

export type MeshModelFormat = "ply" | "glb";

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
  /** Original vertex count before any normalization. */
  vertexCount: number;
  /** Original triangle count. */
  triangleCount: number;
}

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

function readPlyScalar(view: DataView, offset: number, type: string, littleEndian: boolean): number {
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
    default:
      return view.getFloat32(offset, littleEndian);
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
  const idx = text.indexOf("end_header");
  if (idx === -1) throw new Error("Invalid PLY file: missing end_header.");
  const lf = text.indexOf("\n", idx);
  if (lf === -1) return idx + "end_header".length;
  return lf + 1;
}

function normalizePositions(positions: Float32Array): Float32Array {
  const count = Math.floor(positions.length / 3);
  if (count === 0) return positions;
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
  if (!Number.isFinite(minX)) return positions;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
  const scale = 2.0 / extent;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < count; i += 1) {
    out[i * 3] = (positions[i * 3]! - cx) * scale;
    out[i * 3 + 1] = (positions[i * 3 + 1]! - cy) * scale;
    out[i * 3 + 2] = (positions[i * 3 + 2]! - cz) * scale;
  }
  return out;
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
      current = { name: parts[1], count: Number.parseInt(parts[2], 10), properties: [] };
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

  if (format === "ascii") {
    const body = new TextDecoder("ascii").decode(bytes.subarray(headerEnd));
    const bodyLines = body.split(/\r?\n/);
    let cursor = 0;

    for (const el of elements) {
      if (el.name === "vertex") {
        for (let i = 0; i < el.count; i += 1) {
          while (cursor < bodyLines.length && !bodyLines[cursor]!.trim()) cursor += 1;
          const cols = (bodyLines[cursor] ?? "").trim().split(/\s+/);
          cursor += 1;
          positions[i * 3] = Number.parseFloat(cols[ix] ?? "0");
          positions[i * 3 + 1] = Number.parseFloat(cols[iy] ?? "0");
          positions[i * 3 + 2] = Number.parseFloat(cols[iz] ?? "0");
          if (rawNormals) {
            rawNormals[i * 3] = Number.parseFloat(cols[inx] ?? "0");
            rawNormals[i * 3 + 1] = Number.parseFloat(cols[iny] ?? "0");
            rawNormals[i * 3 + 2] = Number.parseFloat(cols[inz] ?? "1");
          }
          if (colors) {
            const div = colorIsByte ? 255 : 1;
            colors[i * 3] = Math.min(1, Math.max(0, Number.parseFloat(cols[ir] ?? "0") / div));
            colors[i * 3 + 1] = Math.min(1, Math.max(0, Number.parseFloat(cols[ig] ?? "0") / div));
            colors[i * 3 + 2] = Math.min(1, Math.max(0, Number.parseFloat(cols[ib] ?? "0") / div));
          }
          if (uvs) {
            uvs[i * 2] = Number.parseFloat(cols[iu] ?? "0");
            uvs[i * 2 + 1] = Number.parseFloat(cols[iv] ?? "0");
          }
        }
      } else if (el.name === "face") {
        for (let i = 0; i < el.count; i += 1) {
          while (cursor < bodyLines.length && !bodyLines[cursor]!.trim()) cursor += 1;
          const cols = (bodyLines[cursor] ?? "").trim().split(/\s+/);
          cursor += 1;
          const n = Number.parseInt(cols[0] ?? "0", 10);
          if (n >= 3) {
            const v0 = Number.parseInt(cols[1] ?? "0", 10);
            for (let k = 2; k < n; k += 1) {
              const v1 = Number.parseInt(cols[k] ?? "0", 10);
              const v2 = Number.parseInt(cols[k + 1] ?? "0", 10);
              faceIndices.push(v0, v1, v2);
            }
          }
        }
      } else {
        for (let i = 0; i < el.count; i += 1) {
          while (cursor < bodyLines.length && !bodyLines[cursor]!.trim()) cursor += 1;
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
            const val = readPlyScalar(view, offset, prop.type, littleEndian);
            offset += PLY_TYPE_SIZE[prop.type] ?? 4;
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
              const count = readPlyScalar(view, offset, countType, littleEndian);
              offset += PLY_TYPE_SIZE[countType] ?? 1;
              const elemSize = PLY_TYPE_SIZE[prop.type] ?? 4;
              if (count >= 3 && (prop.name === "vertex_indices" || prop.name === "vertex_index")) {
                const v0 = readPlyScalar(view, offset, prop.type, littleEndian);
                for (let k = 2; k < count; k += 1) {
                  const v1 = readPlyScalar(view, offset + (k - 1) * elemSize, prop.type, littleEndian);
                  const v2 = readPlyScalar(view, offset + k * elemSize, prop.type, littleEndian);
                  faceIndices.push(v0, v1, v2);
                }
              }
              offset += count * elemSize;
            } else {
              offset += PLY_TYPE_SIZE[prop.type] ?? 4;
            }
          }
        }
      } else {
        for (let i = 0; i < el.count; i += 1) {
          for (const prop of el.properties) {
            if (prop.isList) {
              const countType = prop.countType ?? "uchar";
              const count = readPlyScalar(view, offset, countType, littleEndian);
              offset += PLY_TYPE_SIZE[countType] ?? 1;
              offset += count * (PLY_TYPE_SIZE[prop.type] ?? 4);
            } else {
              offset += PLY_TYPE_SIZE[prop.type] ?? 4;
            }
          }
        }
      }
    }
  }

  const normalized = normalizePositions(positions);
  const indices = new Uint32Array(faceIndices);
  const normals = rawNormals ?? computeVertexNormals(normalized, indices);

  return {
    format: "ply",
    positions: normalized,
    normals,
    colors,
    uvs,
    indices,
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
  const baseOffset = (bv.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const compSize =
    accessor.componentType === 5126 ? 4 : accessor.componentType === 5123 ? 2 : accessor.componentType === 5121 ? 1 : 4;
  const stride = bv.byteStride ?? compCount * compSize;
  const view = new DataView(bin);
  const out = new Float32Array(accessor.count * targetComponents);

  for (let i = 0; i < accessor.count; i += 1) {
    for (let c = 0; c < Math.min(compCount, targetComponents); c += 1) {
      const off = baseOffset + i * stride + c * compSize;
      if (accessor.componentType === 5126) {
        out[i * targetComponents + c] = view.getFloat32(off, true);
      } else if (accessor.componentType === 5123) {
        out[i * targetComponents + c] = view.getUint16(off, true) / 65535;
      } else if (accessor.componentType === 5121) {
        out[i * targetComponents + c] = view.getUint8(off) / 255;
      }
    }
  }
  return out;
}

function readGltfIndices(json: GltfJson, bin: ArrayBuffer, accessorIndex: number): Uint32Array {
  const accessor = json.accessors?.[accessorIndex];
  if (!accessor || accessor.bufferView === undefined) return new Uint32Array(0);
  const bv = json.bufferViews?.[accessor.bufferView];
  if (!bv) return new Uint32Array(0);
  const baseOffset = (bv.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const view = new DataView(bin);
  const out = new Uint32Array(accessor.count);
  for (let i = 0; i < accessor.count; i += 1) {
    if (accessor.componentType === 5125) out[i] = view.getUint32(baseOffset + i * 4, true);
    else if (accessor.componentType === 5123) out[i] = view.getUint16(baseOffset + i * 2, true);
    else out[i] = view.getUint8(baseOffset + i);
  }
  return out;
}

export function parseGlb(buffer: ArrayBuffer): LoadedMeshModel {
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
    const chunkData = buffer.slice(offset, offset + chunkLength);
    if (chunkType === 0x4e4f534a) {
      json = JSON.parse(new TextDecoder("utf-8").decode(chunkData)) as GltfJson;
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
  const positions = normalizePositions(rawPos);
  const vertexCount = Math.floor(positions.length / 3);
  const indices = primitive.indices !== undefined ? readGltfIndices(json, bin, primitive.indices) : new Uint32Array(0);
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
