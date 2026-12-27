/**
 * Pure TypeScript helpers for the isolated 3D mesh sandbox (`/preview/mesh-sandbox`).
 *
 * Keeps file classification, diagnostics, camera presets, error localization (PL/EN),
 * and procedural sample `.ply` generation testable in Node without WebGL or DOM.
 */
import type { MeshLabCamera, MeshLabRenderMode } from "@/components/results/MeshLabViewer";
import type { LoadedMeshModel, MeshBoundingBox, MeshModelFormat } from "@/components/results/meshModelLoader";
import { pickLocale, type Locale } from "@/lib/i18n";
import { computeMeshGeometryMetrics, type MeshGeometryMetrics } from "@/lib/meshGeometryMetrics";

export type SandboxFileKind = "ply" | "glb" | "zip" | "unsupported";

export type MeshSandboxPresetId =
  "front" | "left-profile" | "right-profile" | "three-quarter-left" | "three-quarter-right";

export interface MeshSandboxPreset {
  id: MeshSandboxPresetId;
  label: { en: string; pl: string };
  camera: MeshLabCamera;
}

export interface LocalizedText {
  en: string;
  pl: string;
}

export interface MeshDiagnosticsSummary {
  fileName: string;
  fileSizeBytes: number;
  format: MeshModelFormat;
  vertexCount: number;
  triangleCount: number;
  isPointCloud: boolean;
  hasVertexColors: boolean;
  hasUvs: boolean;
  bounds: MeshBoundingBox;
  aspectWH: number | null;
  geometryMetrics: MeshGeometryMetrics;
  parseMs: number | null;
  warnings: LocalizedText[];
}

export const MAX_MESH_FILE_BYTES = 128 * 1024 * 1024;
export const MAX_ZIP_FILE_BYTES = 150 * 1024 * 1024;

export const DEFAULT_SANDBOX_CAMERA: MeshLabCamera = { yaw: 0, pitch: 0, zoom: 1 };

export const SANDBOX_RENDER_MODES: readonly MeshLabRenderMode[] = [
  "textured",
  "clay",
  "normals",
  "matcap",
  "wireframe",
];

export const MESH_SANDBOX_PRESETS: readonly MeshSandboxPreset[] = [
  { id: "front", label: { en: "Front", pl: "Przód" }, camera: { yaw: 0, pitch: 0, zoom: 1 } },
  { id: "left-profile", label: { en: "Left profile", pl: "Lewy profil" }, camera: { yaw: -90, pitch: 0, zoom: 1 } },
  { id: "right-profile", label: { en: "Right profile", pl: "Prawy profil" }, camera: { yaw: 90, pitch: 0, zoom: 1 } },
  { id: "three-quarter-left", label: { en: "3/4 L", pl: "3/4 L" }, camera: { yaw: -38, pitch: 4, zoom: 1 } },
  { id: "three-quarter-right", label: { en: "3/4 R", pl: "3/4 P" }, camera: { yaw: 38, pitch: 4, zoom: 1 } },
];

