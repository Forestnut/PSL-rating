import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { parseMeshModel } from "../src/components/results/meshModelLoader";
import { inspectViewBundleZip, readZipEntries } from "../src/lib/zipInspector";

function makeMinimalPng(seed: number): Uint8Array {
  const bytes = new Uint8Array(16);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  for (let i = 8; i < bytes.length; i += 1) {
    bytes[i] = (seed * 19 + i) & 0xff;
  }
  return bytes;
}

function makeAsciiPlyBytes(): Uint8Array {
  const ply = [
    "ply",
    "format ascii 1.0",
    "element vertex 3",
    "property float x",
    "property float y",
    "property float z",
    "element face 1",
    "property list uchar int vertex_indices",
    "end_header",
    "0 0 0",
    "1 0 0",
    "0 1 0",
    "3 0 1 2",
  ].join("\n");
  return strToU8(ply);
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(u8.byteLength);
  new Uint8Array(out).set(u8);
  return out;
}

describe("zipInspector", () => {
  it("inspects STORE (method 0) 16-view Capture16 ZIP bundles with manifest.json", async () => {
    const files: Record<string, Uint8Array> = {};
    const views = Array.from({ length: 16 }, (_, idx) => {
      const filename = `${String(idx).padStart(5, "0")}.png`;
      files[filename] = makeMinimalPng(idx);
      return {
        index: idx,
        filename,
        phase: idx < 5 ? "left" : idx < 11 ? "front" : "right",
        targetYawDeg: -64 + idx * 8.5,
        measuredPose: { yaw: -62 + idx * 8.2 },
        qualityScore: 80 + (idx % 10),
        sharpness: 180 + idx * 5,
        neutralExpression: true,
      };
    });
    const manifest = {
      schemaVersion: 1,
      expectedCount: 16,
      capturedCount: 16,
      complete: true,
      facing: "user",
      contract: { resolution: [512, 512], expectedCount: 16 },
      views,
    };
    files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));

    const archive = zipSync(files, { level: 0 });
    const inspection = await inspectViewBundleZip(toArrayBuffer(archive));

    expect(inspection.contract.exact16).toBe(true);
    expect(inspection.contract.allPng).toBe(true);
    expect(inspection.contract.canonicalNames).toBe(true);
    expect(inspection.contract.hasValidManifest).toBe(true);
    expect(inspection.images).toHaveLength(16);
    expect(inspection.images[0]!.basename).toBe("00000.png");
    expect(inspection.images[15]!.basename).toBe("00015.png");
    expect(inspection.images[0]!.meta?.phase).toBe("left");
    expect(inspection.images[0]!.meta?.neutralExpression).toBe(true);
    expect(inspection.images[7]!.meta?.measuredYawDeg).toBeCloseTo(-62 + 7 * 8.2, 4);
    expect(inspection.manifestSummary?.resolution).toEqual([512, 512]);
    expect(inspection.manifestSummary?.schemaVersion).toBe(1);
    expect(inspection.manifestSummary?.mode).toBe("user");
  });

  it("inspects DEFLATE (method 8) prepare_views.py nested ZIPs and ignores __MACOSX metadata", async () => {
    const files: Record<string, Uint8Array> = {
      "__MACOSX/._00000.png": new Uint8Array([0x00, 0x05, 0x16, 0x07]),
      "views_16/.DS_Store": new Uint8Array([1, 2, 3]),
    };
    const items = Array.from({ length: 16 }, (_, idx) => {
      const output = `${String(idx).padStart(5, "0")}.png`;
      files[`views_16/${output}`] = makeMinimalPng(idx + 50);
      return {
        output,
        yaw_deg: -60 + idx * 8,
        sharpness_laplacian_var: 120 + idx * 3,
      };
    });
    const manifest = {
      schema_version: 1,
      mode: "video",
      count: 16,
      complete: true,
      contract: { expected_count: 16, resolution: [512, 512] },
      warnings: ["Head-pose spread unavailable; using uniform temporal bins."],
      items,
    };
    files["views_16/manifest.json"] = strToU8(JSON.stringify(manifest));

    const archive = zipSync(files, { level: 6 });
    const inspection = await inspectViewBundleZip(toArrayBuffer(archive));

    expect(inspection.contract.exact16).toBe(true);
    expect(inspection.contract.canonicalNames).toBe(true);
    expect(inspection.contract.hasValidManifest).toBe(true);
    expect(inspection.images).toHaveLength(16);
    expect(inspection.images[0]!.name).toBe("views_16/00000.png");
    expect(inspection.images[0]!.meta?.sharpness).toBe(120);
    expect(inspection.manifestName).toBe("views_16/manifest.json");
    expect(inspection.manifestSummary?.mode).toBe("video");
    expect(inspection.manifestSummary?.warnings).toHaveLength(1);
  });

  it("extracts embedded .ply meshes so they can be parsed directly", async () => {
    const archive = zipSync(
      {
        "result.ply": makeAsciiPlyBytes(),
        "00000.png": makeMinimalPng(1),
      },
      { level: 6 },
    );
    const inspection = await inspectViewBundleZip(toArrayBuffer(archive));

    expect(inspection.meshes).toHaveLength(1);
    expect(inspection.meshes[0]!.basename).toBe("result.ply");
    expect(inspection.meshes[0]!.format).toBe("ply");

    const model = parseMeshModel(inspection.meshes[0]!.buffer, "ply");
    expect(model.vertexCount).toBe(3);
    expect(model.triangleCount).toBe(1);
  });

  it("keeps images and surfaces manifestError when manifest.json is malformed", async () => {
    const archive = zipSync(
      {
        "00000.png": makeMinimalPng(2),
        "manifest.json": strToU8("{ invalid json"),
      },
      { level: 0 },
    );
    const inspection = await inspectViewBundleZip(toArrayBuffer(archive));

    expect(inspection.images).toHaveLength(1);
    expect(inspection.manifestJson).toBeNull();
    expect(inspection.manifestError).toBeTruthy();
    expect(inspection.contract.hasValidManifest).toBe(false);
    expect(inspection.contract.exact16).toBe(false);
  });

  it("rejects empty, non-ZIP, and truncated archives cleanly", async () => {
    await expect(readZipEntries(new ArrayBuffer(0))).rejects.toThrow(/empty/i);
    await expect(readZipEntries(toArrayBuffer(strToU8("not a zip archive at all")))).rejects.toThrow(/ZIP/i);

    const valid = zipSync({ "00000.png": makeMinimalPng(3) }, { level: 0 });
    const truncated = valid.slice(0, valid.byteLength - 10);
    await expect(inspectViewBundleZip(toArrayBuffer(truncated))).rejects.toThrow(/ZIP/i);
  });
});
