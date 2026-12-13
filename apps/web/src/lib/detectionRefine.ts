/**
 * Pure, DOM-free P6 landmark detection refinement helpers:
 *  - Pass-2 face-crop selection and full-image coordinate unprojection for small or high-res faces.
 *  - Frontal horizontal-flip TTA landmark swapping (`mirrorOf`) and symmetric point fusion.
 */
import { LANDMARK_CATALOG } from "@facelab/domain/landmarks/catalog";
import type { LandmarkPoint } from "@facelab/domain/landmarks/types";
import { meshBox } from "./detectionQuality";

/** Maximum share of full-image area a face may occupy and still qualify for crop refinement. */
export const CROP_REFINE_MAX_AREA = 0.35;

/** Fractional padding added around each side of the detected face box before cropping. */
export const CROP_REFINE_PADDING = 0.35;

const PREPARED_MAX_EDGE = 1024;
const CROP_REFINE_MIN_FACE_PX = 520;
const MIN_CROP_EDGE_PX = 16;
const MIRROR_OUTLIER_MAX_SHIFT_RATIO = 0.08;

export interface FaceCropBox {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  normX: number;
  normY: number;
  normW: number;
  normH: number;
}

/**
 * Returns `true` when Pass 1 saw a face covering a small share of the frame (`area < 0.35`)
 * and the cropped face in the prepared input sits below `520 px` on at least one axis, so a
 * dedicated face-centred crop will yield sharper landmark detail.
 */
export const shouldCropRefine = (
  mesh: readonly { x: number; y: number }[],
  imageWidth: number,
  imageHeight: number,
): boolean => {
  if (mesh.length === 0 || !Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)) return false;
  if (imageWidth <= 0 || imageHeight <= 0) return false;
  const box = meshBox(mesh);
  if (!(box.area > 0 && box.area < CROP_REFINE_MAX_AREA)) return false;
  const preparedScale = Math.min(1, PREPARED_MAX_EDGE / Math.max(imageWidth, imageHeight));
  const preparedFaceW = imageWidth * preparedScale * box.width;
  const preparedFaceH = imageHeight * preparedScale * box.height;
  return preparedFaceW < CROP_REFINE_MIN_FACE_PX || preparedFaceH < CROP_REFINE_MIN_FACE_PX;
};

/**
 * Computes an integer pixel crop box padded around the face bounding box and strictly clamped
 * inside `[0, imageWidth] × [0, imageHeight]` (`sw, sh >= 16`). Normalized coordinates are derived
 * directly from the integer pixel box so crop unprojection stays sub-pixel exact.
 */
export const computeFaceCropBox = (
  mesh: readonly { x: number; y: number }[],
  imageWidth: number,
  imageHeight: number,
  padding = CROP_REFINE_PADDING,
): FaceCropBox | null => {
  if (!mesh || mesh.length === 0) return null;
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight)) return null;
  const imgW = Math.floor(imageWidth);
  const imgH = Math.floor(imageHeight);
  if (imgW < MIN_CROP_EDGE_PX || imgH < MIN_CROP_EDGE_PX) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of mesh) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const clampedMinX = Math.max(0, Math.min(1, minX));
  const clampedMaxX = Math.max(0, Math.min(1, maxX));
  const clampedMinY = Math.max(0, Math.min(1, minY));
  const clampedMaxY = Math.max(0, Math.min(1, maxY));
  const boxW = clampedMaxX - clampedMinX;
  const boxH = clampedMaxY - clampedMinY;
  if (boxW <= 0 || boxH <= 0) return null;

  const pad = Number.isFinite(padding) && padding >= 0 ? padding : CROP_REFINE_PADDING;
  const padX = boxW * pad;
  const padY = boxH * pad;

  const rawLeft = (clampedMinX - padX) * imgW;
  const rawRight = (clampedMaxX + padX) * imgW;
  const rawTop = (clampedMinY - padY) * imgH;
  const rawBottom = (clampedMaxY + padY) * imgH;

  let sx = Math.max(0, Math.floor(rawLeft));
  let ex = Math.min(imgW, Math.ceil(rawRight));
  if (ex - sx < MIN_CROP_EDGE_PX) {
    const cx = Math.round(((clampedMinX + clampedMaxX) / 2) * imgW);
    sx = Math.max(0, Math.min(imgW - MIN_CROP_EDGE_PX, cx - MIN_CROP_EDGE_PX / 2));
    ex = sx + MIN_CROP_EDGE_PX;
  }

  let sy = Math.max(0, Math.floor(rawTop));
  let ey = Math.min(imgH, Math.ceil(rawBottom));
  if (ey - sy < MIN_CROP_EDGE_PX) {
    const cy = Math.round(((clampedMinY + clampedMaxY) / 2) * imgH);
    sy = Math.max(0, Math.min(imgH - MIN_CROP_EDGE_PX, cy - MIN_CROP_EDGE_PX / 2));
    ey = sy + MIN_CROP_EDGE_PX;
  }

  const sw = ex - sx;
  const sh = ey - sy;

  return {
    sx,
    sy,
    sw,
    sh,
    normX: sx / imgW,
    normY: sy / imgH,
    normW: sw / imgW,
    normH: sh / imgH,
  };
};

