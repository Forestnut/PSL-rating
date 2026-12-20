/**
 * Pure geometry and local canvas helpers for isolating the detected face oval from the background.
 *
 * Uses the canonical MediaPipe 36-point face-oval contour when dense `mesh3d` coordinates exist,
 * falling back to an ellipse fitted over sparse landmarks. Everything runs strictly in the browser
 * and never alters measurements or shareable URLs.
 */
import type { LandmarkSet } from "@facelab/domain/landmarks/types";

/** Canonical 36-point MediaPipe FaceMesh face-oval contour indices (all within 0..467). */
export const FACE_OVAL_INDICES: readonly number[] = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

interface NormPoint {
  x: number;
  y: number;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

const expandFromCentroid = (pts: readonly NormPoint[], padFraction: number): NormPoint[] => {
  if (pts.length === 0) return [];
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;
  const factor = 1 + padFraction;
  return pts.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    // Slight extra vertical headroom above the forehead so hair/brows are not clipped sharply.
    const yScale = dy < 0 ? factor + 0.08 : factor;
    return {
      x: clamp01(cx + dx * factor),
      y: clamp01(cy + dy * yScale),
    };
  });
};

/** Extract normalized `[0..1]` polygon points tracing the face oval with gentle outward padding. */
export function computeFaceOvalPolygon(
  landmarkSet: LandmarkSet | null | undefined,
  imageWidth?: number,
  imageHeight?: number,
  padFraction = 0.06,
): NormPoint[] {
  if (!landmarkSet) return [];

  const mesh = landmarkSet.mesh3d;
  if (mesh && mesh.length >= 468) {
    const raw: NormPoint[] = [];
    for (const idx of FACE_OVAL_INDICES) {
      const v = mesh[idx];
      if (!v || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) continue;
      raw.push({ x: clamp01(v[0]), y: clamp01(v[1]) });
    }
    if (raw.length >= 12) {
      return expandFromCentroid(raw, padFraction);
    }
  }

  // Fallback for sparse landmarks without dense mesh3d: construct a smooth 24-segment ellipse.
  if (!imageWidth || !imageHeight || imageWidth <= 0 || imageHeight <= 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;
  for (const p of Object.values(landmarkSet.points)) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const nx = p.x / imageWidth;
    const ny = p.y / imageHeight;
    if (nx < minX) minX = nx;
    if (nx > maxX) maxX = nx;
    if (ny < minY) minY = ny;
    if (ny > maxY) maxY = ny;
    count += 1;
  }
  if (count < 4 || !Number.isFinite(minX)) return [];

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(0.08, ((maxX - minX) / 2) * (1 + padFraction + 0.04));
  const ry = Math.max(0.1, ((maxY - minY) / 2) * (1 + padFraction + 0.08));
  const segments = 24;
  return Array.from({ length: segments }, (_, i) => {
    const theta = (i / segments) * Math.PI * 2;
    return {
      x: clamp01(cx + Math.cos(theta) * rx),
      y: clamp01(cy + Math.sin(theta) * ry),
    };
  });
}

/** Rotate a normalized point around `(0.5, 0.5)` by multiples of 90° to match CSS-rotated previews. */
const rotateNormPoint = (p: NormPoint, rotationDeg: number): NormPoint => {
  const norm = (((Math.round(rotationDeg / 90) * 90) % 360) + 360) % 360;
  if (norm === 90) return { x: 1 - p.y, y: p.x };
  if (norm === 180) return { x: 1 - p.x, y: 1 - p.y };
  if (norm === 270) return { x: p.y, y: 1 - p.x };
  return p;
};

/** Returns a CSS `clip-path: polygon(...)` string isolating the face, or `null` if unavailable. */
export function faceCutoutClipPath(
  landmarkSet: LandmarkSet | null | undefined,
  options?: { width?: number; height?: number; rotationDeg?: number; padFraction?: number },
): string | null {
  const base = computeFaceOvalPolygon(landmarkSet, options?.width, options?.height, options?.padFraction ?? 0.06);
  if (base.length < 6) return null;
  const rotation = options?.rotationDeg ?? 0;
  const rotated = rotation ? base.map((p) => rotateNormPoint(p, rotation)) : base;
  const coords = rotated.map((p) => `${(p.x * 100).toFixed(2)}% ${(p.y * 100).toFixed(2)}%`);
  return `polygon(${coords.join(", ")})`;
}

/**
 * Generates a local-only data URL with a softly feathered face cutout against a transparent backdrop.
 * Returns `null` when run outside a browser DOM or when landmarks are insufficient.
 */
export async function renderFaceCutoutDataUrl(
  imageUrl: string,
  landmarkSet: LandmarkSet | null | undefined,
  options?: { width?: number; height?: number; size?: number; featherPx?: number },
): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined" || !imageUrl) return null;
  const poly = computeFaceOvalPolygon(landmarkSet, options?.width, options?.height, 0.08);
  if (poly.length < 6) return null;

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = imageUrl;
  });
  if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;

  const outSize = Math.max(96, Math.min(512, options?.size ?? 256));
  const canvas = document.createElement("canvas");
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const spanX = Math.max(0.05, maxX - minX) * w;
  const spanY = Math.max(0.05, maxY - minY) * h;
  const side = Math.max(spanX, spanY) * 1.15;
  const cx = ((minX + maxX) / 2) * w;
  const cy = ((minY + maxY) / 2) * h;
  const sx = cx - side / 2;
  const sy = cy - side / 2;

  const toOut = (p: NormPoint) => ({
    x: ((p.x * w - sx) / side) * outSize,
    y: ((p.y * h - sy) / side) * outSize,
  });

  // Softly clip face polygon onto transparent background.
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = outSize;
  maskCanvas.height = outSize;
  const mctx = maskCanvas.getContext("2d");
  if (!mctx) return null;

  mctx.filter = `blur(${Math.max(1, options?.featherPx ?? 4)}px)`;
  mctx.fillStyle = "#fff";
  mctx.beginPath();
  poly.forEach((p, idx) => {
    const pt = toOut(p);
    if (idx === 0) mctx.moveTo(pt.x, pt.y);
    else mctx.lineTo(pt.x, pt.y);
  });
  mctx.closePath();
  mctx.fill();

  ctx.clearRect(0, 0, outSize, outSize);
  ctx.drawImage(maskCanvas, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.drawImage(img, sx, sy, side, side, 0, 0, outSize, outSize);
  ctx.globalCompositeOperation = "source-over";

  try {
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}
