import { describe, expect, it } from "vitest";
import { detectMeshFormat, parseGlb, parseMeshModel, parsePly } from "../src/components/results/meshModelLoader";

function buildAsciiPly(): ArrayBuffer {
  const text = [
    "ply",
    "format ascii 1.0",
    "element vertex 3",
    "property float x",
    "property float y",
    "property float z",
    "property uchar red",
    "property uchar green",
    "property uchar blue",
    "element face 1",
    "property list uchar int vertex_indices",
    "end_header",
    "0 0 0 255 0 0",
    "2 0 0 0 255 0",
    "0 2 0 0 0 255",
    "3 0 1 2",
  ].join("\n");
  return new TextEncoder().encode(text).buffer;
}

function buildBinaryLePly(): ArrayBuffer {
  const header = [
    "ply",
    "format binary_little_endian 1.0",
    "element vertex 3",
    "property float x",
    "property float y",
    "property float z",
    "element face 1",
    "property list uchar int vertex_indices",
    "end_header\n",
  ].join("\n");
  const headerBytes = new TextEncoder().encode(header);
  const bodySize = 3 * 12 + 1 + 12;
  const buf = new ArrayBuffer(headerBytes.length + bodySize);
  new Uint8Array(buf).set(headerBytes, 0);
  const view = new DataView(buf, headerBytes.length);
  const verts = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ];
  let off = 0;
  for (const [x, y, z] of verts) {
    view.setFloat32(off, x!, true);
    view.setFloat32(off + 4, y!, true);
    view.setFloat32(off + 8, z!, true);
    off += 12;
  }
  view.setUint8(off++, 3);
  view.setInt32(off, 0, true);
  view.setInt32(off + 4, 1, true);
  view.setInt32(off + 8, 2, true);
  return buf;
}

function buildMinimalGlb(): ArrayBuffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2]);
  const binRaw = new Uint8Array(36 + 6 + 2); // padded to 4-byte boundary
  binRaw.set(new Uint8Array(positions.buffer), 0);
  binRaw.set(new Uint8Array(indices.buffer), 36);

  const jsonObj = {
    asset: { version: "2.0" },
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
    ],
  };
  let jsonBytes = new TextEncoder().encode(JSON.stringify(jsonObj));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  if (jsonPad > 0) {
    const padded = new Uint8Array(jsonBytes.length + jsonPad);
    padded.set(jsonBytes);
    padded.fill(0x20, jsonBytes.length);
    jsonBytes = padded;
  }

  const totalLength = 12 + 8 + jsonBytes.length + 8 + binRaw.length;
  const out = new ArrayBuffer(totalLength);
  const view = new DataView(out);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, jsonBytes.length).set(jsonBytes);
  const binHeader = 20 + jsonBytes.length;
  view.setUint32(binHeader, binRaw.length, true);
  view.setUint32(binHeader + 4, 0x004e4942, true);
  new Uint8Array(out, binHeader + 8, binRaw.length).set(binRaw);
  return out;
}

describe("meshModelLoader", () => {
  it("parses ASCII PLY with vertex colors and triangles", () => {
    const model = parsePly(buildAsciiPly());
    expect(model.format).toBe("ply");
    expect(model.vertexCount).toBe(3);
    expect(model.triangleCount).toBe(1);
    expect(model.colors).not.toBeNull();
    expect(model.colors?.[0]).toBeCloseTo(1, 5);
    expect(model.colors?.[4]).toBeCloseTo(1, 5);
    expect(model.normals.length).toBe(9);
  });

  it("parses binary_little_endian PLY and computes smooth normals", () => {
    const model = parsePly(buildBinaryLePly());
    expect(model.vertexCount).toBe(3);
    expect(model.triangleCount).toBe(1);
    expect(model.indices).toEqual(new Uint32Array([0, 1, 2]));
    expect(Math.abs(model.normals[2]!)).toBeCloseTo(1, 4);
  });

  it("detects and parses binary GLB (glTF 2.0)", () => {
    const glb = buildMinimalGlb();
    expect(detectMeshFormat(glb)).toBe("glb");
    const model = parseGlb(glb);
    expect(model.format).toBe("glb");
    expect(model.vertexCount).toBe(3);
    expect(model.triangleCount).toBe(1);
    const auto = parseMeshModel(glb);
    expect(auto.format).toBe("glb");
  });

  it("throws on malformed PLY headers", () => {
    expect(() => parsePly(new TextEncoder().encode("not a ply").buffer)).toThrow(/PLY/);
  });
});
