import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, type RouteObject } from "react-router";

const mockLocaleState = vi.hoisted(() => ({
  locale: "en" as "en" | "pl",
}));

vi.mock("@/lib/i18n", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/i18n")>();
  return {
    ...actual,
    useLocale: () => mockLocaleState.locale,
  };
});

import { MeshLabViewer } from "../src/components/results/MeshLabViewer";
import { parseGlb, parseMeshModel, parsePly } from "../src/components/results/meshModelLoader";
import { MeshSandbox } from "../src/components/sandbox/MeshSandbox";
import { SIDEBAR_NAV, WORKSPACE_NAV } from "../src/components/layout/navigation";
import {
  buildSampleHeadPly,
  buildScreenshotFilename,
  classifySandboxFile,
  describeMeshSandboxError,
  formatByteSize,
  formatDimension,
  summarizeMeshDiagnostics,
} from "../src/lib/meshSandbox";
import MeshSandboxPreviewPage from "../src/pages/MeshSandboxPreview";
import { routes } from "../src/router";

function collectPaths(list: readonly RouteObject[], out = new Set<string>()): Set<string> {
  for (const r of list) {
    if (r.path) out.add(r.path);
    if (r.children) collectPaths(r.children, out);
  }
  return out;
}

function buildAsciiPly(): ArrayBuffer {
  const text = [
    "ply",
    "format ascii 1.0",
    "element vertex 3",
    "property float x",
    "property float y",
    "property float z",
    "element face 1",
    "property list uchar int vertex_indices",
    "end_header",
    "-1 0 2",
    "3 0 2",
    "-1 6 2",
    "3 0 1 2",
  ].join("\n");
  return new TextEncoder().encode(text).buffer;
}

function buildBinaryLePly(truncateBy = 0): ArrayBuffer {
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
    [2, 0, 0],
    [0, 4, 0],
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
  return truncateBy > 0 ? buf.slice(0, buf.byteLength - truncateBy) : buf;
}

function buildMinimalGlb(jsonOverride?: string): ArrayBuffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0]);
  const indices = new Uint16Array([0, 1, 2]);
  const binRaw = new Uint8Array(36 + 6 + 2);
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
  let jsonBytes = new TextEncoder().encode(jsonOverride ?? JSON.stringify(jsonObj));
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

describe("meshModelLoader bounds & corruption hardening", () => {
  it("computes raw unnormalized bounding box for ASCII PLY, binary LE PLY, and GLB", () => {
    const ascii = parsePly(buildAsciiPly());
    expect(ascii.bounds.min).toEqual([-1, 0, 2]);
    expect(ascii.bounds.max).toEqual([3, 6, 2]);
    expect(ascii.bounds.size).toEqual([4, 6, 0]);
    expect(ascii.bounds.center).toEqual([1, 3, 2]);
    expect(ascii.bounds.maxExtent).toBe(6);
    expect(ascii.bounds.diagonal).toBeCloseTo(Math.hypot(4, 6, 0), 5);

    const bin = parsePly(buildBinaryLePly());
    expect(bin.bounds.size).toEqual([2, 4, 0]);

    const glb = parseGlb(buildMinimalGlb());
    expect(glb.bounds.size).toEqual([1, 2, 0]);
  });

  it("rejects empty, truncated, invalid, and absurdly sized PLY/GLB files cleanly", () => {
    expect(() => parsePly(new ArrayBuffer(0))).toThrow(/empty/i);
    expect(() => parseGlb(new ArrayBuffer(0))).toThrow(/empty/i);
    expect(() => parsePly(buildBinaryLePly(8))).toThrow(/truncated|corrupted/i);

    const truncatedAscii = new TextEncoder().encode(
      "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n",
    ).buffer;
    expect(() => parsePly(truncatedAscii)).toThrow(/truncated/i);

    const absurdHeader = new TextEncoder().encode(
      "ply\nformat ascii 1.0\nelement vertex 99999999\nproperty float x\nproperty float y\nproperty float z\nend_header\n",
    ).buffer;
    expect(() => parsePly(absurdHeader)).toThrow(/exceeds/i);

    const badJsonGlb = buildMinimalGlb("{ not valid json");
    expect(() => parseGlb(badJsonGlb)).toThrow(/JSON/i);

    const truncatedGlb = buildMinimalGlb().slice(0, 40);
    expect(() => parseGlb(truncatedGlb)).toThrow(/truncated/i);
  });
});