/**
 * Projects crop-normalised `[0, 1]` mesh vertices back into full-image `[0, 1]` coordinates.
 * `z` scales by `cropBox.normW` to stay aligned with MediaPipe's image-width depth convention.
 */
export const unprojectCropMesh = (
  cropMesh: readonly { x: number; y: number; z: number }[],
  cropBox: FaceCropBox,
): { x: number; y: number; z: number }[] =>
  cropMesh.map((v) => ({
    x: cropBox.normX + v.x * cropBox.normW,
    y: cropBox.normY + v.y * cropBox.normH,
    z: v.z * cropBox.normW,
  }));

const buildMirrorLandmarkSwap = (): Readonly<Record<string, string>> => {
  const swap: Record<string, string> = {};
  for (const def of LANDMARK_CATALOG) {
    if (def.mirrorOf) {
      swap[def.id] = def.mirrorOf;
      swap[def.mirrorOf] = def.id;
    }
  }
  return Object.freeze(swap);
};

/** Symmetric left/right swap map built dynamically from `LANDMARK_CATALOG` `mirrorOf` pairs. */
export const MIRROR_LANDMARK_SWAP: Readonly<Record<string, string>> = buildMirrorLandmarkSwap();

/**
 * Blends landmarks detected on a horizontally mirrored image back with the primary detection.
 * Mirrored points are flipped back (`x' = imageWidth - m.x`) and mapped via `swapMap[id] ?? id`.
 * Points within `0.08 * imageWidth` are averaged to cancel directional bias; larger outliers
 * safely fall back to `primary[id]`.
 */
export const fuseMirroredPoints = (
  primary: Record<string, LandmarkPoint>,
  mirroredPoints: Record<string, LandmarkPoint>,
  imageWidth: number,
  swapMap: Readonly<Record<string, string>> = MIRROR_LANDMARK_SWAP,
): Record<string, LandmarkPoint> => {
  const fused: Record<string, LandmarkPoint> = {};
  const validWidth = Number.isFinite(imageWidth) && imageWidth > 0;
  const maxShift = validWidth ? MIRROR_OUTLIER_MAX_SHIFT_RATIO * imageWidth : 0;

  const unmirroredById: Record<string, LandmarkPoint> = {};
  if (validWidth) {
    for (const [id, point] of Object.entries(mirroredPoints)) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      const targetId = swapMap[id] ?? id;
      unmirroredById[targetId] = {
        ...point,
        x: imageWidth - point.x,
      };
    }
  }

  for (const [id, point] of Object.entries(primary)) {
    const mirrored = unmirroredById[id];
    if (
      validWidth &&
      mirrored &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      Math.hypot(point.x - mirrored.x, point.y - mirrored.y) <= maxShift
    ) {
      const hasPrimaryZ = typeof point.z === "number" && Number.isFinite(point.z);
      const hasMirroredZ = typeof mirrored.z === "number" && Number.isFinite(mirrored.z);
      const z =
        hasPrimaryZ && hasMirroredZ
          ? (point.z! + mirrored.z!) / 2
          : hasPrimaryZ
            ? point.z
            : hasMirroredZ
              ? mirrored.z
              : undefined;

      fused[id] = {
        ...point,
        x: (point.x + mirrored.x) / 2,
        y: (point.y + mirrored.y) / 2,
        ...(z !== undefined ? { z } : {}),
      };
    } else {
      fused[id] = { ...point };
    }
  }

  return fused;
};
