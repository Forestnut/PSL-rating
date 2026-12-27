/**
 * Zero-dependency uncompressed PKZIP (STORE, method 0) archive builder for browser exports.
 *
 * PNG images are already zlib-compressed, so STORE avoids CPU overhead and keeps production
 * bundles free of extra compression libraries. Uses IEEE 802.3 CRC-32, UTF-8 filename flag
 * (`0x0800`), and standard DOS timestamps so archives unpack cleanly on macOS, Windows, Linux,
 * and Python `zipfile`.
 */

export interface ZipEntryInput {
  /** Archive-relative POSIX path (e.g. `00000.png` or `manifest.json`). */
  name: string;
  data: Uint8Array;
  modifiedAt?: Date;
}

export interface ZipBlobEntryInput {
  name: string;
  data: Uint8Array | Blob | string;
  modifiedAt?: Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

const textEncoder = new TextEncoder();

/** Computes an unsigned 32-bit IEEE 802.3 CRC-32 checksum. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0;
    crc = CRC32_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function sanitizeZipPath(raw: string): string {
  const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("..")) {
    throw new Error(`Invalid ZIP entry name: ${raw}`);
  }
  return normalized;
}

/**
 * Encodes one or more byte payloads into a standard uncompressed PKZIP binary buffer.
 * Allocates via `new ArrayBuffer(...)` so the returned view satisfies `BlobPart` under strict TS 5.9.
 */
export function encodeZip(entries: readonly ZipEntryInput[]): Uint8Array<ArrayBuffer> {
  const now = new Date();
  const prepared = entries.map((entry) => {
    const safeName = sanitizeZipPath(entry.name);
    const nameBytes = textEncoder.encode(safeName);
    const crc = crc32(entry.data);
    const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt ?? now);
    return {
      nameBytes,
      data: entry.data,
      crc,
      dosTime,
      dosDate,
    };
  });

  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.data.byteLength;
    centralTotal += 46 + item.nameBytes.length;
  }
  const eocdSize = 22;
  const totalSize = localTotal + centralTotal + eocdSize;

  const buffer = new ArrayBuffer(totalSize);
  const out = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const localOffsets: number[] = [];
  let offset = 0;

  // 1) Local file headers + raw payloads (STORE, method 0).
  for (const item of prepared) {
    localOffsets.push(offset);
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // General purpose flag: UTF-8 filenames
    view.setUint16(offset + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(offset + 10, item.dosTime, true);
    view.setUint16(offset + 12, item.dosDate, true);
    view.setUint32(offset + 14, item.crc, true);
    view.setUint32(offset + 18, item.data.byteLength, true); // Compressed size
    view.setUint32(offset + 22, item.data.byteLength, true); // Uncompressed size
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // Extra field length
    offset += 30;

    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;

    out.set(item.data, offset);
    offset += item.data.byteLength;
  }

  // 2) Central directory headers.
  const centralStart = offset;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i]!;
    const localOffset = localOffsets[i]!;
    view.setUint32(offset, 0x02014b50, true); // Central directory header signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed to extract
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, 0, true); // Compression method: 0 (STORE)
    view.setUint16(offset + 12, item.dosTime, true);
    view.setUint16(offset + 14, item.dosDate, true);
    view.setUint32(offset + 16, item.crc, true);
    view.setUint32(offset + 20, item.data.byteLength, true);
    view.setUint32(offset + 24, item.data.byteLength, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // Extra field length
    view.setUint16(offset + 32, 0, true); // File comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal file attributes
    view.setUint32(offset + 38, 0, true); // External file attributes
    view.setUint32(offset + 42, localOffset, true);
    offset += 46;

    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;
  }

  const centralSize = offset - centralStart;

  // 3) End of Central Directory (EOCD) record.
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true); // Number of this disk
  view.setUint16(offset + 6, 0, true); // Disk where central directory starts
  view.setUint16(offset + 8, prepared.length, true); // Entries on this disk
  view.setUint16(offset + 10, prepared.length, true); // Total entries
  view.setUint32(offset + 12, centralSize, true);
  view.setUint32(offset + 16, centralStart, true);
  view.setUint16(offset + 20, 0, true); // Archive comment length

  return out;
}

/** Converts mixed Uint8Array / Blob / string entries into an `application/zip` Blob. */
export async function buildZipBlob(entries: readonly ZipBlobEntryInput[]): Promise<Blob> {
  const encoded: ZipEntryInput[] = [];
  for (const item of entries) {
    let data: Uint8Array;
    if (typeof item.data === "string") {
      data = textEncoder.encode(item.data);
    } else if (item.data instanceof Uint8Array) {
      data = item.data;
    } else {
      data = new Uint8Array(await item.data.arrayBuffer());
    }
    encoded.push({
      name: item.name,
      data,
      modifiedAt: item.modifiedAt,
    });
  }
  const zipBytes = encodeZip(encoded);
  return new Blob([zipBytes], { type: "application/zip" });
}
