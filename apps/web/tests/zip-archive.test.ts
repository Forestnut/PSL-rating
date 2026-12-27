import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { buildZipBlob, crc32, encodeZip } from "../src/lib/zipArchive";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

describe("zipArchive", () => {
  it("matches the standard IEEE 802.3 CRC-32 test vector", () => {
    const bytes = textEncoder.encode("123456789");
    expect(crc32(bytes)).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0x00000000);
  });

  it("encodes 16 PNG-like payloads and a UTF-8 manifest verified by fflate.unzipSync", async () => {
    const fixedDate = new Date("2026-12-27T02:30:00Z");
    const entries = Array.from({ length: 16 }, (_, index) => {
      const name = `${String(index).padStart(5, "0")}.png`;
      const payload = new Uint8Array(24);
      // Minimal PNG signature header + deterministic index bytes
      payload.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      for (let i = 8; i < payload.length; i++) {
        payload[i] = (index * 17 + i) & 0xff;
      }
      return { name, data: payload, modifiedAt: fixedDate };
    });

    const manifestObj = { note: "Lewy profil → przód → prawy profil", count: 16 };
    const manifestJson = JSON.stringify(manifestObj);
    const blob = await buildZipBlob([
      ...entries.map((entry) => ({
        name: entry.name,
        data: new Blob([entry.data], { type: "image/png" }),
        modifiedAt: fixedDate,
      })),
      { name: "manifest.json", data: manifestJson, modifiedAt: fixedDate },
    ]);

    expect(blob.type).toBe("application/zip");
    const unpacked = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(unpacked).sort()).toEqual([...entries.map((e) => e.name), "manifest.json"].sort());

    for (const entry of entries) {
      expect(unpacked[entry.name]).toEqual(entry.data);
    }
    expect(JSON.parse(textDecoder.decode(unpacked["manifest.json"]!))).toEqual(manifestObj);
  });

  it("rejects unsafe traversal paths", () => {
    expect(() => encodeZip([{ name: "../escape.png", data: new Uint8Array([1, 2, 3]) }])).toThrow(
      /Invalid ZIP entry name/,
    );
    expect(() => encodeZip([{ name: "", data: new Uint8Array([1]) }])).toThrow(/Invalid ZIP entry name/);
  });
});
