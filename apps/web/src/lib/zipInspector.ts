/**
 * Zero-dependency browser PKZIP reader and 16-view bundle inspector.
 *
 * Supports STORE (method 0, e.g. Capture16 exports) and DEFLATE (method 8, e.g. Python `zipfile`
 * or macOS archives via the standard `DecompressionStream("deflate-raw")` API). Reads sizes from
 * the Central Directory so streaming ZIPs with data descriptors unpack reliably.
 */
import type { MeshModelFormat } from "@/components/results/meshModelLoader";

export const MAX_ZIP_ENTRIES = 512;
export const MAX_ZIP_TOTAL_BYTES = 150 * 1024 * 1024;
export const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;

export interface ZipParsedEntry {
  name: string;
  basename: string;
  bytes: Uint8Array<ArrayBuffer>;
  sizeBytes: number;
  compressionMethod: number;
}

export interface BundleImageMeta {
  phase?: string;
  targetYawDeg?: number;
  measuredYawDeg?: number;
  qualityScore?: number;
  sharpness?: number;
  neutralExpression?: boolean;
  source?: string;
}

export interface BundleImageItem {
  name: string;
  basename: string;
  mimeType: string;
  sizeBytes: number;
  bytes: Uint8Array<ArrayBuffer>;
  meta: BundleImageMeta | null;
}

export interface BundleMeshItem {
  name: string;
  basename: string;
  format: MeshModelFormat;
  sizeBytes: number;
  buffer: ArrayBuffer;
}

export interface BundleManifestSummary {
  schemaVersion: number | null;
  expectedCount: number;
  capturedCount: number;
  complete: boolean | null;
  resolution: readonly [number, number] | null;
  mode: string | null;
  warnings: string[];
}

export interface ViewBundleInspection {
  archiveBytes: number;
  totalEntries: number;
  images: BundleImageItem[];
  meshes: BundleMeshItem[];
  manifestName: string | null;
  manifestRaw: string | null;
  manifestJson: Record<string, unknown> | null;
  manifestError: string | null;
  manifestSummary: BundleManifestSummary | null;
  contract: {
    expectedCount: number;
    imageCount: number;
    exact16: boolean;
    allPng: boolean;
    hasValidManifest: boolean;
    canonicalNames: boolean;
  };
}

const EOCD_SIGNATURE = 0x06054b50;
const CD_SIGNATURE = 0x02014b50;
const LFH_SIGNATURE = 0x04034b50;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function normalizeZipPath(rawName: string): string {
  return rawName
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/|\/)+/, "")
    .trim();
}

function getBasename(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

function getExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

function isIgnoredMetadataEntry(path: string, basename: string): boolean {
  if (!path || path.endsWith("/")) return true;
  if (path.startsWith("__MACOSX/") || path.includes("/__MACOSX/")) return true;
  if (basename.startsWith("._") || basename === ".DS_Store") return true;
  return false;
}

function findEocdOffset(view: DataView): number {
  const len = view.byteLength;
  const minOffset = Math.max(0, len - 65557);
  for (let pos = len - 22; pos >= minOffset; pos -= 1) {
    if (view.getUint32(pos, true) !== EOCD_SIGNATURE) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === len) {
      return pos;
    }
  }
  return -1;
}