describe("meshSandbox helpers", () => {
  it("classifies files, formats bytes/dimensions, and builds safe PNG screenshot names", () => {
    expect(classifySandboxFile("result.ply")).toBe("ply");
    expect(classifySandboxFile("MODEL.GLB")).toBe("glb");
    expect(classifySandboxFile("views-16.zip")).toBe("zip");
    expect(classifySandboxFile("photo.jpg")).toBe("unsupported");
    expect(classifySandboxFile("README")).toBe("unsupported");

    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(2048)).toBe("2.0 KB");
    expect(formatByteSize(2 * 1024 * 1024)).toBe("2.00 MB");

    expect(formatDimension(0.1234)).toBe("0.123");
    expect(formatDimension(1.234)).toBe("1.23");
    expect(formatDimension(123.45)).toBe("123.5");

    expect(buildScreenshotFilename("result.ply", "matcap")).toBe("facelab-result-matcap.png");
    expect(buildScreenshotFilename("my scan (1).GLB", "normals")).toBe("facelab-my-scan-1-normals.png");
    expect(buildScreenshotFilename(null, "wireframe")).toBe("facelab-mesh-wireframe.png");
  });

  it("generates RGB and geometry-only procedural sample head PLY variants and summarizes geometry metrics", () => {
    const rgbBuf = buildSampleHeadPly({ withColors: true });
    const rgbModel = parseMeshModel(rgbBuf, "ply");
    expect(rgbModel.format).toBe("ply");
    expect(rgbModel.vertexCount).toBe(625);
    expect(rgbModel.triangleCount).toBe(1152);
    expect(rgbModel.colors).not.toBeNull();
    // Ensure colors are genuinely varied (brows, irises, cheeks, lips), not uniform flat color
    let minR = 1;
    let maxR = 0;
    for (let i = 0; i < rgbModel.colors!.length; i += 3) {
      minR = Math.min(minR, rgbModel.colors![i]!);
      maxR = Math.max(maxR, rgbModel.colors![i]!);
    }
    expect(maxR - minR).toBeGreaterThan(0.25);

    const clayBuf = buildSampleHeadPly({ withColors: false });
    const clayModel = parseMeshModel(clayBuf, "ply");
    expect(clayModel.colors).toBeNull();

    const summary = summarizeMeshDiagnostics(rgbModel, {
      fileName: "sample-face-rgb.ply",
      fileSizeBytes: rgbBuf.byteLength,
      parseMs: 4.2,
    });
    expect(summary.isPointCloud).toBe(false);
    expect(summary.hasVertexColors).toBe(true);
    expect(summary.warnings).toHaveLength(0);
    expect(summary.geometryMetrics.whRatio).not.toBeNull();
    expect(summary.geometryMetrics.dwRatio).not.toBeNull();
    expect(summary.geometryMetrics.dhRatio).not.toBeNull();
    expect(summary.geometryMetrics.symmetryIndex).toBeGreaterThanOrEqual(98);

    const pointCloudPly = new TextEncoder().encode(
      "ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 1 1\n",
    ).buffer;
    const pcSummary = summarizeMeshDiagnostics(parsePly(pointCloudPly), {
      fileName: "cloud.ply",
      fileSizeBytes: pointCloudPly.byteLength,
    });
    expect(pcSummary.isPointCloud).toBe(true);
    expect(pcSummary.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it("localizes error messages cleanly in English and Polish", () => {
    expect(describeMeshSandboxError(new Error("file is empty (0 bytes)"), "en")).toMatch(/empty/i);
    expect(describeMeshSandboxError(new Error("file is empty (0 bytes)"), "pl")).toMatch(/pusty/i);
    expect(describeMeshSandboxError(new Error("missing end_header"), "pl")).toMatch(/PLY/i);
    expect(describeMeshSandboxError(new Error("Truncated GLB chunk."), "en")).toMatch(/GLB/i);
  });
});

describe("MeshSandboxPreviewPage & isolation (SSR)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockLocaleState.locale = "en";
  });

  it("mounts /preview/mesh-sandbox and /dev/mesh-sandbox without touching main navigation", () => {
    const paths = collectPaths(routes);
    expect(paths.has("preview/mesh-sandbox")).toBe(true);
    expect(paths.has("dev/mesh-sandbox")).toBe(true);

    const navHrefs = [...WORKSPACE_NAV, ...SIDEBAR_NAV].map((item) => item.href);
    expect(navHrefs).not.toContain("/preview/mesh-sandbox");
    expect(navHrefs).not.toContain("/dev/mesh-sandbox");
  });

  it("renders empty sandbox in EN and PL with dropzone, RGB/Clay sample buttons, Slot A/B bar, diagnostics, and ZIP inspector", () => {
    const enHtml = renderToString(
      <MemoryRouter initialEntries={["/preview/mesh-sandbox"]}>
        <MeshSandboxPreviewPage />
      </MemoryRouter>,
    );
    expect(enHtml).toContain("3D Mesh Sandbox");
    expect(enHtml).toContain("Mesh diagnostics");
    expect(enHtml).toContain("16-view .zip inspector");
    expect(enHtml).toContain("Sample .ply (RGB)");
    expect(enHtml).toContain('data-testid="sandbox-sample-rgb"');
    expect(enHtml).toContain('data-testid="sandbox-sample-clay"');
    expect(enHtml).toContain('data-testid="sandbox-slot-switcher"');
    expect(enHtml).toContain('data-testid="sandbox-slot-a"');
    expect(enHtml).toContain('data-testid="sandbox-slot-b"');

    mockLocaleState.locale = "pl";
    const plHtml = renderToString(
      <MemoryRouter initialEntries={["/preview/mesh-sandbox"]}>
        <MeshSandboxPreviewPage />
      </MemoryRouter>,
    );
    expect(plHtml).toContain("Sandbox siatki 3D");
    expect(plHtml).toContain("Diagnostyka siatki");
    expect(plHtml).toContain("Przykładowe .ply (RGB)");
    expect(plHtml).toContain("Inspektor paczki .zip");
  });

  it("renders loaded mesh with Full (Color)/Clay mode toggles, geometry metrics, and dual-slot A/B comparison delta", () => {
    const rgbBuf = buildSampleHeadPly({ withColors: true });
    const rgbModel = parseMeshModel(rgbBuf, "ply");
    const clayBuf = buildSampleHeadPly({ withColors: false });
    const clayModel = parseMeshModel(clayBuf, "ply");

    const html = renderToString(
      <MemoryRouter initialEntries={["/preview/mesh-sandbox"]}>
        <MeshSandbox
          initialMesh={{
            buffer: rgbBuf,
            model: rgbModel,
            fileName: "result_colored.ply",
            fileSizeBytes: rgbBuf.byteLength,
            parseMs: 3.1,
          }}
          initialMeshB={{
            buffer: clayBuf,
            model: clayModel,
            fileName: "example1.ply",
            fileSizeBytes: clayBuf.byteLength,
            parseMs: 2.4,
          }}
        />
      </MemoryRouter>,
    );

    expect(html).toContain('data-testid="mesh-lab-viewer"');
    expect(html).toContain('data-testid="sandbox-mode-textured"');
    expect(html).toContain('data-testid="sandbox-mode-clay"');
    expect(html).toContain('data-testid="sandbox-mode-normals"');
    expect(html).toContain('data-testid="sandbox-mode-matcap"');
    expect(html).toContain('data-testid="sandbox-mode-wireframe"');
    expect(html).toContain("Full (Color)");
    expect(html).toContain("Clay");
    expect(html).toContain('data-testid="sandbox-preset-front"');
    expect(html).toContain('data-testid="sandbox-preset-left-profile"');
    expect(html).toContain('data-testid="sandbox-preset-right-profile"');
    expect(html).toContain('data-testid="sandbox-preset-three-quarter-left"');
    expect(html).toContain('data-testid="sandbox-preset-three-quarter-right"');
    expect(html).toContain('data-testid="sandbox-reset-camera"');
    expect(html).toContain('data-testid="sandbox-screenshot-btn"');
    expect(html).toContain('data-testid="mesh-geometry-metrics"');
    expect(html).toContain("W/H");
    expect(html).toContain("D/W");
    expect(html).toContain("D/H");
    expect(html).toContain('data-testid="mesh-compare-delta"');
    expect(html).toContain("result_colored.ply");
    expect(html).toContain("example1.ply");
    expect(html).toContain("625");
    expect(html).toContain((1152).toLocaleString());

    mockLocaleState.locale = "pl";
    const plHtml = renderToString(
      <MemoryRouter initialEntries={["/preview/mesh-sandbox?source=capture16"]}>
        <MeshSandbox
          initialMesh={{
            buffer: rgbBuf,
            model: rgbModel,
            fileName: "result_colored.ply",
            fileSizeBytes: rgbBuf.byteLength,
            parseMs: 3.1,
          }}
          initialWorkerMeta={{
            format: "ply",
            engine: "uvfacefusion",
            durationMs: 46140,
            peakVramMb: 12191,
            createdAt: Date.UTC(2026, 11, 27, 23, 0, 0),
            directCoveragePct: 91.5,
          }}
        />
      </MemoryRouter>,
    );
    expect(plHtml).toContain("Pełny (Kolor)");
    expect(plHtml).toContain("Glina");
    expect(plHtml).toContain("Metryki geometrii 3D");
    expect(plHtml).toContain('data-testid="sandbox-worker-meta"');
    expect(plHtml).toContain("uvfacefusion");
    expect(plHtml).toContain("46.1 s");
    expect(plHtml).toContain("12191 MB VRAM");
    expect(plHtml).toContain("91.5%");
    expect(plHtml).toContain("Nowy skan");
  });

  it("renders MeshLabViewer error state gracefully for corrupted buffers", () => {
    const corrupt = new TextEncoder().encode("corrupted garbage").buffer;
    const html = renderToString(<MeshLabViewer buffer={corrupt} format="ply" engineLabel="broken.ply" />);
    expect(html).toContain('data-testid="mesh-lab-viewer"');
    expect(html).toContain("Invalid PLY file");
  });
});