export function classifySandboxFile(filename: string): SandboxFileKind {
  const lower = filename.trim().toLowerCase();
  if (lower.endsWith(".ply")) return "ply";
  if (lower.endsWith(".glb")) return "glb";
  if (lower.endsWith(".zip")) return "zip";
  return "unsupported";
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 100 ? 0 : 2)} MB`;
}

export function formatDimension(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs === 0) return "0.00";
  if (abs >= 100) return value.toFixed(1);
  if (abs >= 1) return value.toFixed(2);
  return value.toFixed(3);
}

export function buildScreenshotFilename(sourceName?: string | null, mode?: MeshLabRenderMode): string {
  const stem = (sourceName ?? "mesh")
    .replace(/\.(ply|glb)$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const safeStem = stem || "mesh";
  const safeMode = mode ? `-${mode}` : "";
  return `facelab-${safeStem}${safeMode}.png`;
}

export function summarizeMeshDiagnostics(
  model: LoadedMeshModel,
  meta: { fileName: string; fileSizeBytes: number; parseMs?: number | null },
): MeshDiagnosticsSummary {
  const isPointCloud = model.triangleCount === 0;
  const hasVertexColors = model.colors !== null;
  const hasUvs = model.uvs !== null;
  const [sx, sy] = model.bounds.size;
  const aspectWH = sy > 1e-6 ? sx / sy : null;
  const geometryMetrics = computeMeshGeometryMetrics(model);
  const warnings: LocalizedText[] = [];

  if (isPointCloud) {
    warnings.push({
      en: "Point cloud detected (0 triangles). Wireframe and surface shading require triangle faces.",
      pl: "Wykryto chmurę punktów (0 trójkątów). Tryb siatki i cieniowanie powierzchni wymagają ścianek.",
    });
  }
  if (!hasVertexColors) {
    warnings.push({
      en: "No vertex colors found — Full (Color) mode falls back to neutral clay shading.",
      pl: "Brak kolorów wierzchołków — tryb Pełny (Kolor) używa neutralnego cieniowania gliny.",
    });
  }
  if (model.bounds.maxExtent < 1e-4) {
    warnings.push({
      en: "Bounding box extent is nearly zero; the geometry may be collapsed or flat.",
      pl: "Wymiary bounding boxa są bliskie zeru — geometria może być spłaszczona lub zdegenerowana.",
    });
  }

  return {
    fileName: meta.fileName,
    fileSizeBytes: meta.fileSizeBytes,
    format: model.format,
    vertexCount: model.vertexCount,
    triangleCount: model.triangleCount,
    isPointCloud,
    hasVertexColors,
    hasUvs,
    bounds: model.bounds,
    aspectWH,
    geometryMetrics,
    parseMs: meta.parseMs ?? null,
    warnings,
  };
}

export function describeMeshSandboxError(error: unknown, locale: Locale): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const lower = raw.toLowerCase();

  if (lower.includes("empty (0 bytes)") || lower.includes("is empty")) {
    return pickLocale(locale, {
      en: "The selected file is empty (0 bytes). Choose a valid .ply, .glb, or .zip archive.",
      pl: "Wybrany plik jest pusty (0 bajtów). Wybierz prawidłowy plik .ply, .glb lub archiwum .zip.",
    });
  }
  if (lower.includes("unsupported file")) {
    return pickLocale(locale, {
      en: "Unsupported file type. Drop or pick a .ply mesh, .glb model, or 16-view .zip bundle.",
      pl: "Nieobsługiwany format pliku. Upuść lub wybierz plik .ply, .glb albo paczkę .zip (16 widoków).",
    });
  }
  if (lower.includes("exceeds") && lower.includes("size")) {
    return pickLocale(locale, {
      en: raw,
      pl: "Plik przekracza bezpieczny limit rozmiaru podglądu w przeglądarce.",
    });
  }
  if (lower.includes("missing end_header") || lower.includes("does not start with 'ply'")) {
    return pickLocale(locale, {
      en: "Invalid PLY file header. Make sure the file is a valid ASCII or binary_little_endian .ply export.",
      pl: "Nieprawidłowy nagłówek pliku PLY. Upewnij się, że plik jest poprawnym eksportem .ply (ASCII lub binary_little_endian).",
    });
  }
  if (lower.includes("truncated ply") || (lower.includes("corrupted") && lower.includes("ply"))) {
    return pickLocale(locale, {
      en: "The PLY file appears truncated or corrupted and could not be decoded safely.",
      pl: "Plik PLY wygląda na obcięty lub uszkodzony — nie udało się go bezpiecznie odczytać.",
    });
  }
  if (
    lower.includes("glb") &&
    (lower.includes("magic") || lower.includes("short") || lower.includes("json") || lower.includes("chunk"))
  ) {
    return pickLocale(locale, {
      en: "Invalid or truncated GLB (glTF 2.0) file.",
      pl: "Nieprawidłowy lub uszkodzony plik GLB (glTF 2.0).",
    });
  }
  if (lower.includes("zip") || lower.includes("deflate") || lower.includes("central directory")) {
    return pickLocale(locale, {
      en: `Could not open ZIP archive: ${raw || "corrupted or unsupported archive."}`,
      pl: `Nie udało się otworzyć archiwum ZIP: ${raw || "archiwum jest uszkodzone lub nieobsługiwane."}`,
    });
  }
  if (lower.includes("no finite vertex") || lower.includes("does not contain any vertices")) {
    return pickLocale(locale, {
      en: "The mesh contains no valid finite vertices to display.",
      pl: "Siatka nie zawiera żadnych poprawnych wierzchołków do wyświetlenia.",
    });
  }
  if (raw) {
    return pickLocale(locale, {
      en: `Could not load file: ${raw}`,
      pl: `Nie udało się wczytać pliku: ${raw}`,
    });
  }
  return pickLocale(locale, {
    en: "Could not read the selected file.",
    pl: "Nie udało się odczytać wybranego pliku.",
  });
}

/**
 * Generates a self-contained sculpted stylized face-bust `.ply` (binary_little_endian).
 * Pass `{ withColors: false }` to emit pure geometry matching raw UVFaceFusion `result.ply`.
 */
export function buildSampleHeadPly(options: { withColors?: boolean } = {}): ArrayBuffer {
  const withColors = options.withColors ?? true;
  const cols = 25;
  const rows = 25;
  const vertexCount = cols * rows;
  const triangleCount = (cols - 1) * (rows - 1) * 2;

  const headerLines = [
    "ply",
    "format binary_little_endian 1.0",
    withColors
      ? "comment FaceLab procedural sample face mesh (RGB vertex colors) for sandbox testing"
      : "comment FaceLab procedural sample face mesh (geometry only, no RGB) for sandbox testing",
    `element vertex ${vertexCount}`,
    "property float x",
    "property float y",
    "property float z",
    ...(withColors ? ["property uchar red", "property uchar green", "property uchar blue"] : []),
    `element face ${triangleCount}`,
    "property list uchar int vertex_indices",
    "end_header\n",
  ];
  const headerBytes = new TextEncoder().encode(headerLines.join("\n"));
  const vertexStride = withColors ? 15 : 12; // 3 * float32 (+ optional 3 * uint8)
  const faceStride = 13; // 1 * uint8 + 3 * int32
  const buf = new ArrayBuffer(headerBytes.length + vertexCount * vertexStride + triangleCount * faceStride);
  new Uint8Array(buf).set(headerBytes, 0);

  const view = new DataView(buf, headerBytes.length);
  let off = 0;

  for (let r = 0; r < rows; r += 1) {
    const v = r / (rows - 1); // 0 top .. 1 chin
    const y = (0.5 - v) * 1.15;
    const widthScale = 0.78 - 0.12 * Math.pow(v - 0.35, 2) - 0.42 * Math.pow(Math.max(0, v - 0.52), 1.65);

    for (let c = 0; c < cols; c += 1) {
      const u = c / (cols - 1); // 0 left .. 1 right
      const angle = (u - 0.5) * Math.PI * 0.96;
      const x = Math.sin(angle) * 0.52 * widthScale;

      // Base cylindrical facial curvature
      let z = Math.cos(angle) * 0.42 * (1 - 0.25 * Math.pow(v - 0.42, 2));

      // Brow ridge
      const brow = Math.exp(-Math.pow((v - 0.3) / 0.06, 2)) * Math.exp(-Math.pow((u - 0.5) / 0.26, 2));
      const browL = Math.exp(-Math.pow((v - 0.31) / 0.03, 2) - Math.pow((u - 0.35) / 0.09, 2));
      const browR = Math.exp(-Math.pow((v - 0.31) / 0.03, 2) - Math.pow((u - 0.65) / 0.09, 2));
      z += brow * 0.045;

      // Subtle eye sockets
      const eyeL = Math.exp(-Math.pow((v - 0.38) / 0.055, 2) - Math.pow((u - 0.36) / 0.085, 2));
      const eyeR = Math.exp(-Math.pow((v - 0.38) / 0.055, 2) - Math.pow((u - 0.64) / 0.085, 2));
      const irisL = Math.exp(-Math.pow((v - 0.38) / 0.028, 2) - Math.pow((u - 0.36) / 0.038, 2));
      const irisR = Math.exp(-Math.pow((v - 0.38) / 0.028, 2) - Math.pow((u - 0.64) / 0.038, 2));
      z -= (eyeL + eyeR) * 0.05;

      // Nose bridge and tip
      const noseBridge = Math.exp(-Math.pow((u - 0.5) / 0.055, 2)) * Math.exp(-Math.pow((v - 0.48) / 0.12, 2));
      const noseTip = Math.exp(-Math.pow((u - 0.5) / 0.048, 2) - Math.pow((v - 0.56) / 0.045, 2));
      z += noseBridge * 0.095 + noseTip * 0.085;

      // Cheekbones
      const cheekL = Math.exp(-Math.pow((v - 0.5) / 0.09, 2) - Math.pow((u - 0.29) / 0.11, 2));
      const cheekR = Math.exp(-Math.pow((v - 0.5) / 0.09, 2) - Math.pow((u - 0.71) / 0.11, 2));
      z += (cheekL + cheekR) * 0.036;

      // Lips & chin
      const lips = Math.exp(-Math.pow((u - 0.5) / 0.11, 2) - Math.pow((v - 0.69) / 0.035, 2));
      const chin = Math.exp(-Math.pow((u - 0.5) / 0.1, 2) - Math.pow((v - 0.84) / 0.07, 2));
      z += lips * 0.04 + chin * 0.05;

      view.setFloat32(off, x, true);
      view.setFloat32(off + 4, y, true);
      view.setFloat32(off + 8, z, true);

      if (withColors) {
        // Distinct studio vertex colors so Full (Color) vs Clay toggle is unmistakable.
        const browDark = Math.min(1, (browL + browR) * 0.95);
        const irisMask = Math.min(1, (irisL + irisR) * 0.98);
        const blush = Math.min(1, (cheekL + cheekR) * 0.75);
        const lipTint = Math.min(1, lips * 0.95);
        const eyeShade = Math.min(1, (eyeL + eyeR) * 0.6);
        const highlight = Math.min(1, (noseBridge * 0.65 + noseTip * 0.9) * 0.45);
        const red = Math.round(
          Math.min(
            255,
            Math.max(0, 228 + blush * 16 + highlight * 14 - browDark * 135 - irisMask * 145 - eyeShade * 28),
          ),
        );
        const green = Math.round(
          Math.min(
            255,
            Math.max(
              0,
              188 + highlight * 12 - blush * 22 - lipTint * 78 - browDark * 120 - irisMask * 80 - eyeShade * 26,
            ),
          ),
        );
        const blue = Math.round(
          Math.min(
            255,
            Math.max(
              0,
              162 + highlight * 10 - blush * 24 - lipTint * 66 - browDark * 105 - irisMask * 16 - eyeShade * 20,
            ),
          ),
        );
        view.setUint8(off + 12, red);
        view.setUint8(off + 13, green);
        view.setUint8(off + 14, blue);
      }

      off += vertexStride;
    }
  }

  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;

      view.setUint8(off, 3);
      view.setInt32(off + 1, a, true);
      view.setInt32(off + 5, d, true);
      view.setInt32(off + 9, b, true);
      off += faceStride;

      view.setUint8(off, 3);
      view.setInt32(off + 1, b, true);
      view.setInt32(off + 5, d, true);
      view.setInt32(off + 9, e, true);
      off += faceStride;
    }
  }

  return buf;
}