async function inflateRawBounded(
  compressed: Uint8Array<ArrayBuffer>,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser does not support DEFLATE ZIP decompression.");
  }

  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(compressed).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`ZIP entry exceeds maximum decompressed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
      }
      chunks.push(value);
    }
    await writePromise;
  } catch (err) {
    await writePromise.catch(() => undefined);
    throw err instanceof Error ? err : new Error("Failed to decompress DEFLATE ZIP entry.");
  }

  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readZipEntries(buffer: ArrayBuffer): Promise<ZipParsedEntry[]> {
  if (buffer.byteLength === 0) {
    throw new Error("ZIP file is empty (0 bytes).");
  }
  if (buffer.byteLength < 22) {
    throw new Error("Invalid ZIP file: archive is too short.");
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const eocdPos = findEocdOffset(view);
  if (eocdPos === -1) {
    throw new Error("Invalid ZIP file: end-of-central-directory signature not found.");
  }

  const diskNo = view.getUint16(eocdPos + 4, true);
  const cdDiskNo = view.getUint16(eocdPos + 6, true);
  const entriesOnDisk = view.getUint16(eocdPos + 8, true);
  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);

  if (
    diskNo === 0xffff ||
    cdDiskNo === 0xffff ||
    entriesOnDisk === 0xffff ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error("ZIP64 archives are not supported in the browser preview.");
  }

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`);
  }

  if (cdOffset + cdSize > eocdPos) {
    throw new Error("Corrupted ZIP file: central directory is truncated.");
  }

  const decoder = new TextDecoder("utf-8");
  const entries: ZipParsedEntry[] = [];
  let cdCursor = cdOffset;
  let totalDecompressed = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cdCursor + 46 > eocdPos) {
      throw new Error("Corrupted ZIP file: unexpected end of central directory.");
    }
    if (view.getUint32(cdCursor, true) !== CD_SIGNATURE) {
      throw new Error("Corrupted ZIP file: invalid central directory entry signature.");
    }

    const flags = view.getUint16(cdCursor + 8, true);
    const method = view.getUint16(cdCursor + 10, true);
    const compressedSize = view.getUint32(cdCursor + 20, true);
    const uncompressedSize = view.getUint32(cdCursor + 24, true);
    const nameLen = view.getUint16(cdCursor + 28, true);
    const extraLen = view.getUint16(cdCursor + 30, true);
    const commentLen = view.getUint16(cdCursor + 32, true);
    const localHeaderOffset = view.getUint32(cdCursor + 42, true);

    const headerEnd = cdCursor + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > eocdPos) {
      throw new Error("Corrupted ZIP file: truncated central directory entry.");
    }

    const rawName = decoder.decode(bytes.subarray(cdCursor + 46, cdCursor + 46 + nameLen));
    cdCursor = headerEnd;

    const name = normalizeZipPath(rawName);
    const basename = getBasename(name);
    if (isIgnoredMetadataEntry(name, basename)) {
      continue;
    }

    if ((flags & 0x0001) !== 0) {
      throw new Error(`Encrypted ZIP entries are not supported (${basename}).`);
    }
    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error(`ZIP entry '${basename}' exceeds size limit.`);
    }
    if (localHeaderOffset + 30 > buffer.byteLength) {
      throw new Error(`Corrupted ZIP file: invalid local header offset for '${basename}'.`);
    }
    if (view.getUint32(localHeaderOffset, true) !== LFH_SIGNATURE) {
      throw new Error(`Corrupted ZIP file: invalid local file header for '${basename}'.`);
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.byteLength) {
      throw new Error(`Corrupted ZIP file: truncated data payload for '${basename}'.`);
    }

    let entryBytes: Uint8Array<ArrayBuffer>;
    if (method === 0) {
      entryBytes = new Uint8Array(new ArrayBuffer(compressedSize));
      entryBytes.set(bytes.subarray(dataStart, dataEnd));
    } else if (method === 8) {
      const compressed = new Uint8Array(new ArrayBuffer(compressedSize));
      compressed.set(bytes.subarray(dataStart, dataEnd));
      const remainingBudget = Math.max(0, MAX_ZIP_TOTAL_BYTES - totalDecompressed);
      const entryBudget = Math.min(MAX_ZIP_ENTRY_BYTES, remainingBudget);
      entryBytes = await inflateRawBounded(compressed, entryBudget);
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for '${basename}'.`);
    }

    totalDecompressed += entryBytes.byteLength;
    if (totalDecompressed > MAX_ZIP_TOTAL_BYTES) {
      throw new Error(
        `ZIP archive exceeds total decompressed limit (${Math.round(MAX_ZIP_TOTAL_BYTES / (1024 * 1024))} MB).`,
      );
    }

    entries.push({
      name,
      basename,
      bytes: entryBytes,
      sizeBytes: entryBytes.byteLength,
      compressionMethod: method,
    });
  }

  return entries;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function parseResolution(value: unknown): readonly [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const w = asFiniteNumber(value[0]);
  const h = asFiniteNumber(value[1]);
  if (w === undefined || h === undefined) return null;
  return [w, h];
}

function extractManifestData(
  manifest: Record<string, unknown>,
  imageCount: number,
): {
  summary: BundleManifestSummary;
  metaByName: Map<string, BundleImageMeta>;
} {
  const contractObj = isRecord(manifest.contract) ? manifest.contract : null;
  const schemaVersion = asFiniteNumber(manifest.schemaVersion ?? manifest.schema_version) ?? null;
  const expectedCount =
    asFiniteNumber(manifest.expectedCount ?? contractObj?.expected_count ?? contractObj?.expectedCount) ?? 16;
  const capturedCount = asFiniteNumber(manifest.capturedCount ?? manifest.count) ?? imageCount;
  const complete = typeof manifest.complete === "boolean" ? manifest.complete : null;
  const resolution = parseResolution(contractObj?.resolution);
  const mode = asNonEmptyString(manifest.mode ?? manifest.facing) ?? null;
  const warnings = Array.isArray(manifest.warnings)
    ? manifest.warnings.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];

  const metaByName = new Map<string, BundleImageMeta>();

  // Capture16 schema (`views[]`)
  if (Array.isArray(manifest.views)) {
    for (const rawItem of manifest.views) {
      if (!isRecord(rawItem)) continue;
      const filename = asNonEmptyString(rawItem.filename);
      if (!filename) continue;
      const poseObj = isRecord(rawItem.measuredPose) ? rawItem.measuredPose : null;
      const meta: BundleImageMeta = {
        phase: asNonEmptyString(rawItem.phase),
        targetYawDeg: asFiniteNumber(rawItem.targetYawDeg),
        measuredYawDeg: asFiniteNumber(poseObj?.yaw ?? rawItem.yaw_deg),
        qualityScore: asFiniteNumber(rawItem.qualityScore),
        sharpness: asFiniteNumber(rawItem.sharpness),
        neutralExpression: typeof rawItem.neutralExpression === "boolean" ? rawItem.neutralExpression : undefined,
        source: asNonEmptyString(rawItem.source),
      };
      metaByName.set(filename, meta);
      metaByName.set(getBasename(normalizeZipPath(filename)), meta);
    }
  }

  // prepare_views.py schema (`items[]`)
  if (Array.isArray(manifest.items)) {
    for (const rawItem of manifest.items) {
      if (!isRecord(rawItem)) continue;
      const output = asNonEmptyString(rawItem.output);
      if (!output) continue;
      const meta: BundleImageMeta = {
        measuredYawDeg: asFiniteNumber(rawItem.yaw_deg),
        sharpness: asFiniteNumber(rawItem.sharpness_laplacian_var),
        source: asNonEmptyString(rawItem.source),
      };
      const key = getBasename(normalizeZipPath(output));
      if (!metaByName.has(key)) {
        metaByName.set(key, meta);
      }
      if (!metaByName.has(output)) {
        metaByName.set(output, meta);
      }
    }
  }

  return {
    summary: {
      schemaVersion,
      expectedCount,
      capturedCount,
      complete,
      resolution,
      mode,
      warnings,
    },
    metaByName,
  };
}

export async function inspectViewBundleZip(buffer: ArrayBuffer): Promise<ViewBundleInspection> {
  const entries = await readZipEntries(buffer);

  // Pick the shallowest `manifest.json` if multiple exist.
  const manifestCandidates = entries
    .filter((entry) => entry.basename.toLowerCase() === "manifest.json")
    .sort((a, b) => a.name.split("/").length - b.name.split("/").length);
  const manifestEntry = manifestCandidates[0] ?? null;

  let manifestRaw: string | null = null;
  let manifestJson: Record<string, unknown> | null = null;
  let manifestError: string | null = null;

  if (manifestEntry) {
    try {
      manifestRaw = new TextDecoder("utf-8").decode(manifestEntry.bytes);
      const parsed: unknown = JSON.parse(manifestRaw);
      if (isRecord(parsed)) {
        manifestJson = parsed;
      } else {
        manifestError = "manifest.json root must be a JSON object.";
      }
    } catch (err) {
      manifestError = err instanceof Error ? err.message : "Invalid manifest.json syntax.";
    }
  }

  const rawImages = entries
    .filter((entry) => IMAGE_MIME_BY_EXT[getExtension(entry.basename)] !== undefined)
    .sort((a, b) => a.basename.localeCompare(b.basename));

  const extractedManifest = manifestJson ? extractManifestData(manifestJson, rawImages.length) : null;
  const metaByName = extractedManifest?.metaByName ?? new Map<string, BundleImageMeta>();

  const images: BundleImageItem[] = rawImages.map((entry) => {
    const ext = getExtension(entry.basename);
    return {
      name: entry.name,
      basename: entry.basename,
      mimeType: IMAGE_MIME_BY_EXT[ext] ?? "application/octet-stream",
      sizeBytes: entry.sizeBytes,
      bytes: entry.bytes,
      meta: metaByName.get(entry.name) ?? metaByName.get(entry.basename) ?? null,
    };
  });

  const meshes: BundleMeshItem[] = entries
    .filter((entry) => {
      const ext = getExtension(entry.basename);
      return ext === ".ply" || ext === ".glb";
    })
    .sort((a, b) => a.basename.localeCompare(b.basename))
    .map((entry) => ({
      name: entry.name,
      basename: entry.basename,
      format: getExtension(entry.basename) === ".glb" ? "glb" : "ply",
      sizeBytes: entry.sizeBytes,
      buffer: entry.bytes.slice().buffer,
    }));

  const expectedCount = extractedManifest?.summary.expectedCount ?? 16;
  const exact16 = images.length === 16;
  const allPng = images.length > 0 && images.every((img) => getExtension(img.basename) === ".png");
  const canonicalNames =
    exact16 && images.every((img, index) => img.basename === `${String(index).padStart(5, "0")}.png`);

  return {
    archiveBytes: buffer.byteLength,
    totalEntries: entries.length,
    images,
    meshes,
    manifestName: manifestEntry?.name ?? null,
    manifestRaw,
    manifestJson,
    manifestError,
    manifestSummary: extractedManifest?.summary ?? null,
    contract: {
      expectedCount,
      imageCount: images.length,
      exact16,
      allPng,
      hasValidManifest: manifestJson !== null && manifestError === null,
      canonicalNames,
    },
  };
}
